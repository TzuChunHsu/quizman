import { describe, expect, it } from 'vitest';
import {
  matchResult,
  matchTitle,
  orderSeasons,
  rankedLine,
  runResult,
  runTitle,
  whenText,
  type MatchRow,
  type RankedSeasonView,
  type RunRow,
} from './history.logic';

const labels = { MULTIPLE_CHOICE: '選擇題', TEXT_ENTRY: '打字題' };
const run = (o: Partial<RunRow>): RunRow => ({
  run_id: 'r',
  mode: 'CLASSIC',
  answer_mode: 'MULTIPLE_CHOICE',
  topic_id: null,
  difficulty: null,
  state: 'FINISHED',
  end_reason: null,
  started_at: '2026-12-11T12:05:00.000Z',
  ended_at: '2026-12-11T12:15:00.000Z',
  score: 12345,
  ...o,
});
const match = (o: Partial<MatchRow>): MatchRow => ({
  match_id: 'm',
  kind: 'RANKED',
  answer_mode: 'TEXT_ENTRY',
  season_id: 's',
  status: 'SETTLED',
  ended_at: '2026-12-11T12:05:00.000Z',
  total: 1200,
  question_count: 10,
  correct: 7,
  rank: 1,
  outcome: 'WIN',
  abandoned: false,
  coins_awarded: 0,
  rating_delta: 16,
  rating_after: 1016,
  players: 2,
  ...o,
});

describe('history formatting', () => {
  it('shows Taipei time and unfinished runs', () => {
    expect(whenText('2026-12-11T12:05:00.000Z')).toBe('12/11 20:05');
    expect(whenText('2026-12-31T16:30:00.000Z')).toBe('1/1 00:30');
    expect(whenText(null)).toBe('進行中');
  });

  it('titles and results for solo runs', () => {
    expect(runTitle(run({}), labels)).toBe('經典闖關・選擇題');
    expect(runTitle(run({ mode: 'TOPIC', difficulty: 'HARD', answer_mode: 'TEXT_ENTRY' }), labels, '台灣地理')).toBe(
      '主題「台灣地理」・困難・打字題',
    );
    expect(runResult(run({}))).toBe('12,345 分');
    expect(runResult(run({ state: 'QUESTION_OPEN', ended_at: null }))).toBe('未完成');
    expect(runResult(run({ state: 'CANCELLED' }))).toBe('已取消');
  });

  it('titles and results for matches', () => {
    expect(matchTitle(match({}), labels)).toBe('排位賽・打字題');
    expect(matchResult(match({}))).toBe('勝・答對 7/10・積分 +16');
    expect(matchResult(match({ total: 1200, question_count: 10 }))).toBe('勝・答對 7/10・積分 +16');
    expect(matchTitle(match({ duel: true }), labels)).toBe('排位賽・極限攻防');
    expect(matchResult(match({ duel: true, total: 2 }))).toBe('勝・贏 2 局・積分 +16');
    expect(matchResult(match({ outcome: 'LOSS', rating_delta: -16 }))).toBe('敗・答對 7/10・積分 -16');
    expect(matchResult(match({ kind: 'ROOM', outcome: null, rank: 3, rating_delta: null }))).toBe('第 3 名・答對 7/10');
    expect(matchResult(match({ abandoned: true, rating_delta: -20 }))).toBe('中途離開・答對 7/10・積分 -20');
  });

  it('ranked season lines and order', () => {
    const s = (o: Partial<RankedSeasonView>): RankedSeasonView => ({
      seasonId: 'a',
      seasonName: '2026 S1',
      current: false,
      answerMode: 'MULTIPLE_CHOICE',
      rating: 1000,
      peakRating: 1000,
      games: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      winRatePct: null,
      currentWinStreak: 0,
      bestWinStreak: 0,
      ...o,
    });
    expect(rankedLine(s({}))).toBe('0 勝 0 敗 0 和・尚無勝負・最高連勝 0');
    expect(rankedLine(s({ wins: 3, losses: 1, winRatePct: 75, bestWinStreak: 2 }))).toBe(
      '3 勝 1 敗 0 和・勝率 75%・最高連勝 2',
    );
    const ordered = orderSeasons([
      s({ seasonId: 'old', seasonName: '2026 S1' }),
      s({ seasonId: 'cur-text', seasonName: '2026 S2', current: true, answerMode: 'TEXT_ENTRY' }),
      s({ seasonId: 'cur-mc', seasonName: '2026 S2', current: true }),
    ]);
    expect(ordered.map((x) => x.seasonId)).toEqual(['cur-mc', 'cur-text', 'old']);
  });
});

it('shows survival results without quiz denominators or ranked changes', () => {
  const row = {
    kind: 'CATEGORY_SURVIVAL',
    match_id: 'recent-survival',
    ended_at: '2026-12-15T00:00:00Z',
    rank: 1,
    correct: 5,
    players: 4,
    abandoned: false,
    outcome: 'WIN',
  } as const;
  expect(matchTitle(row, labels)).toBe('逛三園・4 人');
  expect(matchResult(row)).toBe('獲勝・答對 5 題');
  expect(matchResult({ ...row, abandoned: true })).toBe('中途離開・答對 5 題');
});

it('labels AI history without counting it as a one-person room', () => {
  // every ranked match is one against one and is named the same way
  expect(matchTitle(match({ rival: true, players: 1 }), labels)).toBe(matchTitle(match({}), labels));
});
