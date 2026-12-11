/**
 * Leaderboard pages and the caller's own place on them (NEW-UI-10 個人名次). Each board's page query and rank query
 * live side by side so their filters and tie order cannot drift apart:
 *  - ranked: current season × answer mode, games > 0, not deleted, not banned; rating DESC, user_id
 *  - classic: current ruleset × answer mode × kind, not deleted, not banned; score DESC, achieved_at, user_id
 *  - topic: topic × answer mode × difficulty × current ruleset, not deleted, not banned; best_correct DESC, updated_at, user_id
 * Every board leaves out guest accounts (AGENTS.md invariant 9; guest policy C keeps guests off official boards even
 * though they now play Classic and keep personal bests).
 * A rank is 1 + the number of rows that sort before the caller's row. Callers that are not on a board get null.
 * The caller's row is read first and the count runs with its values as parameters: PostgreSQL then plans the count for
 * that position (timestamps are sent as ::text::timestamptz: a bare ::timestamptz parameter goes through a JS Date and loses microseconds; an index range scan from the top for high ranks) instead of a generic plan that scanned the whole
 * board and every profile (about 0.3 s per rank at a million players, docs/PERFORMANCE_BENCHMARK.md).
 */
import type { AnySql } from '@ka/db';

type Mode = 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';

/** The board's eligibility rule (not deleted, not a guest, not banned), as a correlated check on alias `a`. */
const listed = (sql: AnySql, a: string) =>
  sql`EXISTS (SELECT 1 FROM game.profiles p WHERE p.user_id = ${sql(a)}.user_id AND p.deleted_at IS NULL AND NOT p.is_guest
    AND (p.banned_until IS NULL OR p.banned_until < now()))`;
interface Named {
  nickname: string;
  public_alias: string;
  alias: boolean;
}

export function rankedPage(sql: AnySql, seasonId: string, answerMode: Mode, limit: number, offset: number) {
  return sql<(Named & { rating: number; games: number })[]>`
    SELECT p.nickname, p.public_alias, coalesce((p.settings->>'leaderboardAlias')::boolean, false) AS alias, r.rating, r.games
    FROM game.ratings r JOIN game.profiles p ON p.user_id = r.user_id
    WHERE r.season_id = ${seasonId} AND r.answer_mode = ${answerMode} AND r.games > 0 AND p.deleted_at IS NULL AND NOT p.is_guest
      AND (p.banned_until IS NULL OR p.banned_until < now())
    ORDER BY r.rating DESC, r.user_id LIMIT ${limit} OFFSET ${offset}`;
}

export async function rankedRank(sql: AnySql, seasonId: string, answerMode: Mode, userId: string) {
  const [me] = await sql<{ user_id: string; rating: number; games: number }[]>`
    SELECT r.user_id, r.rating, r.games FROM game.ratings r JOIN game.profiles p ON p.user_id = r.user_id
    WHERE r.season_id = ${seasonId} AND r.answer_mode = ${answerMode} AND r.user_id = ${userId} AND r.games > 0
      AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())`;
  if (!me) return null;
  const [{ n }] = (await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.ratings r
    WHERE r.season_id = ${seasonId} AND r.answer_mode = ${answerMode} AND r.games > 0
      AND r.rating >= ${me.rating} AND (r.rating > ${me.rating} OR (r.rating = ${me.rating} AND r.user_id < ${me.user_id}))
      AND ${listed(sql, 'r')}`) as unknown as [{ n: number }];
  return { rating: me.rating, games: me.games, rank: 1 + n };
}

export function classicPage(
  sql: AnySql,
  b: { answerMode: Mode; ruleset: string; kind: 'ANY' | 'PURE' },
  limit: number,
  offset: number,
) {
  return sql<(Named & { score: number; levels: number; revives: number })[]>`
    SELECT p.nickname, p.public_alias, coalesce((p.settings->>'leaderboardAlias')::boolean, false) AS alias, b.score, b.levels, b.revives
    FROM game.personal_bests b JOIN game.profiles p ON p.user_id = b.user_id
    WHERE b.mode = 'CLASSIC' AND b.answer_mode = ${b.answerMode} AND b.ruleset = ${b.ruleset} AND b.kind = ${b.kind} AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())
    ORDER BY b.score DESC, b.achieved_at, b.user_id LIMIT ${limit} OFFSET ${offset}`;
}

export async function classicRank(
  sql: AnySql,
  b: { answerMode: Mode; ruleset: string; kind: 'ANY' | 'PURE' },
  userId: string,
) {
  const [me] = await sql<{ user_id: string; score: string | number; levels: number; achieved_at: string }[]>`
    SELECT b.user_id, b.score, b.levels, b.achieved_at::text AS achieved_at FROM game.personal_bests b JOIN game.profiles p ON p.user_id = b.user_id
    WHERE b.mode = 'CLASSIC' AND b.answer_mode = ${b.answerMode} AND b.ruleset = ${b.ruleset} AND b.kind = ${b.kind}
      AND b.user_id = ${userId} AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())`;
  if (!me) return null;
  const score = Number(me.score);
  const [{ n }] = (await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.personal_bests b
    WHERE b.mode = 'CLASSIC' AND b.answer_mode = ${b.answerMode} AND b.ruleset = ${b.ruleset} AND b.kind = ${b.kind}
      AND b.score >= ${score}
      AND (b.score > ${score} OR (b.score = ${score} AND (b.achieved_at, b.user_id) < (${me.achieved_at}::text::timestamptz, ${me.user_id}::uuid)))
      AND ${listed(sql, 'b')}`) as unknown as [{ n: number }];
  return { score, levels: me.levels, rank: 1 + n };
}

export function topicPage(
  sql: AnySql,
  t: { topicId: string; answerMode: Mode; difficulty: string; ruleset: string },
  limit: number,
  offset: number,
) {
  return sql<(Named & { best_correct: number; best_stars: number })[]>`
    SELECT p.nickname, p.public_alias, coalesce((p.settings->>'leaderboardAlias')::boolean, false) AS alias, t.best_correct, t.best_stars
    FROM game.topic_progress t JOIN game.profiles p ON p.user_id = t.user_id
    WHERE t.topic_id = ${t.topicId} AND t.answer_mode = ${t.answerMode} AND t.difficulty = ${t.difficulty} AND t.ruleset = ${t.ruleset} AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())
    ORDER BY t.best_correct DESC, t.updated_at, t.user_id LIMIT ${limit} OFFSET ${offset}`;
}

export async function topicRank(
  sql: AnySql,
  t: { topicId: string; answerMode: Mode; difficulty: string; ruleset: string },
  userId: string,
) {
  const [me] = await sql<{ user_id: string; best_correct: number; best_stars: number; updated_at: string }[]>`
    SELECT t.user_id, t.best_correct, t.best_stars, t.updated_at::text AS updated_at FROM game.topic_progress t JOIN game.profiles p ON p.user_id = t.user_id
    WHERE t.topic_id = ${t.topicId} AND t.answer_mode = ${t.answerMode} AND t.difficulty = ${t.difficulty} AND t.ruleset = ${t.ruleset}
      AND t.user_id = ${userId} AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())`;
  if (!me) return null;
  const [{ n }] = (await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.topic_progress t
    WHERE t.topic_id = ${t.topicId} AND t.answer_mode = ${t.answerMode} AND t.difficulty = ${t.difficulty} AND t.ruleset = ${t.ruleset}
      AND t.best_correct >= ${me.best_correct}
      AND (t.best_correct > ${me.best_correct}
           OR (t.best_correct = ${me.best_correct} AND (t.updated_at, t.user_id) < (${me.updated_at}::text::timestamptz, ${me.user_id}::uuid)))
      AND ${listed(sql, 't')}`) as unknown as [{ n: number }];
  return { correct: me.best_correct, stars: me.best_stars, rank: 1 + n };
}
