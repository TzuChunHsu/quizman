import { expect, it } from 'vitest';
import type { MatchRow } from './history.logic';
import { matchLogSummary, mergeMatchLog, readMatchLog } from './match-log.logic';

const now = Date.parse('2026-12-30T12:00:00Z');
const row = (id: string, daysAgo: number, over: Partial<MatchRow> = {}) =>
  ({
    match_id: id,
    kind: 'RANKED',
    ended_at: new Date(now - daysAgo * 86_400_000).toISOString(),
    outcome: 'WIN',
    ...over,
  }) as MatchRow;

it('keeps 30 days, newest first, one row per match', () => {
  const kept = [row('a', 5), row('old', 31), row('b', 20)];
  const merged = mergeMatchLog(kept, [row('c', 1), row('a', 5, { rating_delta: 12 })], now);
  expect(merged.map((m) => m.match_id)).toEqual(['c', 'a', 'b']);
  expect((merged[1] as MatchRow).rating_delta).toBe(12);
});

it('keeps rows the server has already deleted', () => {
  expect(mergeMatchLog([row('a', 25)], [], now).map((m) => m.match_id)).toEqual(['a']);
});

it('reads a damaged store as empty', () => {
  expect(readMatchLog('{broken')).toEqual([]);
  expect(readMatchLog(null)).toEqual([]);
  expect(readMatchLog('[{"match_id":1}]')).toEqual([]);
});

it('counts a first place in a friend room as a win', () => {
  const rows = [
    row('a', 1),
    row('b', 2, { outcome: 'LOSS', rank: 2 }),
    row('c', 3, { kind: 'ROOM', outcome: null, rank: 1 }),
    row('d', 4, { kind: 'ROOM', outcome: null, rank: 3 }),
  ];
  expect(matchLogSummary(rows)).toBe('近 30 天 4 場，2 勝');
});

it('retains busy months without a 400-row cutoff and expires the boundary', () => {
  const rows = Array.from({ length: 601 }, (_, i) => row(String(i), i % 30));
  expect(mergeMatchLog(rows, [row('expired', 30)], now)).toHaveLength(601);
});
