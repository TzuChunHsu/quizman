/**
 * Player history and ranked summary (handoff D, NEW-PROF-02).
 *
 * - History is keyset-paginated (newest first) with an opaque cursor; filters by mode, answer mode and season.
 * - Ranked summary is per season × answer mode: current rating, peak rating, W/L/D, win rate, current and best
 *   win streak. Win rate is null when the player has no decided games ("no record"), never 0.
 * - Only the caller's own rows are read; other players' ids are never returned.
 */
import type { AnySql } from '@ka/db';
import { fail } from '../lib/http';

export interface HistoryQuery {
  type?: 'SOLO' | 'MATCH';
  mode?: 'CLASSIC' | 'TOPIC' | 'RANKED' | 'ROOM';
  answerMode?: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  seasonId?: string;
  limit: number;
  runsBefore?: string;
  matchesBefore?: string;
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
  const soloMode = q.mode === 'CLASSIC' || q.mode === 'TOPIC' ? q.mode : undefined;
  const matchKind = q.mode === 'RANKED' || q.mode === 'ROOM' ? q.mode : undefined;
  const wantRuns = q.type !== 'MATCH' && !matchKind && !q.seasonId;
  const wantMatches = q.type !== 'SOLO' && !soloMode;
  const take = q.limit + 1;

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
             mp.outcome, mp.abandoned, mp.coins_awarded, rh.delta AS rating_delta, rh.after AS rating_after,
             (SELECT count(*)::int FROM game.match_players o WHERE o.match_id = m.match_id) AS players
      FROM game.match_players mp JOIN game.matches m ON m.match_id = mp.match_id
      LEFT JOIN game.rating_history rh ON rh.match_id = mp.match_id AND rh.user_id = mp.user_id
      WHERE mp.user_id = ${userId}
        ${matchKind ? sql`AND m.kind = ${matchKind}` : sql``}
        ${q.answerMode ? sql`AND m.answer_mode = ${q.answerMode}` : sql``}
        ${q.seasonId ? sql`AND m.season_id = ${q.seasonId}` : sql``}
        ${c ? sql`AND (m.ended_at, m.match_id) < (${c.at}, ${c.id})` : sql``}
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
