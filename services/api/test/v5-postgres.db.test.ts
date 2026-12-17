import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, LAUNCH_HOME_THEMES, canonicalJson, sha256, type GameConfig } from '@ka/shared';
import { hasExposureId, type CategoryBank } from '@ka/game-engine';
import { ingestCandidateBatchPg, listCandidatesForReviewPg, reviewCandidatePg } from '../src/services/cs-candidates';
import {
  loadLongTermSelectionInputs,
  loadPlayerExposureSegmentsPg,
  recordRevealExposuresPg,
  recordSelectionTelemetryPg,
  resolveOrCreateExposureIdsPg,
} from '../src/services/exposure-v2';
import { call, idemKey, publishSynthetic, setup, signedCall, token, uid, SECRETS, type Harness } from './helpers';
import { syntheticManifest, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { ManifestZ, manifestHash, publish } from '../src/services/releases';
import { clearConfigCache } from '../src/services/config-provider';
import { credit } from '../src/services/wallet';
import { newId } from '../src/lib/ids';
import { pruneLifecycle } from '../src/jobs/lifecycle';
import { pruneEphemeral, rolloverSeason } from '../src/jobs/tasks';

function sampleBank(): CategoryBank {
  return {
    schemaVersion: 1,
    id: 'fruits',
    nameZhTW: '水果',
    nameEn: 'Fruits',
    boundaryZhTW: '常見水果',
    categoryType: 'OPEN',
    difficulty: 'EASY',
    ageRating: 'ALL',
    coverAssetId: null,
    iconAssetId: null,
    profile: 'default-v1',
    closedSet: null,
    volatile: false,
    sources: [{ text: 'qa' }],
    license: 'CC0',
    origin: 'HUMAN',
    isTestData: false,
    review: { status: 'APPROVED', reviewer: 'qa', reviewedAt: '2026-12-01T00:00:00Z' },
    publishStatus: 'PUBLISHED',
    enabled: true,
    version: 1,
    answers: [{ id: 'fruits.0001', canonical: '番茄', synonyms: ['西紅柿'], aliases: ['tomato'] }],
    confusables: [],
    banned: [],
  };
}

const SKIP = !process.env.TEST_DATABASE_URL;

describe.skipIf(SKIP)('V5 Real PostgreSQL Integration (Candidates, Exposure Bitmaps, Cache 304)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await setup('v5_postgres');
    await publishSynthetic(h, { releaseId: 'rel-v5-1', seq: 1 });
  }, 60_000);

  afterAll(async () => h?.close());

  it('does not acknowledge community candidate delivery while collection is disabled', async () => {
    const result = await signedCall(
      h,
      'POST',
      '/internal/survival/candidates',
      { releaseId: 'rel-v5-1', matchId: uid(), groupHash: 'group', participantCount: 2, items: [] },
      SECRETS.serviceSigning,
    );
    expect(result.status).toBe(503);
    expect(result.body.error).toMatchObject({ code: 'TEMPORARY_UNAVAILABLE' });
  });

  it('indexes a pinned official bank once per candidate batch and still rejects all accepted aliases', async () => {
    const flags = { ...DEFAULT_CONFIG.flags, csCommunityCollection: true };
    const bank = sampleBank();
    const answers = bank.answers;
    let builds = 0;
    Object.defineProperty(bank, 'answers', { get: () => (++builds, answers) });
    const result = await ingestCandidateBatchPg(
      h.api,
      { ...DEFAULT_CONFIG, flags },
      {
        matchId: 'known-answers',
        groupHash: 'group',
        participantCount: 2,
        items: ['番茄', '西紅柿', 'tomato'].map((displayAnswer, i) => ({
          receiptKey: `known-${i}`,
          categoryId: 'fruits',
          normalizedAnswer: displayAnswer,
          displayAnswer,
          bankVersion: 1,
          normalizationVersion: 'default-v1',
          acceptedAtMs: 1,
        })),
      },
      () => bank,
    );
    expect(result).toEqual({ accepted: 0, skippedDuplicates: 0, skippedIneligible: 3 });
    expect(builds).toBe(1);
  });

  it('keeps expired candidate replay and repeat-group evidence across lifecycle cleanup', async () => {
    const cfg = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, csCommunityCollection: true } };
    const bank: CategoryBank = { ...sampleBank(), id: 'privacy-retention-fixture' };
    const match = uid(),
      laterMatch = uid();
    const key = 'receipt-' + uid();
    const dbNow = Date.now();
    const batch = {
      matchId: match,
      groupHash: 'same-group-' + uid(),
      participantCount: 2,
      accountHashes: ['fixture-a', 'fixture-b'],
      items: [
        {
          receiptKey: key,
          categoryId: bank.id,
          normalizedAnswer: '蓮霧',
          displayAnswer: '蓮霧',
          bankVersion: bank.version,
          normalizationVersion: bank.profile,
          acceptedAtMs: dbNow,
        },
      ],
    };
    const ingest = (input: typeof batch) => ingestCandidateBatchPg(h.api, cfg, input, () => bank);
    expect(await ingest(batch)).toMatchObject({ accepted: 1 });
    await h.admin`UPDATE game.cs_candidate_receipts SET expires_at=${new Date(dbNow - 86_400_000)} WHERE receipt_key=${key}`;
    const cleanup = await pruneLifecycle(h.api, dbNow);
    expect(cleanup).toMatchObject({ candidateReceipts: { expiredSampleCount: 1 } });
    const duplicate = await ingest(batch);
    expect(duplicate).toEqual({ accepted: 0, skippedDuplicates: 1, skippedIneligible: 0 });
    const repeated = { ...batch, matchId: laterMatch, items: [{ ...batch.items[0]!, receiptKey: 'receipt-' + uid() }] };
    expect(await ingest(repeated)).toMatchObject({ accepted: 1 });
    const [row] = await listCandidatesForReviewPg(h.api, { categoryId: bank.id });
    expect(row).toMatchObject({
      acceptedCount: 2,
      distinctMatchCount: 2,
      distinctAccountCount: 2,
      distinctGroupHashCount: 1,
      status: 'PENDING',
    });
    expect(await h.admin`SELECT 1 FROM game.cs_candidate_receipts WHERE receipt_key=${key}`).toHaveLength(1);
  });

  it('enforces atomic idempotent receipts, unique account counting, high-priority elevation, and Directus review', async () => {
    const cfg: GameConfig = {
      ...DEFAULT_CONFIG,
      flags: { ...DEFAULT_CONFIG.flags, csCommunityCollection: true },
    };

    const dupBatch = {
      matchId: 'match-1',
      groupHash: 'group-1',
      participantCount: 3,
      accountHashes: ['acct-a', 'acct-b', 'acct-c'],
      items: [
        {
          receiptKey: 'r-dup-1',
          categoryId: 'fruits',
          normalizedAnswer: '釋迦',
          displayAnswer: '釋迦',
          bankVersion: 1,
          normalizationVersion: 'default-v1',
          acceptedAtMs: 1_000,
        },
        {
          receiptKey: 'r-custom-1',
          categoryId: 'custom',
          normalizedAnswer: '私人答案',
          displayAnswer: '私人答案',
          bankVersion: 0,
          normalizationVersion: 'default-v1',
          acceptedAtMs: 1_000,
        },
      ],
    };

    const unavailable = await ingestCandidateBatchPg(h.api, cfg, dupBatch, () => null);
    expect(unavailable.accepted).toBe(0);
    expect(unavailable.skippedIneligible).toBe(2);

    const results = await Promise.all([
      ingestCandidateBatchPg(h.api, cfg, dupBatch, () => sampleBank()),
      ingestCandidateBatchPg(h.api, cfg, dupBatch, () => sampleBank()),
      ingestCandidateBatchPg(h.api, cfg, dupBatch, () => sampleBank()),
    ]);
    expect(results.reduce((a, r) => a + r.accepted, 0)).toBe(1);
    expect(results.reduce((a, r) => a + r.skippedDuplicates, 0)).toBe(2);

    // Repeated matches by the SAME 3 accounts must NOT inflate distinct_account_count
    await ingestCandidateBatchPg(
      h.api,
      cfg,
      {
        matchId: 'match-2',
        groupHash: 'group-1',
        participantCount: 3,
        accountHashes: ['acct-a', 'acct-b', 'acct-c'],
        items: [
          {
            receiptKey: 'r-repeat-accts',
            categoryId: 'fruits',
            normalizedAnswer: '釋迦',
            displayAnswer: '釋迦',
            bankVersion: 1,
            normalizationVersion: 'default-v1',
            acceptedAtMs: 2_000,
          },
        ],
      },
      () => sampleBank(),
    );
    let rows = await listCandidatesForReviewPg(h.api, { categoryId: 'fruits' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.distinctMatchCount).toBe(2);
    expect(rows[0]!.distinctAccountCount).toBe(3); // NOT 6!
    expect(rows[0]!.status).toBe('PENDING');

    // Reach >= 5 distinct matches and >= 10 distinct accounts -> elevates to NEEDS_REVIEW (never auto-APPROVED)
    for (let m = 3; m <= 5; m++) {
      await ingestCandidateBatchPg(
        h.api,
        cfg,
        {
          matchId: `match-${m}`,
          groupHash: `group-${m}`,
          participantCount: 3,
          accountHashes: [`acct-${m}-1`, `acct-${m}-2`, `acct-${m}-3`],
          items: [
            {
              receiptKey: `r-match-${m}`,
              categoryId: 'fruits',
              normalizedAnswer: '釋迦',
              displayAnswer: '釋迦',
              bankVersion: 1,
              normalizationVersion: 'default-v1',
              acceptedAtMs: m * 1000,
            },
          ],
        },
        () => sampleBank(),
      );
    }
    rows = await listCandidatesForReviewPg(h.api, { categoryId: 'fruits' });
    expect(rows[0]!.distinctMatchCount).toBe(5);
    expect(rows[0]!.distinctAccountCount).toBe(12);
    expect(rows[0]!.status).toBe('NEEDS_REVIEW');

    // Directus human moderation decision records reviewer + source reference
    const reviewed = await reviewCandidatePg(h.api, {
      candidateId: rows[0]!.candidateId,
      status: 'APPROVED',
      reviewedBy: 'editor-1',
      reviewReason: 'Verified common fruit in TW/HK/MO',
      sourceReference: 'https://example.edu/fruits',
    });
    expect(reviewed.status).toBe('APPROVED');
    expect(reviewed.reviewedBy).toBe('editor-1');
  });

  it('persists concurrent long-term exposure bitmap writes atomically without lost updates and handles sparse->dense', async () => {
    const cfg: GameConfig = {
      ...DEFAULT_CONFIG,
      flags: { ...DEFAULT_CONFIG.flags, longTermExposure: true },
    };
    const userId = '11111111-1111-4111-8111-111111111111';

    const map1 = await resolveOrCreateExposureIdsPg(h.api, ['fam-a', 'fam-b', 'fam-c']);
    const map2 = await resolveOrCreateExposureIdsPg(h.api, ['fam-a', 'fam-b']);
    expect(map2.get('fam-a')).toBe(map1.get('fam-a'));
    expect(map2.get('fam-b')).toBe(map1.get('fam-b'));

    // 10 concurrent writers updating the SAME segment 0 simultaneously -> zero lost bits!
    const batches = Array.from({ length: 10 }, (_, b) => Array.from({ length: 60 }, (_, i) => b * 60 + i + 1));
    await Promise.all(batches.map((ids) => recordRevealExposuresPg(h.api, cfg, userId, ids)));

    const segs = await loadPlayerExposureSegmentsPg(h.api, userId, [0]);
    const seg0 = segs.get(0);
    expect(seg0).toBeDefined();
    expect(seg0!.bitCount).toBe(600);
    expect(seg0!.encoding).toBe(2); // Dense bitset
    expect(seg0!.payload.byteLength).toBe(1024);
    for (let id = 1; id <= 600; id++) {
      expect(hasExposureId(segs, id)).toBe(true);
    }

    const otherUser = '22222222-2222-4222-8222-222222222222';
    await recordRevealExposuresPg(h.api, cfg, otherUser, [map1.get('fam-a')!]);
    const history = await loadLongTermSelectionInputs(h.api, cfg, [otherUser], ['fam-a', 'fam-b', 'unrevealed']);
    expect([...history.longTermSeenFamilies!]).toEqual(['fam-a']);
    expect(history.playerSeenCounts?.get('fam-a')).toBe(1);
    expect(history.playerCount).toBe(1);

    // Replaying already-recorded IDs produces 0 segment writes (idempotent)
    const replay = await recordRevealExposuresPg(h.api, cfg, userId, [1, 2, 3, 600]);
    expect(replay.updatedSegments).toBe(0);

    await recordSelectionTelemetryPg(h.api, {
      dayKey: '2026-12-15',
      mode: 'CLASSIC',
      topicId: '',
      difficulty: 'ALL',
      questionPicks: 10,
      exactRepeats: 0,
      familyRepeats: 0,
      unseenPicks: 10,
      recentRepeats: 0,
      fallbackOccurred: false,
      poolExhausted: false,
      familiarityImbalanceBps: 0,
      latencyMs: 12,
    });
    const [tel] = await h.api<{ selection_count: number; unseen_picks: number }[]>`
      SELECT selection_count, unseen_picks FROM game.selection_telemetry_daily
      WHERE day_key = '2026-12-15'::date AND mode = 'CLASSIC'
    `;
    expect(tel?.selection_count).toBe(1);
    expect(tel?.unseen_picks).toBe(10);
  });

  it('keeps the bitmap lookup key without indexing the field every merge changes', async () => {
    const [indexes] = await h.admin<{ lookup: boolean; mutable: boolean }[]>`
      SELECT to_regclass('game.player_long_term_exposures_pkey') IS NOT NULL AS lookup,
             to_regclass('game.idx_player_long_term_exposures_updated') IS NOT NULL AS mutable
    `;
    expect(indexes).toEqual({ lookup: true, mutable: false });
  });

  it('opens actual Classic and Topic questions, compacts legacy history, and preserves bitmap reads', async () => {
    const config = { ...TEST_CONFIG_LAYER, flags: { longTermExposure: true } };
    const published = await publishSynthetic(h, { releaseId: 'rel-v5-2', seq: 2, config }, 'rel-v5-1');
    const cfg = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, longTermExposure: true } };
    for (const mode of ['CLASSIC', 'TOPIC'] as const) {
      const user = uid();
      const tok = await token(h, user);
      const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
        token: tok,
        body: {
          mode,
          answerMode: 'MULTIPLE_CHOICE',
          ...(mode === 'TOPIC' ? { topicId: published.manifest.topics[0]!.topicId, difficulty: 'EASY' } : {}),
        },
      });
      expect(q.status, JSON.stringify(q.body.error)).toBe(201);
      const selections = async () =>
        Number(
          (
            await h.api<{ total: string }[]>`
            SELECT coalesce(sum(selection_count), 0) AS total FROM game.selection_telemetry_daily WHERE mode = ${mode}
          `
          )[0]?.total,
        );
      const before = await selections();
      const startKey = idemKey();
      const start = await call(h, 'POST', '/v1/solo/runs', {
        token: tok,
        body: { quoteId: q.body.data.quoteId },
        idem: startKey,
      });
      expect(start.status, JSON.stringify(start.body.error)).toBe(201);
      const retry = await call(h, 'POST', '/v1/solo/runs', {
        token: tok,
        body: { quoteId: q.body.data.quoteId },
        idem: startKey,
      });
      expect(retry.status).toBe(201);
      expect(await selections()).toBe(before + 1);
      const run = start.body.data.run;
      const next = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
        token: tok,
        body: { expectedRevision: run.revision },
      });
      expect(next.status, JSON.stringify(next.body.error)).toBe(200);
      const rows = await h.admin<
        { fact_family_id: string }[]
      >`SELECT fact_family_id FROM game.question_exposures WHERE user_id = ${user}`;
      expect(rows).toHaveLength(1);
      const families = rows.map((r) => r.fact_family_id);
      expect((await loadLongTermSelectionInputs(h.api, cfg, [user], families)).longTermSeenFamilies).toEqual(
        new Set(families),
      );
      // Simulate a pre-bitmap exposure row: maintenance must compact it before deleting it.
      await h.admin`DELETE FROM game.player_long_term_exposures WHERE user_id = ${user}`;
      await h.admin`UPDATE game.question_exposures SET exposed_at = now() - interval '400 days' WHERE user_id = ${user}`;
      await pruneEphemeral(h.api, h.clock.now());
      expect(await h.admin`SELECT 1 FROM game.question_exposures WHERE user_id = ${user}`).toHaveLength(0);
      expect((await loadLongTermSelectionInputs(h.api, cfg, [user], families)).longTermSeenFamilies).toEqual(
        new Set(families),
      );
    }
  });

  it('persists only opened questions from signed ROOM and RANKED settlements', async () => {
    const cfg = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, longTermExposure: true } };
    await rolloverSeason(h.api, h.clock.now());
    const [season] = await h.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`;
    for (const kind of ['ROOM', 'RANKED'] as const) {
      const users = [uid(), uid()];
      for (const u of users) await call(h, 'GET', '/v1/me', { token: await token(h, u) });
      const matchId = uid();
      const request = {
        matchId,
        kind,
        answerMode: 'MULTIPLE_CHOICE',
        userIds: users,
        ...(kind === 'ROOM' ? { difficulty: 'EASY', questionCount: 5 } : {}),
      };
      const planRequest = () => signedCall(h, 'POST', '/internal/match-plans', request, SECRETS.serviceSigning);
      const plans = await Promise.all([planRequest(), planRequest()]);
      const plan = plans[0]!;
      for (const result of plans) expect(result.status, JSON.stringify(result.body.error)).toBe(201);
      expect((await planRequest()).status).toBe(201);
      const [telemetry] = await h.api<{ selection_count: number; question_picks: number }[]>`
        SELECT selection_count, question_picks FROM game.selection_telemetry_daily WHERE mode = ${kind}
      `;
      expect(telemetry).toEqual({ selection_count: 1, question_picks: plan.body.data.questions.length });
      expect(await h.admin`SELECT 1 FROM game.question_exposures WHERE context_id = ${matchId}`).toHaveLength(0);
      const candidates = await h.admin<{ fact_family_id: string; question_index: number }[]>`
        SELECT v.fact_family_id, (p.ordinal - 1)::int AS question_index
        FROM game.match_plans m CROSS JOIN LATERAL jsonb_array_elements(m.plan->'questions') WITH ORDINALITY p(q, ordinal)
        JOIN content.release_variants v ON v.variant_id = (p.q->>'variantId')::uuid AND v.release_id = m.release_id
        WHERE m.match_id = ${matchId} ORDER BY p.ordinal`;
      expect(candidates).toHaveLength(plan.body.data.questions.length);
      const req = {
        matchId,
        kind,
        answerMode: 'MULTIPLE_CHOICE',
        seasonId: kind === 'RANKED' ? season!.season_id : null,
        rulesetHash: 'a'.repeat(64),
        status: 'ABORTED',
        questionCount: plan.body.data.questions.length,
        endedAt: new Date(h.clock.now()).toISOString(),
        exposedQuestions: { [users[0]!]: 1, [users[1]!]: 2 },
        players: users.map((userId) => ({
          userId,
          total: 0,
          correct: 0,
          answered: 0,
          validSubmissions: 0,
          abandoned: true,
        })),
      };
      const body = { ...req, summaryHash: await sha256(canonicalJson(req)) };
      const settled = await signedCall(h, 'POST', '/internal/settlements', body, SECRETS.serviceSigning);
      expect(settled.status, JSON.stringify(settled.body.error)).toBe(200);
      for (const [i, user] of users.entries()) {
        const seen = candidates.filter((r) => r.question_index < i + 1).map((r) => r.fact_family_id);
        const all = candidates.map((r) => r.fact_family_id);
        expect((await loadLongTermSelectionInputs(h.api, cfg, [user], all)).longTermSeenFamilies).toEqual(
          new Set(seen),
        );
      }
      expect(await h.admin`SELECT 1 FROM game.question_exposures WHERE context_id = ${matchId}`).toHaveLength(3);
      expect(
        (await signedCall(h, 'POST', '/internal/settlements', body, SECRETS.serviceSigning)).body.data.replayed,
      ).toBe(true);
    }
  });

  it('publishes approved home themes, uses the existing wallet and persists owned equipment', async () => {
    const manifest = ManifestZ.parse(
      syntheticManifest({
        releaseId: 'rel-v5-3',
        seq: 3,
        config: { ...TEST_CONFIG_LAYER, flags: { dynamicHomeThemes: true } },
      }),
    );
    const theme = {
      ...structuredClone(LAUNCH_HOME_THEMES[0]!.manifest),
      theme_id: 'test-home',
      min_app_version: '1.0.0',
    };
    manifest.shopItems.push({
      itemId: 'home-theme-test',
      type: 'home_theme',
      name: '測試主題',
      description: '',
      rarity: 'common',
      currency: 'coins',
      price: 10,
      priceVersion: 1,
      assetId: 'test-home-v1',
      sort: 0,
      isDefault: false,
      bundleItems: [],
      themeManifest: theme,
    });
    await publish(
      h.api,
      { manifest, manifestHash: await manifestHash(manifest) },
      {
        poolGate: 'warn',
        activate: { expectedActive: 'rel-v5-2' },
        actor: 'test',
        now: h.clock.now(),
      },
    );
    clearConfigCache();
    const user = uid();
    const tok = await token(h, user);
    await call(h, 'GET', '/v1/me', { token: tok });
    await h.api.begin((tx) =>
      credit(tx, user, 'coins', 50, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
    );
    const themes = await call(h, 'GET', '/v1/catalog/themes', { headers: { 'X-Client-Version': '1.0.0' } });
    expect(themes.body.data.themes.map((t: { themeId: string }) => t.themeId).sort()).toEqual([
      'classic-light',
      'minimal-dark',
      'test-home',
    ]);
    const catalog = await call(h, 'GET', '/v1/shop/catalog?type=home_theme', { token: tok });
    expect(catalog.body.data.items).toHaveLength(3);
    const equip = () =>
      call(h, 'POST', '/v1/me/equipment', { token: tok, body: { slot: 'home_theme', itemId: 'home-theme-test' } });
    expect((await equip()).status).toBe(403);
    const quote = await call(h, 'POST', '/v1/shop/quotes', { token: tok, body: { itemId: 'home-theme-test' } });
    expect(quote.status, JSON.stringify(quote.body.error)).toBe(201);
    const bought = await call(h, 'POST', '/v1/shop/purchases', {
      token: tok,
      body: { quoteId: quote.body.data.quoteId },
      idem: idemKey(),
    });
    expect(bought.status, JSON.stringify(bought.body.error)).toBe(200);
    expect((await equip()).status).toBe(200);
    expect((await call(h, 'GET', '/v1/me/equipment', { token: tok })).body.data.home_theme).toEqual({
      itemId: 'home-theme-test',
      assetId: 'test-home-v1',
      name: '測試主題',
    });
    expect((await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet.coins).toBe(40);
  });

  it('revalidates effective config immediately when a runtime override changes or expires', async () => {
    const read = (etag?: string) => h.app.request('/v1/config', { headers: etag ? { 'If-None-Match': etag } : {} });
    const base = await read();
    const baseTag = base.headers.get('ETag')!;
    type ConfigResponse = { data: { configHash: string; config: { maintenance: boolean } } };
    const releaseHash = ((await base.json()) as ConfigResponse).data.configHash;
    try {
      const override = async (enabled: boolean) => {
        await h.admin`INSERT INTO ops.runtime_flags (flag, enabled, reason, set_by, expires_at)
          VALUES ('maintenance', ${enabled}, 'cache regression', 'test', ${new Date(h.clock.now() + 500)})
          ON CONFLICT (flag) DO UPDATE SET enabled = EXCLUDED.enabled, expires_at = EXCLUDED.expires_at`;
      };
      await override(true);
      const on = await read(baseTag);
      expect(on.status).toBe(200);
      expect(on.headers.get('Cache-Control')).toBe('private, no-cache');
      const onTag = on.headers.get('ETag')!;
      expect(onTag).not.toBe(baseTag);
      expect(((await on.json()) as ConfigResponse).data).toMatchObject({
        configHash: releaseHash,
        config: { maintenance: true },
      });
      expect((await read(onTag)).status).toBe(304);
      await override(false);
      expect((await read(onTag)).status).toBe(200);
      await override(true);
      expect((await read(onTag)).status).toBe(304);
      h.clock.advance(501);
      const expired = await read(onTag);
      expect(expired.status).toBe(200);
      expect(expired.headers.get('ETag')).toBe(baseTag);
      expect(((await expired.json()) as ConfigResponse).data.config.maintenance).toBe(false);
    } finally {
      await h.admin`DELETE FROM ops.runtime_flags WHERE flag = 'maintenance'`;
      clearConfigCache();
    }
  });

  it('serves real HTTP 304 Not Modified on /v1/config and /v1/catalog/themes and hides DRAFT themes', async () => {
    const r1 = await h.app.request('/v1/config');
    expect(r1.status).toBe(200);
    const etag = r1.headers.get('ETag');
    expect(etag).toBeTruthy();

    const r2 = await h.app.request('/v1/config', { headers: { 'If-None-Match': etag! } });
    expect(r2.status).toBe(304);

    const t1 = await h.app.request('/v1/catalog/themes', { headers: { 'X-Client-Version': '1.0.0' } });
    expect(t1.status).toBe(200);
    expect(t1.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(t1.headers.get('Vary')).toBe('X-Client-Version');
    const body = (await t1.json()) as { data: { themes: { publishStatus: string; themeId: string }[] } };
    expect(body.data.themes.every((t) => t.publishStatus === 'PUBLISHED')).toBe(true);
    expect(body.data.themes.map((t) => t.themeId).sort()).toEqual(['classic-light', 'minimal-dark', 'test-home']);

    const tEtag = t1.headers.get('ETag');
    const t2 = await h.app.request('/v1/catalog/themes', {
      headers: { 'X-Client-Version': '1.0.0', 'If-None-Match': tEtag! },
    });
    expect(t2.status).toBe(304);
    expect(t2.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(t2.headers.get('Vary')).toBe('X-Client-Version');

    const older = await h.app.request('/v1/catalog/themes', {
      headers: { 'X-Client-Version': '0.5.0', 'If-None-Match': tEtag! },
    });
    expect(older.status).toBe(200);
    expect(older.headers.get('ETag')).not.toBe(tEtag);
    const oldBody = (await older.json()) as typeof body;
    expect(oldBody.data.themes.map((theme) => theme.themeId)).not.toContain('test-home');

    for (const version of [undefined, 'garbled', '1.0.0-rc.1']) {
      const requestHeaders: Record<string, string> = { 'If-None-Match': tEtag! };
      if (version !== undefined) requestHeaders['X-Client-Version'] = version;
      const unknown = await h.app.request('/v1/catalog/themes', { headers: requestHeaders });
      expect(unknown.status).toBe(200);
      expect(((await unknown.json()) as typeof body).data.themes).toEqual([]);
    }
  });
});
