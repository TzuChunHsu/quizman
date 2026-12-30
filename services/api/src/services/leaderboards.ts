/**
 * Leaderboard pages and the caller's own place on them (NEW-UI-10 個人名次). Each board's page query and rank query
 * live side by side so their filters and tie order cannot drift apart:
 *  - ranked: current season × answer mode, games > 0, not deleted, not banned; rating DESC, user_id
 *  - classic: current ruleset × answer mode × kind, not deleted, not banned; score DESC, achieved_at, user_id. The
 *    public board and the player's place on it are PURE only (no revive of any kind, 2026Q4); ANY bests stay as
 *    personal records.
 * The topic public board was removed in the 2026Q4 rework (OWNER_DECISIONS 2026-12-12): topic progress, stars,
 * completion and mastery stay personal, and snapshot keys of the old `topic|…` form are ignored.
 * Every board leaves out guest accounts (AGENTS.md invariant 9; guest policy C keeps guests off official boards even
 * though they now play Classic and keep personal bests).
 * A rank is 1 + the number of rows that sort before the caller's row. Callers that are not on a board get null.
 * The caller's row is read first and the count runs with its values as parameters: PostgreSQL then plans the count for
 * that position (timestamps are sent as ::text::timestamptz: a bare ::timestamptz parameter goes through a JS Date and loses microseconds; an index range scan from the top for high ranks) instead of a generic plan that scanned the whole
 * board and every profile (about 0.3 s per rank at a million players, docs/PERFORMANCE_BENCHMARK.md).
 *
 * Deep ranks (Owner decision 2026-12-11): ranks 1–1,000 are always counted live. Below that the rank comes from a
 * sampled snapshot of the board at most 5 minutes old (game.leaderboard_rank_samples, every 100th listed row): the
 * nearest sample at or above the caller's row gives its position at snapshot time, and the rows between that sample
 * and the caller are counted live. The answer carries the snapshot time (rankAsOf) and rankRealtime = false. The
 * caller's own score, rating, stars and rewards are always read live; only the place number can lag. A snapshot is
 * rebuilt by the scheduler only for boards that someone asked a deep rank of in the last 10 minutes, and only when it
 * is older than 4 minutes. Without a usable snapshot (missing, too old, or migration 0028 not applied) the rank is
 * counted live in the exact endpoint mode. The ranked UI requests bounded precision instead: without a recent
 * snapshot or when the gap is too large to count cheaply, it receives only the live lower bound.
 */
import type { TierRules } from '@ka/game-engine';
import type { AnySql, Sql } from '@ka/db';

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
  return sql<(Named & { user_id: string; rating: number; games: number })[]>`
    SELECT p.user_id, p.nickname, p.public_alias, coalesce((p.settings->>'leaderboardAlias')::boolean, false) AS alias, r.rating, r.games
    FROM game.ratings r JOIN game.profiles p ON p.user_id = r.user_id
    WHERE r.season_id = ${seasonId} AND r.answer_mode = ${answerMode} AND r.games > 0 AND p.deleted_at IS NULL AND NOT p.is_guest
      AND (p.banned_until IS NULL OR p.banned_until < now())
    ORDER BY r.rating DESC, r.user_id LIMIT ${limit} OFFSET ${offset}`;
}

/**
 * How many players stand on each rating of the board, highest first. With it a phone finds its own player's place
 * itself: the same small answer serves everybody, instead of one count per player and visit.
 */
export async function rankedLadder(sql: AnySql, seasonId: string, answerMode: Mode): Promise<[number, number][]> {
  const rows = await sql<{ rating: number; n: number }[]>`
    SELECT r.rating, count(*)::int AS n
    FROM game.ratings r JOIN game.profiles p ON p.user_id = r.user_id
    WHERE r.season_id = ${seasonId} AND r.answer_mode = ${answerMode} AND r.games > 0 AND p.deleted_at IS NULL AND NOT p.is_guest
      AND (p.banned_until IS NULL OR p.banned_until < now())
    GROUP BY r.rating ORDER BY r.rating DESC`;
  return rows.map((r) => [r.rating, r.n]);
}

/** A board that is slow to read is kept longer, so that reading it never takes more than 1/400 of the time. */
export const boardTtlMs = (cacheTtlS: number) => (tookMs: number) =>
  Math.min(Math.max(cacheTtlS * 1000, tookMs * 400), 5 * 60_000);

export async function rankedRank(
  sql: AnySql,
  seasonId: string,
  answerMode: Mode,
  userId: string,
  opts: { now?: number; bounded?: boolean } = {},
) {
  const now = opts.now ?? Date.now();
  const board = rankedBoard(sql, seasonId, answerMode);
  const [me] = await sql<{ user_id: string; rating: number; games: number; population: number | null }[]>`
    SELECT r.user_id, r.rating, r.games,
           (SELECT eligible_count FROM game.leaderboard_rank_snapshots
            WHERE board_key = ${board.key} AND as_of >= ${new Date(now - RANK_SNAPSHOT_MAX_AGE_MS)}
              AND as_of <= ${new Date(now)}) AS population
    FROM game.ratings r JOIN game.profiles p ON p.user_id = r.user_id
    WHERE r.season_id = ${seasonId} AND r.answer_mode = ${answerMode} AND r.user_id = ${userId} AND r.games > 0
      AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())`;
  if (!me) return null;
  const place = await rankOn(
    sql,
    board,
    {
      s1: me.rating,
      t: EPOCH,
      userId: me.user_id,
    },
    now,
    opts.bounded,
  );
  return {
    rating: me.rating,
    games: me.games,
    ...place,
    ...(!place.rankFloor && me.population && me.population >= place.rank
      ? { topPct: Math.ceil((place.rank * 100) / me.population) }
      : {}),
  };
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
  opts: { now?: number } = {},
) {
  const [me] = await sql<{ user_id: string; score: string | number; levels: number; achieved_at: string }[]>`
    SELECT b.user_id, b.score, b.levels, b.achieved_at::text AS achieved_at FROM game.personal_bests b JOIN game.profiles p ON p.user_id = b.user_id
    WHERE b.mode = 'CLASSIC' AND b.answer_mode = ${b.answerMode} AND b.ruleset = ${b.ruleset} AND b.kind = ${b.kind}
      AND b.user_id = ${userId} AND p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now())`;
  if (!me) return null;
  const score = Number(me.score);
  const place = await rankOn(
    sql,
    classicBoard(sql, b),
    { s1: score, t: me.achieved_at, userId: me.user_id },
    opts.now ?? Date.now(),
  );
  return { score, levels: me.levels, ...place };
}

// ---- deep ranks from snapshots -------------------------------------------------------------------------------------

/** Ranks up to this are always counted live. */
export const LIVE_RANK_LIMIT = 1000;
/** A snapshot older than this is never used for a rank. */
export const RANK_SNAPSHOT_MAX_AGE_MS = 5 * 60_000;
/** The scheduler rebuilds a requested board once its snapshot is this old, so a used snapshot stays under 5 minutes. */
export const RANK_SNAPSHOT_REBUILD_AFTER_MS = 4 * 60_000;
/** Boards nobody asked a deep rank of for this long are not rebuilt. */
export const RANK_SNAPSHOT_ACTIVE_MS = 10 * 60_000;
export const RANK_SAMPLE_EVERY = 100;
const REQUEST_THROTTLE_MS = 30_000;
const EPOCH = '1970-01-01 00:00:00+00';

type Fragment = ReturnType<AnySql>;
/** A board as SQL pieces on alias b: its rows, its filter, its main value (higher first) and tie-break time (earlier first). */
export interface Board {
  key: string;
  from: Fragment;
  filter: Fragment;
  s1: Fragment;
  t: Fragment;
}

export function rankedBoard(sql: AnySql, seasonId: string, answerMode: Mode): Board {
  return {
    key: `ranked|${seasonId}|${answerMode}`,
    from: sql`game.ratings b`,
    filter: sql`b.season_id = ${seasonId} AND b.answer_mode = ${answerMode} AND b.games > 0`,
    s1: sql`b.rating::bigint`,
    // ranked ties go by user_id alone: a fixed time keeps the generic (s1, t, user_id) order the same
    t: sql`${EPOCH}::timestamptz`,
  };
}

export function classicBoard(sql: AnySql, b: { answerMode: Mode; ruleset: string; kind: 'ANY' | 'PURE' }): Board {
  return {
    key: `classic|${b.answerMode}|${b.ruleset}|${b.kind}`,
    from: sql`game.personal_bests b`,
    filter: sql`b.mode = 'CLASSIC' AND b.answer_mode = ${b.answerMode} AND b.ruleset = ${b.ruleset} AND b.kind = ${b.kind}`,
    s1: sql`b.score`,
    t: sql`b.achieved_at`,
  };
}

/** Rebuild a Board from its key (scheduler). null for a key this version does not know. */
export function boardFromKey(sql: AnySql, key: string): Board | null {
  const p = key.split('|');
  // a `topic|…` key (removed board) and any other unknown key come back null and are skipped
  const mode = p[0] === 'ranked' ? p[2] : p[0] === 'classic' ? p[1] : undefined;
  if (mode !== 'MULTIPLE_CHOICE' && mode !== 'TEXT_ENTRY') return null;
  if (p[0] === 'ranked' && p.length === 3) return rankedBoard(sql, p[1]!, mode);
  if (p[0] === 'classic' && p.length === 4 && (p[3] === 'ANY' || p[3] === 'PURE'))
    return classicBoard(sql, { answerMode: mode, ruleset: p[2]!, kind: p[3] });
  return null;
}

interface Pos {
  s1: number;
  t: string;
  userId: string;
}
export interface Place {
  rank: number;
  rankFloor?: boolean;
  /** when the rank was true: now for live counts, the snapshot time otherwise (ISO 8601) */
  rankAsOf: string;
  rankRealtime: boolean;
}

/** Rows sorting strictly before position `p` (s1 DESC, t ASC, user_id ASC). */
const before = (sql: AnySql, b: Board, p: Pos) =>
  sql`${b.s1} >= ${p.s1} AND (${b.s1} > ${p.s1} OR (${b.s1} = ${p.s1} AND (${b.t}, b.user_id) < (${p.t}::text::timestamptz, ${p.userId}::uuid)))`;
/** Rows sorting strictly after position `p`. */
const after = (sql: AnySql, b: Board, p: Pos) =>
  sql`${b.s1} <= ${p.s1} AND (${b.s1} < ${p.s1} OR (${b.s1} = ${p.s1} AND (${b.t}, b.user_id) > (${p.t}::text::timestamptz, ${p.userId}::uuid)))`;

async function countBefore(sql: AnySql, b: Board, me: Pos, cap?: number) {
  const [row] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM (
      SELECT 1 FROM ${b.from} WHERE ${b.filter} AND ${before(sql, b, me)} AND ${listed(sql, 'b')}
      ${cap === undefined ? sql`` : sql`LIMIT ${cap}`}) x`;
  return row!.n;
}

export async function rankOn(sql: AnySql, b: Board, me: Pos, now: number, bounded = false): Promise<Place> {
  const live = (rank: number): Place => ({ rank, rankAsOf: new Date(now).toISOString(), rankRealtime: true });
  const top = await countBefore(sql, b, me, LIVE_RANK_LIMIT);
  if (top < LIVE_RANK_LIMIT) return live(top + 1);

  // the nearest sample at or above the caller, from a snapshot no older than 5 minutes, in one statement
  const minAsOf = new Date(now - RANK_SNAPSHOT_MAX_AGE_MS);
  const [sample] = await sql<
    { position: number; s1: string | number; t: string; user_id: string; as_of_ms: number; is_me: boolean }[]
  >`
    WITH snap AS (
      SELECT board_key, as_of FROM game.leaderboard_rank_snapshots
      WHERE board_key = ${b.key} AND as_of IS NOT NULL AND as_of >= ${minAsOf} AND as_of <= ${new Date(now + 60_000)})
    (SELECT s.position, s.s1, s.t::text AS t, s.user_id::text AS user_id,
            (extract(epoch FROM snap.as_of) * 1000)::float8 AS as_of_ms,
            (s.t, s.user_id) = (${me.t}::text::timestamptz, ${me.userId}::uuid) AS is_me
     FROM snap JOIN game.leaderboard_rank_samples s ON s.board_key = snap.board_key
     WHERE s.s1 = ${me.s1} AND (s.t, s.user_id) <= (${me.t}::text::timestamptz, ${me.userId}::uuid)
     ORDER BY s.t DESC, s.user_id DESC LIMIT 1)
    UNION ALL
    (SELECT s.position, s.s1, s.t::text, s.user_id::text, (extract(epoch FROM snap.as_of) * 1000)::float8, false
     FROM snap JOIN game.leaderboard_rank_samples s ON s.board_key = snap.board_key
     WHERE s.s1 > ${me.s1}
     ORDER BY s.s1, s.t DESC, s.user_id DESC LIMIT 1)
    LIMIT 1`;
  // tell the scheduler this board is in use (at most one write per board per 30 seconds)
  await sql`
    INSERT INTO game.leaderboard_rank_snapshots (board_key, requested_at) VALUES (${b.key}, ${new Date(now)})
    ON CONFLICT (board_key) DO UPDATE SET requested_at = EXCLUDED.requested_at
    WHERE game.leaderboard_rank_snapshots.requested_at < ${new Date(now - REQUEST_THROTTLE_MS)}`;
  const floor = (): Place => ({ ...live(LIVE_RANK_LIMIT + 1), rankFloor: true });
  if (!sample) return bounded ? floor() : live(1 + (await countBefore(sql, b, me)));

  const s: Pos = { s1: Number(sample.s1), t: sample.t, userId: sample.user_id };
  let rank = sample.position;
  if (!sample.is_me) {
    const [row] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM (
        SELECT 1 FROM ${b.from}
        WHERE ${b.filter} AND ${after(sql, b, s)} AND ${before(sql, b, me)} AND ${listed(sql, 'b')}
        ${bounded ? sql`LIMIT ${RANK_SAMPLE_EVERY + 1}` : sql``}
      ) x`;
    // An extra row proves the interval is censored; its partial count cannot support a percentile.
    if (bounded && row!.n > RANK_SAMPLE_EVERY) return floor();
    rank = sample.position + 1 + row!.n;
  }
  // the live count above found at least 1,000 rows ahead, so the place is at least 1,001
  return {
    rank: Math.max(rank, LIVE_RANK_LIMIT + 1),
    rankAsOf: new Date(Math.floor(Number(sample.as_of_ms))).toISOString(),
    rankRealtime: false,
  };
}

/**
 * Scheduler step: rebuild the snapshots of boards asked about in the last 10 minutes whose snapshot is missing or
 * older than 4 minutes, oldest first, within the time budget. Each board is one transaction (samples replaced and the
 * snapshot time moved together), so a reader sees either the old or the new snapshot.
 */
export async function rebuildRankSnapshots(
  sql: Sql,
  now: number,
  opts: { maxBoards?: number; budgetMs?: number; clock?: () => number; sampleEvery?: number } = {},
) {
  const clock = opts.clock ?? Date.now;
  const every = opts.sampleEvery ?? RANK_SAMPLE_EVERY;
  const t0 = clock();
  const due = await sql<{ board_key: string }[]>`
    SELECT board_key FROM game.leaderboard_rank_snapshots
    WHERE requested_at >= ${new Date(now - RANK_SNAPSHOT_ACTIVE_MS)}
      AND (as_of IS NULL OR as_of < ${new Date(now - RANK_SNAPSHOT_REBUILD_AFTER_MS)})
    ORDER BY as_of NULLS FIRST LIMIT ${opts.maxBoards ?? 10}`;
  const built: { board: string; rows: number; ms: number }[] = [];
  for (const { board_key } of due) {
    if (clock() - t0 > (opts.budgetMs ?? 10_000)) break;
    const b = boardFromKey(sql, board_key);
    if (!b) continue;
    const started = clock();
    const rows = await sql.begin(async (tx) => {
      await tx`DELETE FROM game.leaderboard_rank_samples WHERE board_key = ${board_key}`;
      const [r] = await tx<{ n: number }[]>`
        WITH ordered AS (
          SELECT ${b.s1} AS s1, ${b.t} AS t, b.user_id,
                 row_number() OVER (ORDER BY ${b.s1} DESC, ${b.t}, b.user_id) AS rn
          FROM ${b.from} WHERE ${b.filter} AND ${listed(tx, 'b')}),
        ins AS (
          INSERT INTO game.leaderboard_rank_samples (board_key, position, s1, t, user_id)
          SELECT ${board_key}, rn, s1, t, user_id FROM ordered WHERE rn % ${every} = 1
          RETURNING 1)
        SELECT (SELECT count(*) FROM ordered)::int AS n`;
      await tx`
        UPDATE game.leaderboard_rank_snapshots SET as_of = ${new Date(now)}, eligible_count = ${r!.n},
          sample_every = ${every}, build_ms = ${Math.round(clock() - started)}
        WHERE board_key = ${board_key}`;
      return r!.n;
    });
    built.push({ board: board_key.split('|')[0]!, rows, ms: Math.round(clock() - started) });
  }
  return { due: due.length, built: built.length, boards: built };
}

/** The public ladder still lists all players. Legend places count eligible grandmasters only. */
export async function legendIds(
  sql: AnySql,
  tiers: TierRules,
  season: string,
  mode: string,
  rows: readonly { rating: number; games: number }[],
) {
  const floor = tiers.thresholds[5];
  if (!rows.some((r) => r.rating >= floor && r.games >= tiers.legendMinGames)) return new Set<string>();
  const qualified = await sql<{ user_id: string }[]>`SELECT r.user_id FROM game.ratings r
 WHERE r.season_id=${season} AND r.answer_mode=${mode} AND r.rating>=${floor}
 AND r.games>=${tiers.legendMinGames} AND r.games>0 AND ${listed(sql, 'r')}
 ORDER BY r.rating DESC,r.user_id LIMIT ${tiers.legendTopN}`;
  return new Set(qualified.map((r) => r.user_id));
}

export async function legendModes(
  sql: AnySql,
  tiers: TierRules,
  season: string | undefined,
  userId: string,
  rows: readonly { answer_mode: string; rating: number; games: number }[],
) {
  const modes = new Set<string>();
  if (season)
    for (const row of rows) {
      if ((await legendIds(sql, tiers, season, row.answer_mode, [row])).has(userId)) modes.add(row.answer_mode);
    }
  return modes;
}
