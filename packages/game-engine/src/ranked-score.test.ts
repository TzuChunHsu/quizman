import { describe, expect, it } from 'vitest';
import { DEFAULT_RATING_RULES, DEFAULT_TIER_RULES } from './elo';
import { DEFAULT_PERFORMANCE_RULES, divisionFor, ratingChange, type RankedSide } from './ranked-score';

const side = (p: Partial<RankedSide> = {}): RankedSide => ({
  rating: 1000,
  games: 20,
  streak: 0,
  total: 6000,
  abandoned: false,
  accuracyPct: 70,
  fastPct: 20,
  ...p,
});
const change = (me: Partial<RankedSide>, other: Partial<RankedSide>, o: 'WIN' | 'LOSS' | 'DRAW') =>
  ratingChange(DEFAULT_RATING_RULES, DEFAULT_PERFORMANCE_RULES, DEFAULT_TIER_RULES, side(me), side(other), o);

describe('ratingChange', () => {
  it('is plain Elo for an ordinary match', () => {
    expect(change({ total: 7000 }, {}, 'WIN')).toEqual({
      delta: 16,
      after: 1016,
      parts: [{ code: 'BASE', points: 16 }],
    });
    expect(change({}, { total: 7000 }, 'LOSS').delta).toBe(-16);
    expect(change({ rating: 800 }, { rating: 1200 }, 'WIN').parts[0]!.points).toBeGreaterThan(25);
  });
  it('pays streaks, speed and accuracy, and names every part', () => {
    const r = change({ streak: 4, accuracyPct: 90, fastPct: 80, total: 7000 }, {}, 'WIN');
    expect(r.parts).toEqual([
      { code: 'BASE', points: 16 },
      { code: 'STREAK', points: 4 },
      { code: 'ACCURATE', points: 3 },
      { code: 'FAST', points: 3 },
    ]);
    expect(r.delta).toBe(26);
  });
  it('softens a close, well played loss and deepens a poor one, but a loss never gains', () => {
    expect(change({ total: 6900, accuracyPct: 90, fastPct: 90 }, { total: 7000 }, 'LOSS').delta).toBe(-7);
    expect(change({ total: 500, accuracyPct: 10, fastPct: 100 }, { total: 7000 }, 'LOSS').delta).toBe(-18);
    expect(
      change({ rating: 600, total: 6900, accuracyPct: 95, fastPct: 90 }, { rating: 1900, total: 7000 }, 'LOSS').delta,
    ).toBe(-1);
  });
  it('moves faster in placement and penalises leaving', () => {
    expect(change({ games: 0, total: 7000 }, {}, 'WIN').delta).toBe(24);
    expect(change({ abandoned: true, total: 9000, accuracyPct: 100, fastPct: 100 }, {}, 'LOSS').delta).toBe(-24);
  });
  it('reads the legs of 極限攻防 as a score, not as points', () => {
    const codes = (a: number, b: number, o: 'WIN' | 'LOSS') =>
      change({ total: a }, { total: b }, o).parts.map((p) => p.code);
    expect(codes(2, 0, 'WIN')).toContain('DOMINANT');
    expect(codes(2, 1, 'WIN')).toEqual(['BASE']);
    expect(codes(1, 2, 'LOSS')).toContain('CLOSE');
    expect(codes(0, 2, 'LOSS')).toEqual(['BASE']);
  });
  it('limits the extra points, keeps a quarter of them from diamond up, and the parts always add up', () => {
    const cases = [
      change({ streak: 9, accuracyPct: 100, fastPct: 100, total: 9000 }, { streak: 6 }, 'WIN'),
      change({ rating: 1600, streak: 9, accuracyPct: 100, fastPct: 100, total: 7000 }, { rating: 1600 }, 'WIN'),
      change({ rating: 5 }, { total: 9000 }, 'LOSS'),
    ];
    expect(cases[0]!.delta).toBe(26);
    expect(cases[1]!.delta).toBe(19);
    expect(cases[2]!.after).toBeGreaterThanOrEqual(0);
    for (const c of cases) expect(c.parts.reduce((n, p) => n + p.points, 0)).toBe(c.delta);
  });
});

describe('divisionFor', () => {
  it('splits a tier in three and stops at master', () => {
    expect([1100, 1170, 1240, 1299].map((r) => divisionFor(DEFAULT_TIER_RULES, r))).toEqual([3, 2, 1, 1]);
    expect(divisionFor(DEFAULT_TIER_RULES, 0)).toBe(3);
    expect(divisionFor(DEFAULT_TIER_RULES, 899)).toBe(1);
    expect(divisionFor(DEFAULT_TIER_RULES, 1700)).toBeNull();
  });
});
