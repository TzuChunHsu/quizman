/** The matches of the last 30 days, kept on the player's phone (match-log.ts). Pure; match-log.test.ts. */
import type { MatchRow, SurvivalHistoryRow } from './history.logic';

export type LoggedMatch = MatchRow | SurvivalHistoryRow;

export const MATCH_LOG_DAYS = 30;
const MAX_ROWS = 400;
const DAY = 86_400_000;

/** Newest first, one row per match, nothing older than 30 days. A row from the server replaces the one on the phone. */
export function mergeMatchLog(kept: readonly LoggedMatch[], fresh: readonly LoggedMatch[], now: number): LoggedMatch[] {
  const rows = new Map<string, LoggedMatch>();
  for (const m of [...kept, ...fresh]) if (now - Date.parse(m.ended_at) < MATCH_LOG_DAYS * DAY) rows.set(m.match_id, m);
  return [...rows.values()].sort((a, b) => Date.parse(b.ended_at) - Date.parse(a.ended_at)).slice(0, MAX_ROWS);
}

/** What the phone holds; anything unreadable counts as empty. */
export function readMatchLog(raw: string | null): LoggedMatch[] {
  try {
    const rows: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(rows)) return [];
    return (rows as LoggedMatch[]).filter(
      (m) => typeof m?.match_id === 'string' && Number.isFinite(Date.parse(m.ended_at)),
    );
  } catch {
    return [];
  }
}

export const isSurvivalMatch = (m: LoggedMatch): m is SurvivalHistoryRow => m.kind === 'CATEGORY_SURVIVAL';

/** 「近 30 天 12 場，7 勝」. A friend room reports a place instead of an outcome, and first place there is a win. */
export function matchLogSummary(rows: readonly LoggedMatch[]): string {
  const wins = rows.filter((m) => m.outcome === 'WIN' || (!m.outcome && m.rank === 1 && !m.abandoned)).length;
  return `近 ${MATCH_LOG_DAYS} 天 ${rows.length} 場，${wins} 勝`;
}
