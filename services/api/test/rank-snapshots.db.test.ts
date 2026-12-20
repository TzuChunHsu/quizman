/**
 * Deep ranks from snapshots (Owner decision 2026-12-11): ranks 1–1,000 live; below that a snapshot at most 5 minutes
 * old plus a live count of the rows between the nearest sample and the caller. Covers ties, guests, bans, deleted
 * accounts, seasons, the 1,000 / 1,001 boundary, staleness and the rebuild rules.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  boardFromKey,
  classicRank,
  LIVE_RANK_LIMIT,
  RANK_SNAPSHOT_MAX_AGE_MS,
  rankedRank,
  rebuildRankSnapshots,
} from '../src/services/leaderboards';
import { call, publishSynthetic, setup, token, uid, type Harness } from './helpers';

const MIN = 60_000;
let h: Harness;
let topicId: string;
const board = { answerMode: 'MULTIPLE_CHOICE' as const, ruleset: 'deep-ranks', kind: 'ANY' as const };
let order: string[] = [];
const seasons = [uid(), uid()];
let now: number;

/** The exact public order of the classic board, from the same rule as the page. */
const exactOrder = async () =>
  (
    await h.admin<{ user_id: string }[]>`
      SELECT b.user_id::text FROM game.personal_bests b JOIN game.profiles p USING (user_id)
      WHERE b.ruleset = 'deep-ranks' AND p.deleted_at IS NULL AND NOT p.is_guest
        AND (p.banned_until IS NULL OR p.banned_until < now())
      ORDER BY b.score DESC, b.achieved_at, b.user_id`
  ).map((r) => r.user_id);

beforeAll(async () => {
  h = await setup('rank_snapshots');
  const r = await publishSynthetic(h, { releaseId: 'deep-1', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
  now = h.clock.now();
  // 2,600 players: every 17th a guest, every 19th banned, every 23rd deleted; 60 distinct scores and timestamps that
  // differ only in microseconds, so ties decide most places
  await h.admin`
    INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest, banned_until, deleted_at)
    SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'p' || g, 'a' || g, g % 17 = 0,
           CASE WHEN g % 19 = 0 THEN timestamptz '2099-01-01' END, CASE WHEN g % 23 = 0 THEN now() END
    FROM generate_series(1, 2600) g`;
  await h.admin`
    INSERT INTO game.personal_bests (user_id, mode, answer_mode, ruleset, kind, score, levels, revives, run_id, achieved_at)
    SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'CLASSIC', 'MULTIPLE_CHOICE', 'deep-ranks', 'ANY',
           (g * 7919 % 60) * 100, 1, 0, gen_random_uuid(),
           timestamptz '2026-12-01 10:00:00+00' + (g % 5) * interval '1 microsecond'
    FROM generate_series(1, 2600) g`;
  await h.admin`
    INSERT INTO game.topic_progress (user_id, topic_id, answer_mode, difficulty, ruleset, question_count, best_correct, updated_at)
    SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ${topicId}, 'MULTIPLE_CHOICE', 'HARD', 'deep-ranks', 10,
           g * 31 % 11, timestamptz '2026-12-01 10:00:00+00' + (g % 3) * interval '1 microsecond'
    FROM generate_series(1, 2600) g`;
  for (const [i, s] of seasons.entries())
    await h.admin`INSERT INTO game.seasons (season_id, name, starts_at, ends_at, status, ruleset_hash)
                  VALUES (${s}, ${`D${i}`}, now() - interval '30 days', now() + interval '30 days',
                          ${i === 1 ? 'ACTIVE' : 'FINALIZED'}, 'x')`;
  // season 0 reverses season 1's order, so mixing seasons would show
  await h.admin`
    INSERT INTO game.ratings (season_id, answer_mode, user_id, rating, games)
    SELECT s, 'MULTIPLE_CHOICE', ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
           CASE WHEN s = ${seasons[0]!}::uuid THEN 1000 + g % 40 ELSE 1040 - g % 40 END, 1 + g % 3
    FROM generate_series(1, 2600) g, unnest(ARRAY[${seasons[0]!}::uuid, ${seasons[1]!}::uuid]) s`;
  order = await exactOrder();
  expect(order.length).toBeGreaterThan(2000);
});
afterAll(async () => h?.close());

describe('deep ranks', () => {
  it('counts a deep rank live and asks for a snapshot when none exists', async () => {
    const me = order[1500]!;
    const r = await classicRank(h.api, board, me, { now });
    expect(r).toMatchObject({ rank: 1501, rankRealtime: true });
    const [snap] = await h.admin<{ as_of: Date | null }[]>`
      SELECT as_of FROM game.leaderboard_rank_snapshots WHERE board_key = ${`classic|MULTIPLE_CHOICE|deep-ranks|ANY`}`;
    expect(snap).toEqual({ as_of: null });
  });

  it('after a rebuild, every place matches the public order, live up to 1,000 and from the snapshot below', async () => {
    const res = await rebuildRankSnapshots(h.api, now);
    expect(res).toMatchObject({ built: 1 });
    const [snap] = await h.admin<{ eligible_count: number; n: number }[]>`
      SELECT s.eligible_count, (SELECT count(*)::int FROM game.leaderboard_rank_samples x WHERE x.board_key = s.board_key) AS n
      FROM game.leaderboard_rank_snapshots s WHERE board_key = 'classic|MULTIPLE_CHOICE|deep-ranks|ANY'`;
    expect(snap!.eligible_count).toBe(order.length);
    expect(snap!.n).toBe(Math.ceil(order.length / 100));
    const at = new Date(now).toISOString();
    for (const [i, u] of order.entries()) {
      if (i % 7 !== 0 && Math.abs(i - LIVE_RANK_LIMIT) > 3 && i % 100 > 2) continue;
      const r = await classicRank(h.api, board, u, { now: now + 2 * MIN });
      expect(r?.rank, `row ${i}`).toBe(i + 1);
      expect(r?.rankRealtime, `row ${i}`).toBe(i + 1 <= LIVE_RANK_LIMIT);
      if (i + 1 > LIVE_RANK_LIMIT) expect(r?.rankAsOf).toBe(at);
    }
  });

  it('places 1,000 and 1,001 on either side of the live limit', async () => {
    const r1000 = await classicRank(h.api, board, order[999]!, { now: now + MIN });
    const r1001 = await classicRank(h.api, board, order[1000]!, { now: now + MIN });
    expect(r1000).toMatchObject({ rank: 1000, rankRealtime: true });
    expect(r1001).toMatchObject({ rank: 1001, rankRealtime: false });
  });

  it("shows the player's own new score at once and places it from the nearest sample", async () => {
    const me = order[2000]!;
    const above = order[1199]!;
    const [a] = await h.admin<{ score: string; achieved_at: string }[]>`
      SELECT score, achieved_at::text FROM game.personal_bests WHERE user_id = ${above} AND ruleset = 'deep-ranks'`;
    const [old] = await h.admin<{ score: string; achieved_at: string }[]>`
      SELECT score, achieved_at::text FROM game.personal_bests WHERE user_id = ${me} AND ruleset = 'deep-ranks'`;
    // the player beats row 1,200 by sharing its score with an earlier time
    await h.admin`UPDATE game.personal_bests SET score = ${a!.score}, achieved_at = ${a!.achieved_at}::text::timestamptz - interval '1 microsecond'
                  WHERE user_id = ${me} AND ruleset = 'deep-ranks'`;
    try {
      const r = await classicRank(h.api, board, me, { now: now + 3 * MIN });
      expect(r?.score).toBe(Number(a!.score));
      // the new place is among row 1,200's ties: wherever the public order puts it, the rank agrees
      const exact = (await exactOrder()).indexOf(me) + 1;
      expect(exact).toBeGreaterThan(1100);
      expect(exact).toBeLessThanOrEqual(1200);
      expect(r).toMatchObject({ rank: exact, rankRealtime: false });
    } finally {
      await h.admin`UPDATE game.personal_bests SET score = ${old!.score}, achieved_at = ${old!.achieved_at}::text::timestamptz
                    WHERE user_id = ${me} AND ruleset = 'deep-ranks'`;
    }
  });

  it('never uses a snapshot older than 5 minutes, and the next rebuild refreshes it', async () => {
    const me = order[1800]!;
    const late = now + RANK_SNAPSHOT_MAX_AGE_MS + 1;
    const r = await classicRank(h.api, board, me, { now: late });
    expect(r).toMatchObject({ rank: 1801, rankRealtime: true, rankAsOf: new Date(late).toISOString() });
    expect(await rebuildRankSnapshots(h.api, late)).toMatchObject({ built: 1 });
    const again = await classicRank(h.api, board, me, { now: late + MIN });
    expect(again).toMatchObject({ rank: 1801, rankRealtime: false, rankAsOf: new Date(late).toISOString() });
    now = late;
  });

  it('rebuilds only boards that were asked about recently and whose snapshot is over 4 minutes old', async () => {
    expect(await rebuildRankSnapshots(h.api, now + 3 * MIN)).toMatchObject({ due: 0, built: 0 });
    // nobody asked for 11 minutes: no rebuild, however old the snapshot
    await h.admin`UPDATE game.leaderboard_rank_snapshots SET requested_at = ${new Date(now - MIN)}`;
    expect(await rebuildRankSnapshots(h.api, now + 11 * MIN)).toMatchObject({ due: 0, built: 0 });
  });

  it('players who are banned, deleted or guests get no place, and do not take one from others', async () => {
    const banned = '00000000-0000-4000-8000-' + String(19 * 50).padStart(12, '0');
    const deleted = '00000000-0000-4000-8000-' + String(23 * 50).padStart(12, '0');
    const guest = '00000000-0000-4000-8000-' + String(17 * 50).padStart(12, '0');
    for (const u of [banned, deleted, guest]) expect(await classicRank(h.api, board, u, { now })).toBeNull();
    // a ban after the snapshot: the banned player has no place at once; places below it may lag by one until rebuild
    const victim = order[1500]!;
    const below = order[1700]!;
    await h.admin`UPDATE game.profiles SET banned_until = timestamptz '2099-01-01' WHERE user_id = ${victim}`;
    try {
      expect(await classicRank(h.api, board, victim, { now: now + MIN })).toBeNull();
      const lagging = await classicRank(h.api, board, below, { now: now + MIN });
      expect([1700, 1701]).toContain(lagging?.rank);
      await h.admin`UPDATE game.leaderboard_rank_snapshots SET requested_at = ${new Date(now + MIN)}`;
      expect(await rebuildRankSnapshots(h.api, now + 5 * MIN)).toMatchObject({ built: 1 });
      expect(await classicRank(h.api, board, below, { now: now + 6 * MIN })).toMatchObject({
        rank: 1700,
        rankRealtime: false,
      });
    } finally {
      await h.admin`UPDATE game.profiles SET banned_until = NULL WHERE user_id = ${victim}`;
    }
  });

  it('keeps seasons apart on ranked boards and ignores keys of the removed topic board', async () => {
    const t = now + 10 * MIN;
    const exactRanked = async (season: string) =>
      (
        await h.admin<{ user_id: string }[]>`
          SELECT r.user_id::text FROM game.ratings r JOIN game.profiles p USING (user_id)
          WHERE r.season_id = ${season} AND r.answer_mode = 'MULTIPLE_CHOICE' AND r.games > 0 AND p.deleted_at IS NULL
            AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())
          ORDER BY r.rating DESC, r.user_id`
      ).map((r) => r.user_id);
    const s0 = await exactRanked(seasons[0]!);
    const s1 = await exactRanked(seasons[1]!);
    const me = s1[1600]!;
    expect(s0.indexOf(me)).not.toBe(1600);
    // ask once per board so both get rebuilt, then compare
    await rankedRank(h.api, seasons[0]!, 'MULTIPLE_CHOICE', me, { now: t });
    await rankedRank(h.api, seasons[1]!, 'MULTIPLE_CHOICE', me, { now: t });
    // a snapshot request left by an old API version for the removed topic board is skipped, never rebuilt
    expect(boardFromKey(h.api, `topic|${topicId}|MULTIPLE_CHOICE|HARD|deep-ranks`)).toBeNull();
    expect((await rebuildRankSnapshots(h.api, t)).built).toBeGreaterThanOrEqual(2);
    for (const i of [1000, 1001, 1234, 1600, 2100]) {
      expect((await rankedRank(h.api, seasons[1]!, 'MULTIPLE_CHOICE', s1[i]!, { now: t + MIN }))?.rank).toBe(i + 1);
      expect((await rankedRank(h.api, seasons[0]!, 'MULTIPLE_CHOICE', s0[i]!, { now: t + MIN }))?.rank).toBe(i + 1);
    }
  });

  it('lists exactly the top 100 with tiers, without exposing user IDs', async () => {
    const top = await call(h, 'GET', '/v1/leaderboards/ranked?answerMode=MULTIPLE_CHOICE&top=100');
    expect(top.status).toBe(200);
    const entries = top.body.data.entries;
    expect(entries).toHaveLength(100);
    expect(entries[0]).toMatchObject({ rank: 1, tier: expect.any(String) });
    expect(entries[99]).toMatchObject({ rank: 100, tier: expect.any(String) });
    expect(entries[0]).not.toHaveProperty('userId');
  });

  it('returns a floor without a fresh snapshot and never advertises its percentile', async () => {
    await h.admin`UPDATE game.leaderboard_rank_snapshots SET as_of = NULL WHERE board_key = ${`ranked|${seasons[1]}|MULTIPLE_CHOICE`}`;
    const [player] = await h.admin<{ user_id: string }[]>`
      SELECT r.user_id FROM game.ratings r JOIN game.profiles p USING (user_id)
      WHERE r.season_id = ${seasons[1]!} AND r.answer_mode = 'MULTIPLE_CHOICE' AND r.games > 0
        AND p.deleted_at IS NULL AND NOT p.is_guest AND p.banned_until IS NULL
      ORDER BY r.rating DESC, r.user_id OFFSET 1600 LIMIT 1`;
    const own = async () =>
      await call(h, 'GET', '/v1/me/leaderboard-rank?board=ranked&answerMode=MULTIPLE_CHOICE&precision=bounded', {
        token: await token(h, player!.user_id),
      });
    const floor = await own();
    expect(floor.status).toBe(200);
    expect(floor.body.data.entry).toMatchObject({ rank: 1001, rankFloor: true, rankRealtime: true });
    expect(floor.body.data.entry).not.toHaveProperty('topPct');
    // /v1 uses the harness clock; rebuild directly at that same time for freshness.
    await h.admin`UPDATE game.leaderboard_rank_snapshots SET requested_at = ${new Date(h.clock.now())}, as_of = NULL
      WHERE board_key = ${`ranked|${seasons[1]}|MULTIPLE_CHOICE`}`;
    await rebuildRankSnapshots(h.api, h.clock.now());
    const estimate = await own();
    expect(estimate.body.data.entry).toMatchObject({ rankRealtime: false, topPct: expect.any(Number) });
    expect(estimate.body.data.entry.rank).toBeGreaterThan(1001);
  });

  it('does not publish a percentile when a fresh snapshot interval exceeds the bounded scan', async () => {
    const key = `ranked|${seasons[1]}|MULTIPLE_CHOICE`;
    await h.admin`INSERT INTO game.leaderboard_rank_snapshots (board_key, requested_at)
      VALUES (${key}, ${new Date(h.clock.now())})
      ON CONFLICT (board_key) DO UPDATE SET requested_at = EXCLUDED.requested_at, as_of = NULL`;
    await rebuildRankSnapshots(h.api, h.clock.now(), { sampleEvery: 400 });
    const [snapshot] = await h.admin<{ as_of: Date; sample_every: number; eligible_count: number }[]>`
      SELECT as_of, sample_every, eligible_count FROM game.leaderboard_rank_snapshots WHERE board_key = ${key}`;
    expect(snapshot).toMatchObject({ as_of: new Date(h.clock.now()), sample_every: 400 });
    expect(snapshot!.eligible_count).toBeGreaterThan(1470);
    const [player] = await h.admin<{ user_id: string }[]>`
      SELECT r.user_id FROM game.ratings r JOIN game.profiles p USING (user_id)
      WHERE r.season_id = ${seasons[1]!} AND r.answer_mode = 'MULTIPLE_CHOICE' AND r.games > 0
        AND p.deleted_at IS NULL AND NOT p.is_guest AND p.banned_until IS NULL
      ORDER BY r.rating DESC, r.user_id OFFSET 1470 LIMIT 1`;
    const response = await call(
      h,
      'GET',
      '/v1/me/leaderboard-rank?board=ranked&answerMode=MULTIPLE_CHOICE&precision=bounded',
      {
        token: await token(h, player!.user_id),
      },
    );
    expect(response.status).toBe(200);
    expect(response.body.data.entry).toMatchObject({ rank: 1001, rankFloor: true, rankRealtime: true });
    expect(response.body.data.entry).not.toHaveProperty('topPct');
  });

  it('returns the place and its time to the player through the API', async () => {
    const ranked = (
      await h.admin<{ user_id: string }[]>`
        SELECT r.user_id::text FROM game.ratings r JOIN game.profiles p USING (user_id)
        WHERE r.season_id = ${seasons[1]!} AND r.games > 0 AND p.deleted_at IS NULL AND NOT p.is_guest
          AND (p.banned_until IS NULL OR p.banned_until < now())
        ORDER BY r.rating DESC, r.user_id`
    ).map((r) => r.user_id);
    for (const i of [10, 1300]) {
      const res = await call(h, 'GET', '/v1/me/leaderboard-rank?board=ranked&answerMode=MULTIPLE_CHOICE', {
        token: await token(h, ranked[i]!),
      });
      expect(res.status).toBe(200);
      expect(res.body.data.seasonId).toBe(seasons[1]);
      expect(res.body.data.entry).toMatchObject({ rank: i + 1, rankRealtime: expect.any(Boolean) });
      expect(Number.isNaN(Date.parse(res.body.data.entry.rankAsOf))).toBe(false);
    }
  });
});
