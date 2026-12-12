/**
 * NEW-UI-10 個人名次: GET /v1/me/leaderboard-rank gives the caller's place on each board with the same filters and
 * tie order as the public page, and null when the caller is not on that board.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rolloverSeason } from '../src/jobs/tasks';
import { classicPage, classicRank, topicRank } from '../src/services/leaderboards';
import { call, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
let season: string;
const users = { a: uid(), b: uid(), c: uid(), d: uid() };
const tok = async (u: string) => token(h, u);

beforeAll(async () => {
  h = await setup('boards');
  const r = await publishSynthetic(h, { releaseId: 'r-boards-1', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
  await rolloverSeason(h.api, h.clock.now());
  for (const u of Object.values(users))
    expect((await call(h, 'GET', '/v1/me', { token: await tok(u) })).status).toBe(200);
  const [s] = await h.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`;
  season = s!.season_id;
});
afterAll(async () => h?.close());

const rank = async (u: string, qs: string) => {
  const r = await call(h, 'GET', `/v1/me/leaderboard-rank?${qs}`, { token: await tok(u) });
  expect(r.status, JSON.stringify(r.body.error)).toBe(200);
  return r.body.data;
};

describe('own leaderboard rank (NEW-UI-10)', () => {
  it('ranked: matches the public page, breaks ties by the same order and skips banned players', async () => {
    const { a, b, c, d } = users;
    for (const [u, rating] of [
      [a, 1100],
      [b, 1050],
      [c, 1050],
      [d, 1200],
    ] as const)
      await h.admin`INSERT INTO game.ratings (season_id, answer_mode, user_id, rating, games, wins)
        VALUES (${season}, 'MULTIPLE_CHOICE', ${u}, ${rating}, 3, 1)`;
    const page = await call(h, 'GET', '/v1/leaderboards/ranked?answerMode=MULTIPLE_CHOICE');
    const ratings = page.body.data.entries.map((e: { rating: number }) => e.rating);
    expect(ratings).toEqual([1200, 1100, 1050, 1050]);
    const [first, second] = [b, c].sort(); // equal rating: lower user id first, as on the page
    expect((await rank(d, 'board=ranked&answerMode=MULTIPLE_CHOICE')).entry).toEqual({
      rankAsOf: expect.any(String),
      rankRealtime: true,
      rank: 1,
      rating: 1200,
      games: 3,
    });
    expect((await rank(a, 'board=ranked&answerMode=MULTIPLE_CHOICE')).entry.rank).toBe(2);
    expect((await rank(first!, 'board=ranked&answerMode=MULTIPLE_CHOICE')).entry.rank).toBe(3);
    expect((await rank(second!, 'board=ranked&answerMode=MULTIPLE_CHOICE')).entry.rank).toBe(4);
    // not on the TEXT board at all
    expect((await rank(a, 'board=ranked&answerMode=TEXT_ENTRY')).entry).toBeNull();

    // a banned player leaves the page and nobody counts them; the banned player has no rank
    await h.admin`UPDATE game.profiles SET banned_until = now() + interval '1 day' WHERE user_id = ${d}`;
    expect((await rank(a, 'board=ranked&answerMode=MULTIPLE_CHOICE')).entry.rank).toBe(1);
    expect((await rank(d, 'board=ranked&answerMode=MULTIPLE_CHOICE')).entry).toBeNull();
    await h.admin`UPDATE game.profiles SET banned_until = NULL WHERE user_id = ${d}`;
  });

  it('classic: score, then the earlier best wins a tie; PURE is its own board', async () => {
    const { a, b, c } = users;
    const ruleset = (await call(h, 'GET', '/v1/leaderboards/classic?answerMode=MULTIPLE_CHOICE')).body.data.ruleset;
    const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 0, m));
    for (const [u, score, when] of [
      [a, 900, at(5)],
      [b, 900, at(1)],
      [c, 1500, at(9)],
    ] as const)
      await h.admin`INSERT INTO game.personal_bests (user_id, mode, answer_mode, ruleset, kind, score, levels, revives, run_id, achieved_at)
        VALUES (${u}, 'CLASSIC', 'MULTIPLE_CHOICE', ${ruleset}, 'ANY', ${score}, 4, 0, ${uid()}, ${when})`;
    const page = await call(h, 'GET', '/v1/leaderboards/classic?answerMode=MULTIPLE_CHOICE');
    expect(page.body.data.entries.map((e: { score: number }) => Number(e.score))).toEqual([1500, 900, 900]);
    expect((await rank(c, 'board=classic&answerMode=MULTIPLE_CHOICE')).entry).toEqual({
      rankAsOf: expect.any(String),
      rankRealtime: true,
      rank: 1,
      score: 1500,
      levels: 4,
    });
    expect((await rank(b, 'board=classic&answerMode=MULTIPLE_CHOICE')).entry.rank).toBe(2);
    expect((await rank(a, 'board=classic&answerMode=MULTIPLE_CHOICE')).entry.rank).toBe(3);
    expect((await rank(a, 'board=classic&answerMode=MULTIPLE_CHOICE&kind=PURE')).entry).toBeNull();

    // a banned player drops off the classic board the same way as on ranked (KI-RULE-01)
    await h.admin`UPDATE game.profiles SET banned_until = now() + interval '1 day' WHERE user_id = ${c}`;
    expect((await rank(b, 'board=classic&answerMode=MULTIPLE_CHOICE')).entry.rank).toBe(1);
    expect((await rank(c, 'board=classic&answerMode=MULTIPLE_CHOICE')).entry).toBeNull();
    await h.admin`UPDATE game.profiles SET banned_until = NULL WHERE user_id = ${c}`;
  });

  it('topic: best correct, then the earlier update; banned and deleted players no longer count', async () => {
    const { a, b, d } = users;
    const ruleset = (await call(h, 'GET', `/v1/leaderboards/topics/${topicId}?answerMode=TEXT_ENTRY&difficulty=EASY`))
      .body.data.ruleset;
    for (const [u, correct, m] of [
      [a, 7, 3],
      [b, 9, 4],
      [d, 9, 2],
    ] as const)
      await h.admin`INSERT INTO game.topic_progress (user_id, topic_id, answer_mode, difficulty, ruleset, question_count, best_stars, best_correct, plays, updated_at)
        VALUES (${u}, ${topicId}, 'TEXT_ENTRY', 'EASY', ${ruleset}, 10, 2, ${correct}, 1, ${new Date(Date.UTC(2026, 11, 1, 0, m))})`;
    const qs = `board=topic&answerMode=TEXT_ENTRY&topicId=${topicId}&difficulty=EASY`;
    expect((await rank(d, qs)).entry).toEqual({
      rank: 1,
      correct: 9,
      stars: 2,
      rankAsOf: expect.any(String),
      rankRealtime: true,
    });
    expect((await rank(b, qs)).entry.rank).toBe(2);
    expect((await rank(a, qs)).entry.rank).toBe(3);
    expect((await rank(a, qs.replace('EASY', 'HARD'))).entry).toBeNull();
    await h.admin`UPDATE game.profiles SET banned_until = now() + interval '1 day' WHERE user_id = ${b}`;
    expect((await rank(d, qs)).entry.rank).toBe(1);
    expect((await rank(a, qs)).entry.rank).toBe(2);
    expect((await rank(b, qs)).entry).toBeNull();
    await h.admin`UPDATE game.profiles SET banned_until = NULL WHERE user_id = ${b}`;
    await h.admin`UPDATE game.profiles SET deleted_at = now() WHERE user_id = ${d}`;
    expect((await rank(a, qs)).entry.rank).toBe(2);
  });

  it('rejects a topic query without a topic and never returns other user ids', async () => {
    const bad = await call(h, 'GET', '/v1/me/leaderboard-rank?board=topic&answerMode=TEXT_ENTRY', {
      token: await tok(users.a),
    });
    expect(bad.status).toBe(400);
    const r = await rank(users.a, 'board=ranked&answerMode=MULTIPLE_CHOICE');
    for (const u of [users.b, users.c, users.d]) expect(JSON.stringify(r)).not.toContain(u);
  });
});

describe('rank agrees with the public page order on every row', () => {
  it('handles ties down to the microsecond, guests, bans and deleted players', async () => {
    const board = { answerMode: 'MULTIPLE_CHOICE' as const, ruleset: 'rank-agreement', kind: 'ANY' as const };
    const tboard = { topicId, answerMode: 'MULTIPLE_CHOICE' as const, difficulty: 'HARD', ruleset: 'rank-agreement' };
    const n = 240;
    const ids = Array.from({ length: n }, () => uid());
    const base = '2026-12-01 10:00:00+00';
    for (const [i, id] of ids.entries()) {
      await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest, banned_until, deleted_at)
        VALUES (${id}, ${`r${i}`}, ${`a${i}`}, ${i % 7 === 0}, ${i % 11 === 0 ? new Date('2099-01-01T00:00:00Z') : null},
                ${i % 13 === 0 ? new Date(h.clock.now()) : null})`;
      // few distinct scores and timestamps that differ only in microseconds (finer than a JS Date), so tie order
      // decides most places
      const micros = i % 5;
      await h.admin`INSERT INTO game.personal_bests (user_id, mode, answer_mode, ruleset, kind, score, levels, revives, run_id,
        achieved_at) VALUES (${id}, 'CLASSIC', 'MULTIPLE_CHOICE', 'rank-agreement', 'ANY', ${(i % 4) * 100}, 1, 0, ${uid()},
        ${base}::text::timestamptz + ${micros} * interval '1 microsecond')`;
      await h.admin`INSERT INTO game.topic_progress (user_id, topic_id, answer_mode, difficulty, ruleset, question_count,
        best_correct, updated_at) VALUES (${id}, ${topicId}, 'MULTIPLE_CHOICE', 'HARD', 'rank-agreement', 10, ${i % 3},
        ${base}::text::timestamptz + ${micros} * interval '1 microsecond')`;
    }
    const page = await classicPage(h.api, board, 1000, 0);
    const order = await h.admin<{ user_id: string }[]>`
      SELECT b.user_id FROM game.personal_bests b JOIN game.profiles p USING (user_id)
      WHERE b.ruleset = 'rank-agreement' AND p.deleted_at IS NULL AND NOT p.is_guest
        AND (p.banned_until IS NULL OR p.banned_until < now())
      ORDER BY b.score DESC, b.achieved_at, b.user_id`;
    expect(page).toHaveLength(order.length);
    for (const [i, r] of order.entries()) expect((await classicRank(h.api, board, r.user_id))?.rank).toBe(i + 1);
    const torder = await h.admin<{ user_id: string }[]>`
      SELECT t.user_id FROM game.topic_progress t JOIN game.profiles p USING (user_id)
      WHERE t.ruleset = 'rank-agreement' AND p.deleted_at IS NULL AND NOT p.is_guest
        AND (p.banned_until IS NULL OR p.banned_until < now())
      ORDER BY t.best_correct DESC, t.updated_at, t.user_id`;
    for (const [i, r] of torder.entries()) expect((await topicRank(h.api, tboard, r.user_id))?.rank).toBe(i + 1);
    // players that are not listed have no rank
    expect(await classicRank(h.api, board, ids[0]!)).toBeNull(); // guest
    expect(await topicRank(h.api, tboard, ids[11]!)).toBeNull(); // banned
  });
});
