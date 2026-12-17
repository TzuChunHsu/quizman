/**
 * Player history and ranked summary (handoff D, NEW-PROF-02).
 *
 * - History is keyset-paginated (newest first) with an opaque cursor; filters by mode, answer mode and season.
 * - Ranked summary is per season × answer mode: current rating, peak rating, W/L/D, win rate, current and best
 *   win streak. Win rate is null when the player has no decided games ("no record"), never 0.
 * - Only the caller's own rows are read; other players' ids are never returned.
 * - Retention (P0-04, DBL-15, docs/DATA_RETENTION_POLICY.md): a player keeps their newest `keep` solo runs and newest
 *   `keep` matches (ranked and friend rooms counted together), each inside its own age window (LEGACY 30 days; V3
 *   solo and ranked 14 days, friend rooms 7 days). History shows exactly that window, so a row that is past it but not
 *   yet deleted by the scheduler never appears and then disappears.
 * - After migration 0031 the ranked summary is read from game.ratings (peak, streaks) and a match row carries its own
 *   rating change; game.rating_history is no longer read or written.
 */
import type { AnySql } from '@ka/db';
import { fail } from '../lib/http';
import { activeRetention, matchSince, type RetentionPolicy } from '../jobs/lifecycle';
import { minimizationV2Available } from './schema-caps';
import { survivalHistoryPage } from './survival-history';

export interface HistoryQuery {
  type?: 'SOLO' | 'MATCH';
  mode?: 'CLASSIC' | 'TOPIC' | 'RANKED' | 'ROOM' | 'CATEGORY_SURVIVAL';
  answerMode?: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  seasonId?: string;
  limit: number;
  runsBefore?: string;
  matchesBefore?: string;
  /** server time (ms) for the retention window; history() uses Date.now() when it is not given */
  now?: number;
  /** windows in force; history() reads activeRetention() when it is not given */
  policy?: RetentionPolicy;
}

const encode = (at: Date, id: string) =>
  btoa(`${at.toISOString()}|${id}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function decode(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  let text = '';
  try {
    text = atob(cursor.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    fail('VALIDATION_FAILED', 'bad cursor');
  }
  const [iso, id] = text.split('|');
  const at = new Date(iso ?? '');
  if (!id || !/^[0-9a-f-]{36}$/i.test(id) || Number.isNaN(at.getTime())) fail('VALIDATION_FAILED', 'bad cursor');
  return { at, id };
}

export async function history(sql: AnySql, userId: string, q: HistoryQuery) {
  if (q.mode === 'CATEGORY_SURVIVAL') {
    const before = decode(q.matchesBefore);
    const rows = await survivalHistoryPage(sql, userId, q.now ?? Date.now(), q.limit + 1, before);
    const matches = rows.slice(0, q.limit).map((r) => ({
      kind: 'CATEGORY_SURVIVAL',
      match_id: r.match_id,
      ended_at: r.ended_at,
      rank: r.rank,
      correct: r.accepted,
      players: r.players,
      abandoned: r.abandoned,
      outcome: r.won ? 'WIN' : null,
      rating_delta: null,
    }));
    const last = matches.at(-1);
    return {
      runs: [],
      matches,
      nextRunsCursor: null,
      nextMatchesCursor: rows.length > q.limit && last ? encode(last.ended_at, last.match_id) : null,
    };
  }
  const soloMode = q.mode === 'CLASSIC' || q.mode === 'TOPIC' ? q.mode : undefined;
  const matchKind = q.mode === 'RANKED' || q.mode === 'ROOM' ? q.mode : undefined;
  const wantRuns = q.type !== 'MATCH' && !matchKind && !q.seasonId;
  const wantMatches = q.type !== 'SOLO' && !soloMode;
  const take = q.limit + 1;
  const v31 = await minimizationV2Available(sql);
  const now = q.now ?? Date.now();
  const policy = q.policy ?? (await activeRetention(sql, now));
  const since = new Date(now - policy.soloMaxDays * 86_400_000);

  let runs: Record<string, unknown>[] = [];
  let nextRunsCursor: string | null = null;
  if (wantRuns) {
    const c = decode(q.runsBefore);
    const rows = await sql<
      {
        run_id: string;
        mode: string;
        answer_mode: string;
        topic_id: string | null;
        difficulty: string | null;
        state: string;
        end_reason: string | null;
        started_at: Date;
        ended_at: Date | null;
        score: string | number | null;
      }[]
    >`
      SELECT run_id, mode, answer_mode, topic_id, difficulty, state, finish_reason AS end_reason, started_at,
             finished_at AS ended_at, score
      FROM game.solo_runs
      WHERE user_id = ${userId}
        ${soloMode ? sql`AND mode = ${soloMode}` : sql``}
        ${q.answerMode ? sql`AND answer_mode = ${q.answerMode}` : sql``}
        ${c ? sql`AND (started_at, run_id) < (${c.at}, ${c.id})` : sql``}
        ${
          v31
            ? sql`AND started_at >= ${since} AND run_id IN (
                SELECT k.run_id FROM game.solo_runs k WHERE k.user_id = ${userId}
                ORDER BY k.started_at DESC, k.run_id DESC LIMIT ${policy.keep})`
            : sql``
        }
      ORDER BY started_at DESC, run_id DESC LIMIT ${take}`;
    const page = rows.slice(0, q.limit);
    runs = page.map((r) => ({ ...r, score: r.score === null ? null : Number(r.score) }));
    const last = page[page.length - 1];
    if (rows.length > q.limit && last) nextRunsCursor = encode(last.started_at, last.run_id);
  }

  let matches: Record<string, unknown>[] = [];
  let nextMatchesCursor: string | null = null;
  if (wantMatches) {
    const c = decode(q.matchesBefore);
    const rows = await sql<
      {
        match_id: string;
        kind: string;
        answer_mode: string;
        season_id: string | null;
        status: string;
        ended_at: Date;
        total: number;
        correct: number;
        rank: number;
        outcome: string | null;
        abandoned: boolean;
        coins_awarded: string | number;
        rating_delta: number | null;
        rating_after: number | null;
        players: number;
      }[]
    >`
      SELECT m.match_id, m.kind, m.answer_mode, m.season_id, m.status, m.ended_at, mp.total, mp.correct, mp.rank,
             mp.outcome, mp.abandoned, mp.coins_awarded,
             ${v31 ? sql`mp.rating_delta, mp.rating_after,` : sql`rh.delta AS rating_delta, rh.after AS rating_after,`}
             (SELECT count(*)::int FROM game.match_players o WHERE o.match_id = m.match_id) AS players
      FROM game.match_players mp JOIN game.matches m ON m.match_id = mp.match_id
      ${v31 ? sql`` : sql`LEFT JOIN game.rating_history rh ON rh.match_id = mp.match_id AND rh.user_id = mp.user_id`}
      WHERE mp.user_id = ${userId}
        ${matchKind ? sql`AND m.kind = ${matchKind}` : sql``}
        ${q.answerMode ? sql`AND m.answer_mode = ${q.answerMode}` : sql``}
        ${q.seasonId ? sql`AND m.season_id = ${q.seasonId}` : sql``}
        ${c ? sql`AND (m.ended_at, m.match_id) < (${c.at}, ${c.id})` : sql``}
        ${
          v31
            ? sql`AND m.ended_at >= ${matchSince(sql, policy, now)} AND m.match_id IN (
                SELECT k.match_id FROM game.match_players kp JOIN game.matches k ON k.match_id = kp.match_id
                WHERE kp.user_id = ${userId} ORDER BY k.ended_at DESC, k.match_id DESC LIMIT ${policy.keep})`
            : sql``
        }
      ORDER BY m.ended_at DESC, m.match_id DESC LIMIT ${take}`;
    const page = rows.slice(0, q.limit);
    matches = page.map((r) => ({ ...r, coins_awarded: Number(r.coins_awarded) }));
    const last = page[page.length - 1];
    if (rows.length > q.limit && last) nextMatchesCursor = encode(last.ended_at, last.match_id);
  }
  return { runs, matches, nextRunsCursor, nextMatchesCursor };
}

/** Longest run of consecutive WINs, and the run ending at the newest game. Draws and losses break a streak. */
export function streaks(outcomesNewestFirst: string[]): { current: number; best: number } {
  let current = 0;
  while (current < outcomesNewestFirst.length && outcomesNewestFirst[current] === 'WIN') current++;
  let best = 0;
  let run = 0;
  for (const o of outcomesNewestFirst) {
    run = o === 'WIN' ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return { current, best };
}

export async function rankedSummary(sql: AnySql, userId: string) {
  if (await minimizationV2Available(sql)) {
    const rows = await sql<
      {
        season_id: string;
        season_name: string;
        season_status: string;
        answer_mode: string;
        rating: number;
        wins: number;
        losses: number;
        draws: number;
        games: number;
        peak_rating: number | null;
        current_win_streak: number;
        best_win_streak: number;
      }[]
    >`
      SELECT r.season_id, s.name AS season_name, s.status AS season_status, r.answer_mode, r.rating, r.wins, r.losses,
             r.draws, r.games, r.peak_rating, r.current_win_streak, r.best_win_streak
      FROM game.ratings r JOIN game.seasons s ON s.season_id = r.season_id
      WHERE r.user_id = ${userId}
      ORDER BY s.starts_at DESC, r.answer_mode`;
    return {
      seasons: rows.map((r) => {
        const decided = r.wins + r.losses + r.draws;
        return {
          seasonId: r.season_id,
          seasonName: r.season_name,
          current: r.season_status === 'ACTIVE',
          answerMode: r.answer_mode,
          rating: r.rating,
          peakRating: Math.max(r.rating, r.peak_rating ?? r.rating),
          games: r.games,
          wins: r.wins,
          losses: r.losses,
          draws: r.draws,
          winRatePct: decided > 0 ? Math.round((r.wins / decided) * 1000) / 10 : null,
          currentWinStreak: r.current_win_streak,
          bestWinStreak: r.best_win_streak,
        };
      }),
    };
  }
  const ratings = await sql<
    {
      season_id: string;
      season_name: string;
      season_status: string;
      starts_at: Date;
      answer_mode: string;
      rating: number;
      wins: number;
      losses: number;
      draws: number;
      games: number;
      peak: number | null;
    }[]
  >`
    SELECT r.season_id, s.name AS season_name, s.status AS season_status, s.starts_at, r.answer_mode, r.rating,
           r.wins, r.losses, r.draws, r.games,
           (SELECT max(greatest(h.before, h.after)) FROM game.rating_history h
             WHERE h.user_id = r.user_id AND h.season_id = r.season_id AND h.answer_mode = r.answer_mode) AS peak
    FROM game.ratings r JOIN game.seasons s ON s.season_id = r.season_id
    WHERE r.user_id = ${userId}
    ORDER BY s.starts_at DESC, r.answer_mode`;
  const outcomes = await sql<{ season_id: string; answer_mode: string; outcomes: string[] }[]>`
    SELECT h.season_id, h.answer_mode, array_agg(h.outcome ORDER BY m.ended_at DESC, m.match_id DESC) AS outcomes
    FROM game.rating_history h JOIN game.matches m ON m.match_id = h.match_id
    WHERE h.user_id = ${userId}
    GROUP BY h.season_id, h.answer_mode`;
  const byKey = new Map(outcomes.map((o) => [`${o.season_id}:${o.answer_mode}`, o.outcomes]));
  return {
    seasons: ratings.map((r) => {
      const decided = r.wins + r.losses + r.draws;
      const s = streaks(byKey.get(`${r.season_id}:${r.answer_mode}`) ?? []);
      return {
        seasonId: r.season_id,
        seasonName: r.season_name,
        current: r.season_status === 'ACTIVE',
        answerMode: r.answer_mode,
        rating: r.rating,
        peakRating: Math.max(r.rating, r.peak ?? r.rating),
        games: r.games,
        wins: r.wins,
        losses: r.losses,
        draws: r.draws,
        winRatePct: decided > 0 ? Math.round((r.wins / decided) * 1000) / 10 : null,
        currentWinStreak: s.current,
        bestWinStreak: s.best,
      };
    }),
  };
}
