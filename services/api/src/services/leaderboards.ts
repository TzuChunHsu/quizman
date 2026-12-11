/**
 * Leaderboard pages and the caller's own place on them (NEW-UI-10 個人名次). Each board's page query and rank query
 * live side by side so their filters and tie order cannot drift apart:
 *  - ranked: current season × answer mode, games > 0, not deleted, not banned; rating DESC, user_id
 *  - classic: current ruleset × answer mode × kind, not deleted, not banned; score DESC, achieved_at, user_id
 *  - topic: topic × answer mode × difficulty × current ruleset, not deleted, not banned; best_correct DESC, updated_at, user_id
 * Every board leaves out guest accounts (AGENTS.md invariant 9; guest policy C keeps guests off official boards even
 * though they now play Classic and keep personal bests).
 * A rank is 1 + the number of rows that sort before the caller's row. Callers that are not on a board get null.
 */
import type { AnySql } from '@ka/db';

type Mode = 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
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
  const [row] = await sql<{ rank: number; rating: number; games: number }[]>`
    WITH me AS (
      SELECT r.user_id, r.rating, r.games FROM game.ratings r JOIN game.profiles p ON p.user_id = r.user_id
      WHERE r.season_id = ${seasonId} AND r.answer_mode = ${answerMode} AND r.user_id = ${userId} AND r.games > 0
        AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now()))
    SELECT me.rating, me.games, 1 + (
      SELECT count(*) FROM game.ratings r JOIN game.profiles p ON p.user_id = r.user_id
      WHERE r.season_id = ${seasonId} AND r.answer_mode = ${answerMode} AND r.games > 0 AND p.deleted_at IS NULL AND NOT p.is_guest
        AND (p.banned_until IS NULL OR p.banned_until < now())
        AND (r.rating > me.rating OR (r.rating = me.rating AND r.user_id < me.user_id)))::int AS rank
    FROM me`;
  return row ?? null;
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
  const [row] = await sql<{ rank: number; score: number; levels: number }[]>`
    WITH me AS (
      SELECT b.user_id, b.score, b.levels, b.achieved_at FROM game.personal_bests b JOIN game.profiles p ON p.user_id = b.user_id
      WHERE b.mode = 'CLASSIC' AND b.answer_mode = ${b.answerMode} AND b.ruleset = ${b.ruleset} AND b.kind = ${b.kind}
        AND b.user_id = ${userId} AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now()))
    SELECT me.score, me.levels, 1 + (
      SELECT count(*) FROM game.personal_bests b JOIN game.profiles p ON p.user_id = b.user_id
      WHERE b.mode = 'CLASSIC' AND b.answer_mode = ${b.answerMode} AND b.ruleset = ${b.ruleset} AND b.kind = ${b.kind}
        AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())
        AND (b.score > me.score OR (b.score = me.score AND (b.achieved_at, b.user_id) < (me.achieved_at, me.user_id))))::int AS rank
    FROM me`;
  return row ? { ...row, score: Number(row.score) } : null;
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
  const [row] = await sql<{ rank: number; correct: number; stars: number }[]>`
    WITH me AS (
      SELECT t.user_id, t.best_correct, t.best_stars, t.updated_at FROM game.topic_progress t JOIN game.profiles p ON p.user_id = t.user_id
      WHERE t.topic_id = ${t.topicId} AND t.answer_mode = ${t.answerMode} AND t.difficulty = ${t.difficulty} AND t.ruleset = ${t.ruleset}
        AND t.user_id = ${userId} AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now()))
    SELECT me.best_correct AS correct, me.best_stars AS stars, 1 + (
      SELECT count(*) FROM game.topic_progress t JOIN game.profiles p ON p.user_id = t.user_id
      WHERE t.topic_id = ${t.topicId} AND t.answer_mode = ${t.answerMode} AND t.difficulty = ${t.difficulty} AND t.ruleset = ${t.ruleset}
        AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())
        AND (t.best_correct > me.best_correct OR (t.best_correct = me.best_correct AND (t.updated_at, t.user_id) < (me.updated_at, me.user_id))))::int AS rank
    FROM me`;
  return row ?? null;
}
