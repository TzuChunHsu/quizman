import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TOPIC_RULES as T,
  computeStars,
  minPoolPerTier,
  resolveTopicResult,
  starThresholds,
  topicFirstRewardBudget,
} from './topic';
import { DEFAULT_XP_RULES as X, cappedXp, levelForXp, milestonesCrossed, totalXpForLevel, xpToNext } from './xp';
import { randomInt, seededRng } from './rng';
import { divRoundHalfUp } from './math';

describe('topic stars & rewards (plan §02.2)', () => {
  it('ceil thresholds for N=10/20/30', () => {
    expect(starThresholds(10, [60, 80, 100])).toEqual([6, 8, 10]);
    expect(starThresholds(20, [60, 80, 100])).toEqual([12, 16, 20]);
    expect(starThresholds(30, [60, 80, 100])).toEqual([18, 24, 30]);
    expect(computeStars(10, 5, [60, 80, 100])).toBe(0);
    expect(computeStars(10, 9, [60, 80, 100])).toBe(2);
  });

  it('first 1★ and first 3★ can be earned in one run; never twice', () => {
    const fresh = { bestStars: 0 as const, bestCorrect: 0, firstClearAwarded: false, firstThreeStarAwarded: false };
    const r = resolveTopicResult(T, 'HARD', 10, fresh, { completion: 20, firstThreeStar: 10 });
    expect(r).toMatchObject({
      stars: 3,
      firstClearCoins: 25,
      firstThreeStarCoins: 75,
      firstThreeStarEvent: true,
      xp: 30,
    });
    const again = resolveTopicResult(T, 'HARD', 10, r.newProgress, { completion: 20, firstThreeStar: 10 });
    expect(again).toMatchObject({ firstClearCoins: 0, firstThreeStarCoins: 0, firstThreeStarEvent: false });
  });

  it('per-mode budget 200, both modes 400', () => {
    expect(topicFirstRewardBudget(T)).toBe(200);
    expect(minPoolPerTier(10)).toBe(60);
    expect(minPoolPerTier(30)).toBe(90);
  });
});

describe('xp (plan §04.1)', () => {
  it('curve 100+20(L−1)', () => {
    expect(xpToNext(X, 1)).toBe(100);
    expect(xpToNext(X, 2)).toBe(120);
    expect(totalXpForLevel(X, 3)).toBe(220);
    expect(levelForXp(X, 219)).toMatchObject({ level: 2, intoLevel: 119 });
    expect(levelForXp(X, 220)).toMatchObject({ level: 3, intoLevel: 0 });
    expect(levelForXp(X, 10_000_000).level).toBe(100);
  });
  it('daily cap and milestones every 5 levels', () => {
    expect(cappedXp(X, 30, 480)).toBe(20);
    expect(cappedXp(X, 30, 500)).toBe(0);
    expect(milestonesCrossed(X, 3, 11)).toEqual([5, 10]);
  });
});

describe('rng & math', () => {
  it('randomInt rejects modulo bias and stays in range', () => {
    const rng = seededRng('x');
    const counts = [0, 0, 0];
    for (let i = 0; i < 30_000; i++) counts[randomInt(rng, 3)]!++;
    for (const c of counts) expect(Math.abs(c - 10_000)).toBeLessThan(400);
  });
  it('divRoundHalfUp exact', () => {
    expect(divRoundHalfUp(5900, 50)).toBe(118);
    expect(divRoundHalfUp(5, 2)).toBe(3);
    expect(divRoundHalfUp(4667 * 2, 2)).toBe(4667);
  });
});
