/**
 * Topic catalogue (NEW-TOPIC-01..05) against real PostgreSQL: covers published with the release (and rolled back with
 * it), cover validation, the drawn fallback when there is no cover or no media service, formats computed from the
 * published eligible pool (not from a checkbox), closed tiers, public play counts (distinct, registered, hidden
 * below the minimum or when the Owner turns them off) and the caller's own progress and mastery.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticPublishBody } from '../src/dev/synthetic';
import { clearConfigCache } from '../src/services/config-provider';
import { coverProblems, publish, type Manifest } from '../src/services/releases';
import { clearTopicCache, PUBLIC_PLAYERS_MIN } from '../src/services/topics';
import { call, setup, token, uid, type Harness } from './helpers';

let h: Harness;
const MEDIA = { baseUrl: 'http://media.test', secret: 'm'.repeat(32), ttlMs: 600_000 };

const img = (n: number, width: number, height: number) => ({
  mediaVersionId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  objectKey: `${String(n).padStart(64, 'a')}.webp`,
  sha256: String(n).padStart(64, 'b'),
  mime: 'image/webp' as const,
  width,
  height,
  bytes: 50_000,
  alt: `封面 ${n}`,
  rightsRef: 'own-test',
});

async function release(releaseId: string, seq: number, edit: (m: Manifest) => void, expectedActive: string | null) {
  const b = await syntheticPublishBody({ releaseId, seq, topics: 3, perTier: 10 }, { expectedActive });
  edit(b.manifest);
  const { sha256, canonicalJson } = await import('@ka/shared');
  b.manifestHash = await sha256(canonicalJson(b.manifest));
  const r = await publish(h.api, b, {
    poolGate: 'warn',
    activate: { expectedActive },
    actor: 'test',
    now: h.clock.now(),
  });
  clearConfigCache();
  clearTopicCache();
  return r;
}

beforeAll(async () => {
  h = await setup('topics', { overrides: { media: MEDIA } });
});
afterAll(async () => h?.close());

const topicsOf = async (tok: string) => (await call(h, 'GET', '/v1/topics', { token: tok })).body.data;

describe('covers', () => {
  it('are validated: 16:9, sensible widths, present in the release, no thumbnail without a cover', () => {
    const media = [img(1, 1280, 720), img(2, 480, 270), img(3, 1000, 1000), img(4, 4000, 2250)];
    expect(
      coverProblems(
        { coverMediaVersionId: media[0]!.mediaVersionId, coverThumbMediaVersionId: media[1]!.mediaVersionId },
        media,
      ),
    ).toEqual([]);
    expect(coverProblems({ coverMediaVersionId: media[2]!.mediaVersionId }, media)[0]).toMatch(/16:9/);
    expect(coverProblems({ coverMediaVersionId: media[3]!.mediaVersionId }, media)[0]).toMatch(/640–2048/);
    expect(coverProblems({ coverMediaVersionId: img(9, 1280, 720).mediaVersionId }, media)[0]).toMatch(
      /not in this release/,
    );
    expect(coverProblems({ coverThumbMediaVersionId: media[1]!.mediaVersionId }, media)).toContain(
      'cover thumbnail without a cover',
    );
  });

  it('publish with the release, fall back when absent, and roll back with the release', async () => {
    const tok = await token(h, uid());
    const publication = h.clock.now();
    const r1 = await release('r-top-1', 1, () => undefined, null);
    expect(r1.status).toBe('VERIFIED');
    const before = await topicsOf(tok);
    const names = (await call(h, 'GET', '/v1/topics?view=names', { token: tok })).body.data;
    const room = (await call(h, 'GET', '/v1/topics?view=room', { token: tok })).body.data;
    expect(before.topics[0]).not.toHaveProperty('availableDifficulties');
    expect(names.topics).toEqual(
      before.topics.map((t: Record<string, unknown>) => ({ topicId: t.topicId, name: t.name })),
    );
    expect(room.topics).toEqual(
      before.topics.map((t: Record<string, unknown>) => ({
        topicId: t.topicId,
        name: t.name,
        tags: t.tags,
        category: t.category,
        supportedAnswerModes: t.supportedAnswerModes,
      })),
    );
    expect(before.topics[0].firstPublishedAt).toBe(new Date(publication).toISOString());
    expect(before.topics[0].coverImage).toBeNull(); // the app draws its fallback cover
    expect(before.topics[0].thumbnail).toBeNull();

    h.clock.advance(60_000);
    const cover = img(11, 1280, 720);
    const thumb = img(12, 480, 270);
    await release(
      'r-top-2',
      2,
      (m) => {
        m.media.push(cover, thumb);
        m.topics[0]!.topicId = before.topics[0].topicId;
        m.topics[0]!.coverMediaVersionId = cover.mediaVersionId;
        m.topics[0]!.coverThumbMediaVersionId = thumb.mediaVersionId;
        m.topics[0]!.featuredRank = 1;
        m.topics[1]!.coverMediaVersionId = cover.mediaVersionId; // cover only: the list uses it as the thumbnail
      },
      'r-top-1',
    );
    const after = (await topicsOf(tok)).topics;
    expect(after[0].coverImage).toMatchObject({ alt: '封面 11', width: 1280, height: 720 });
    expect(after[0].coverImage.url).toMatch(/^http:\/\/media\.test\/v1\/media\/.+\?exp=\d+&sig=[a-f0-9]+$/);
    expect(after[0].thumbnail).toMatchObject({ width: 480, height: 270 });
    expect(after[0].featuredRank).toBe(1);
    expect(after[0].firstPublishedAt).toBe(before.topics[0].firstPublishedAt);
    expect(after[1].thumbnail).toMatchObject({ width: 1280 });
    expect(after[1].firstPublishedAt).toBe(new Date(h.clock.now()).toISOString());
    // links are stable for hours so the image cache stays warm
    h.clock.advance(60_000);
    clearTopicCache();
    expect((await topicsOf(tok)).topics[0].coverImage.url).toBe(after[0].coverImage.url);

    // a bad cover fails publish validation and changes nothing
    const bad = await syntheticPublishBody(
      { releaseId: 'r-top-x', seq: 3, topics: 3, perTier: 10 },
      { expectedActive: 'r-top-2' },
    );
    const square = img(13, 900, 900);
    const badManifest = bad.manifest as Manifest;
    badManifest.media.push(square);
    badManifest.topics[0]!.coverMediaVersionId = square.mediaVersionId;
    const { sha256, canonicalJson } = await import('@ka/shared');
    bad.manifestHash = await sha256(canonicalJson(bad.manifest));
    const refused = await publish(h.api, bad, {
      poolGate: 'warn',
      activate: { expectedActive: 'r-top-2' },
      actor: 'test',
      now: h.clock.now(),
    }).catch((e: { code: string; details: { errors: string[] } }) => e);
    expect((refused as { code: string }).code).toBe('VALIDATION_FAILED');
    expect((refused as { details: { errors: string[] } }).details.errors.join()).toMatch(/cover must be 16:9/);

    // rolling back to release 1 brings back the uncovered topic
    const { activate } = await import('../src/services/releases');
    await h.api.begin((tx) => activate(tx, 'r-top-1', 'r-top-2', 'test', 'rollback test', h.clock.now()));
    clearConfigCache();
    clearTopicCache();
    expect((await topicsOf(tok)).topics[0].coverImage).toBeNull();
    await h.api.begin((tx) => activate(tx, 'r-top-2', 'r-top-1', 'test', 'forward again', h.clock.now()));
    clearConfigCache();
    clearTopicCache();
  });
});

describe('formats come from the published pool', () => {
  it('lists answer mode × media type only where eligible questions exist, and closes empty tiers', async () => {
    const pic = img(21, 800, 450);
    await release(
      'r-top-3',
      3,
      (m) => {
        m.media.push(pic);
        // every question of topic 1 gets an image prompt for its choice variant
        const ids = new Set(m.topics[1]!.variantIds);
        for (const q of m.questions)
          if (q.variants.some((v) => ids.has(v.variantId)))
            for (const p of q.prompts)
              if (
                q.variants.some((v) => v.promptVersionId === p.promptVersionId && v.answerMode === 'MULTIPLE_CHOICE')
              ) {
                p.type = 'IMAGE_TEXT';
                p.mediaVersionId = pic.mediaVersionId;
              }
        // topic 2 keeps only its choice variants: typing is not offered at all
        const mc = new Set(
          m.questions.flatMap((q) =>
            q.variants.filter((v) => v.answerMode === 'MULTIPLE_CHOICE').map((v) => v.variantId),
          ),
        );
        m.topics[2]!.variantIds = m.topics[2]!.variantIds.filter((v) => mc.has(v));
      },
      'r-top-2',
    );
    const tok = await token(h, uid());
    const t = (await topicsOf(tok)).topics;
    expect(t[0].supportedMediaTypes).toEqual(['TEXT']);
    expect(t[0].supportedAnswerModes).toEqual(['MULTIPLE_CHOICE', 'TEXT_ENTRY']);
    expect(t[1].availableGameFormats).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ answerMode: 'MULTIPLE_CHOICE', mediaType: 'IMAGE_TEXT' }),
        expect.objectContaining({ answerMode: 'TEXT_ENTRY', mediaType: 'TEXT' }),
      ]),
    );
    expect(
      t[1].availableGameFormats.some(
        (f: { answerMode: string; mediaType: string }) => f.answerMode === 'MULTIPLE_CHOICE' && f.mediaType === 'TEXT',
      ),
    ).toBe(false);
    expect(t[2].supportedAnswerModes).toEqual(['MULTIPLE_CHOICE']);
    expect(
      t[2].tiers
        .filter((x: { answerMode: string }) => x.answerMode === 'TEXT_ENTRY')
        .every((x: { available: boolean }) => !x.available),
    ).toBe(true);

    // an Owner-closed tier disappears from the formats once no tier of that mode is left
    for (const d of ['EASY', 'NORMAL', 'HARD'])
      await h.admin`INSERT INTO content.disabled_topic_tiers (topic_id, answer_mode, difficulty, reason, disabled_by)
                    VALUES (${t[0].topicId}, 'TEXT_ENTRY', ${d}, 'test', 'test')`;
    clearTopicCache();
    const closed = (await topicsOf(tok)).topics[0];
    expect(closed.supportedAnswerModes).toEqual(['MULTIPLE_CHOICE']);
    expect(closed.availableGameFormats.every((f: { answerMode: string }) => f.answerMode === 'MULTIPLE_CHOICE')).toBe(
      true,
    );
    expect(closed.availability).toBe('AVAILABLE');
  });
});

describe('play counts and personal progress', () => {
  it('counts distinct registered players, hides small counts, honours the Owner switch, and merges own progress', async () => {
    const t = (await topicsOf(await token(h, uid()))).topics;
    const topicId = t[1].topicId;
    const players: string[] = [];
    for (let i = 0; i < PUBLIC_PLAYERS_MIN; i++) {
      const id = uid();
      await call(h, 'GET', '/v1/me', { token: await token(h, id) });
      players.push(id);
      for (const d of ['EASY', 'NORMAL']) // two tiers each: still one player
        await h.admin`INSERT INTO game.topic_progress (user_id, topic_id, answer_mode, difficulty, ruleset, question_count, best_stars, best_correct, plays)
                      VALUES (${id}, ${topicId}, 'MULTIPLE_CHOICE', ${d}, 'r', 10, 3, 10, 2)`;
    }
    clearTopicCache();
    const tok = await token(h, players[0]!);
    let mine = (await topicsOf(tok)).topics[1];
    expect(mine.publicPopularityStats).toEqual({ players: PUBLIC_PLAYERS_MIN });
    expect(mine.playerProgress).toMatchObject({ stars: 6, plays: 4, started: true, completed: false });
    expect(mine.masteryStatus.MULTIPLE_CHOICE).toBe(false);
    expect(mine.tiers[0].rewards).toMatchObject({ firstClearClaimed: false });

    // a deleted account no longer counts → below the minimum the count is hidden, not shown as a tiny number
    await h.admin`UPDATE game.profiles SET deleted_at = now() WHERE user_id = ${players[9]!}`;
    clearTopicCache();
    mine = (await topicsOf(tok)).topics[1];
    expect(mine.publicPopularityStats).toEqual({ players: null });

    await h.admin`INSERT INTO game.topic_progress (user_id, topic_id, answer_mode, difficulty, ruleset, question_count, best_stars, best_correct, plays)
                  VALUES (${players[0]!}, ${topicId}, 'MULTIPLE_CHOICE', 'HARD', 'r', 10, 3, 10, 1)`;
    clearTopicCache();
    // A newer but lesser result cannot overwrite earned stars. On tied stars pick the newer row as a unit.
    await h.admin`INSERT INTO game.topic_progress
      (user_id, topic_id, answer_mode, difficulty, ruleset, question_count, best_stars, best_correct, plays, updated_at)
      VALUES
        (${players[0]!}, ${topicId}, 'MULTIPLE_CHOICE', 'EASY', 'legacy-mastery', 30, 3, 28, 4, '2099-01-01'),
        (${players[0]!}, ${topicId}, 'MULTIPLE_CHOICE', 'EASY', 'modern-lower', 20, 2, 19, 8, '2099-01-02')`;
    mine = (await topicsOf(tok)).topics[1];
    expect(mine.masteryStatus.MULTIPLE_CHOICE).toBe(true);
    expect(
      mine.tiers.find(
        (tier: { difficulty: string; answerMode: string }) =>
          tier.difficulty === 'EASY' && tier.answerMode === 'MULTIPLE_CHOICE',
      ),
    ).toMatchObject({ stars: 3, bestCorrect: 28, plays: 4 });

    // the Owner can hide play counts per topic
    await release('r-top-4', 4, (m) => void (m.topics[1]!.showPlayCount = false), 'r-top-3');
    expect((await topicsOf(tok)).topics[1].publicPopularityStats).toBeNull();
  });
});
