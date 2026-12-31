import { describe, expect, it } from 'vitest';
import {
  duelTurn,
  harderTier,
  matchProgressSegments,
  speedZones,
  starTargets,
  topSpeedBonus,
} from './gameplay-feedback.logic';
import type { MatchRulesView } from './campus.logic';

const ranked: MatchRulesView = {
  questionCount: 10,
  answerTimeMs: 15_000,
  baseScore: 1_000,
  speedEnabled: true,
  speedThresholdsMs: [3_000, 7_000],
  speedBonuses: [200, 100, 0],
  climax: [15, 20],
};

describe('gameplay feedback', () => {
  it('uses only pinned speed thresholds and server-awarded bonuses', () => {
    expect(speedZones(ranked, 15_000)).toEqual([
      { elapsedMs: 3000, bonus: 200 },
      { elapsedMs: 7000, bonus: 100 },
    ]);
    expect(speedZones({ ...ranked, speedEnabled: false }, 15_000)).toEqual([]);
    const answer = { userId: 'me', correct: true, total: 2400, points: 2400, streak: 1 };
    expect(topSpeedBonus(answer, ranked)).toBe(0);
    expect(topSpeedBonus({ ...answer, speedBonus: 200 }, ranked)).toBe(200);
    expect(topSpeedBonus({ ...answer, speedBonus: 100 }, ranked)).toBe(0);
  });

  it('uses reveal totals for a lead change and handles the previous streak after a reconnect', () => {
    const mine = { userId: 'me', correct: true, total: 2400, points: 1200, streak: 1 };
    const rival = { userId: 'rival', correct: false, total: 2300, points: 0, streak: 0 };
    expect(duelTurn([mine, rival], new Map([['rival', 3]]), 'me')).toEqual({ overtook: true, brokeStreak: true });
    expect(duelTurn([mine, { ...rival, previousStreak: 4 }], new Map(), 'me').brokeStreak).toBe(true);
    expect(duelTurn([{ ...mine, total: 2300 }, rival], new Map(), 'me').overtook).toBe(false);
    expect(duelTurn([mine, rival, { ...rival, userId: 'third' }], new Map(), 'me').overtook).toBe(false);
  });

  it('keeps each climax round separate in ten- and twenty-question games', () => {
    expect(matchProgressSegments(10, 8, [15, 20]).slice(-2)).toEqual([
      { current: true, reached: true, tenths: 15 },
      { current: false, reached: false, tenths: 20 },
    ]);
    expect(matchProgressSegments(20, 18, [15, 20]).slice(-2)).toEqual([
      { current: true, reached: true, tenths: 15 },
      { current: false, reached: false, tenths: 20 },
    ]);
  });

  it('identifies the current progress segment separately from completed rounds', () => {
    const segments = matchProgressSegments(20, 18, [15, 20]);
    expect(segments.map((segment, i) => (segment.current ? i : -1)).filter((i) => i >= 0)).toEqual([18]);
    expect(matchProgressSegments(20, 19, [15, 20])[19]?.current).toBe(true);
    // one segment per question, also in the longest room game, so each shows its own answer
    expect(matchProgressSegments(30, 0, [])).toHaveLength(30);
  });
});

describe('stars', () => {
  it('rounds the right answers a star needs up, and names the next tier', () => {
    expect(starTargets(10, [40, 65, 100])).toEqual([4, 7, 10]);
    expect(harderTier('EASY')).toBe('NORMAL');
    expect(harderTier('HARD')).toBeNull();
  });
});
