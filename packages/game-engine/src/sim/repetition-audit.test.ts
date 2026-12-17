import { describe, expect, it } from 'vitest';
import { auditRooms, auditSolo, syntheticPool } from './repetition-audit';

const pool = syntheticPool({ categories: 8, familiesPerCell: 15, variantsPerFamily: 2 });
const quota = { EASY: 4, NORMAL: 4, HARD: 2 };
const solo = (seed: number, longTerm = true) =>
  auditSolo({
    pool,
    sessions: 60,
    perSession: 10,
    difficultyQuota: quota,
    maxPerCategory: 2,
    recentWindow: 200,
    longTerm,
    seed,
  });

describe('anti-repetition audit (selector driven through 60 consecutive sessions)', () => {
  it.each([1, 2, 3, 4, 5])('seed %i: no in-session repeat, no recent-window repeat, unseen first', (seed) => {
    const r = solo(seed);
    expect(r.sameSessionExactRepeats).toBe(0);
    expect(r.sameSessionFamilyRepeats).toBe(0);
    expect(r.recentWindowViolations).toBe(0);
    // Repeats start within 10% of the latest point the difficulty quota allows.
    expect(r.firstRepeatSession).not.toBeNull();
    expect(r.firstRepeatSession! - 1).toBeGreaterThanOrEqual(0.9 * (r.latestPossibleFirstRepeatSession - 1));
    expect(r.unseenShare).toBeGreaterThanOrEqual(0.95 * r.maxUnseenShare);
    expect(r.fallback.recentRelaxed).toBe(0);
  });

  it('long-term exposure (Layer 3) delays the first repeat and raises the unseen share', () => {
    for (const seed of [1, 2, 3]) {
      const on = solo(seed, true);
      const off = solo(seed, false);
      expect(on.firstRepeatSession!).toBeGreaterThan(off.firstRepeatSession!);
      expect(on.unseenShare).toBeGreaterThan(off.unseenShare);
    }
  });

  it('relaxes recent exposure only when the pool is smaller than the recent window', () => {
    const tiny = syntheticPool({ categories: 4, familiesPerCell: 3, variantsPerFamily: 1 });
    const r = auditSolo({
      pool: tiny,
      sessions: 10,
      perSession: 6,
      difficultyQuota: { EASY: 2, NORMAL: 2, HARD: 2 },
      maxPerCategory: 2,
      recentWindow: 200,
      longTerm: true,
      seed: 9,
    });
    expect(r.sameSessionExactRepeats).toBe(0);
    expect(r.sameSessionFamilyRepeats).toBe(0);
    expect(r.fallback.recentRelaxed).toBeGreaterThan(0);
    expect(r.unseenShare).toBeCloseTo(r.maxUnseenShare, 5);
  });

  it('8-player rooms: familiarity balancing keeps imbalance near zero against a naive pick', () => {
    const r = auditRooms({
      pool,
      players: 8,
      seenShare: 0.3,
      perRoom: 10,
      difficultyQuota: quota,
      rooms: 200,
      seed: 7,
    });
    expect(r.balancedImbalanceBps).toBeLessThanOrEqual(1_000);
    expect(r.balancedImbalanceBps).toBeLessThanOrEqual(r.naiveImbalanceBps / 10);
    expect(r.balancedUnseenShare).toBeGreaterThan(r.naiveUnseenShare);
  });
});
