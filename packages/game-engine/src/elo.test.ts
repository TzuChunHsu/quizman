import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_MATCHMAKING_RULES as MM,
  DEFAULT_RATING_RULES as RR,
  DEFAULT_TIER_RULES as TR,
  compatible,
  eloUpdate,
  expectedScore,
  searchRange,
  softReset,
  tierFor,
} from './elo';

describe('Elo (plan §03)', () => {
  it('equal ratings: win +16 / loss −16, draw 0', () => {
    expect(eloUpdate(RR, 1000, 1000, 'WIN')).toMatchObject({ newA: 1016, newB: 984 });
    expect(eloUpdate(RR, 1000, 1000, 'DRAW')).toMatchObject({ deltaA: 0, deltaB: 0 });
  });
  it('expected score formula', () => {
    expect(expectedScore(1400, 1000)).toBeCloseTo(0.9091, 3);
  });
  it('symmetric integer deltas (zero-sum) away from the floor', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 400, max: 2600 }),
        fc.integer({ min: 400, max: 2600 }),
        fc.constantFrom('WIN', 'LOSS', 'DRAW' as const),
        (a, b, o) => {
          const r = eloUpdate(RR, a, b, o);
          return Number.isInteger(r.deltaA) && r.deltaA === -r.deltaB && Math.abs(r.deltaA) <= RR.k;
        },
      ),
    );
  });
  it('floor clamps at 0', () => {
    expect(eloUpdate(RR, 10, 10, 'WIN')).toMatchObject({ newA: 26, newB: 0 });
  });
  it('soft reset 0.65', () => {
    expect(softReset(RR, 1400)).toBe(1260);
    expect(softReset(RR, 800)).toBe(870);
    expect(softReset(RR, 2500)).toBe(1799);
    expect(softReset(RR, 1000)).toBe(1000);
  });
});

describe('tiers', () => {
  it('boundaries', () => {
    expect(tierFor(TR, 899)).toBe('BRONZE');
    expect(tierFor(TR, 900)).toBe('SILVER');
    expect(tierFor(TR, 1099)).toBe('SILVER');
    expect(tierFor(TR, 1100)).toBe('GOLD');
    expect(tierFor(TR, 1500)).toBe('DIAMOND');
    expect(tierFor(TR, 1899)).toBe('MASTER');
    expect(tierFor(TR, 1900)).toBe('GRANDMASTER');
    expect(tierFor(TR, 2100, { rankAmongGrandmasters: 50, validGames: 30 })).toBe('LEGEND');
    expect(tierFor(TR, 2100, { rankAmongGrandmasters: 50, validGames: 29 })).toBe('GRANDMASTER');
    expect(tierFor(TR, 2100, { rankAmongGrandmasters: 101, validGames: 99 })).toBe('GRANDMASTER');
  });
});

describe('matchmaking window', () => {
  it('±100, +100 per 10s, max ±400', () => {
    expect(searchRange(MM, 0)).toBe(100);
    expect(searchRange(MM, 9_999)).toBe(100);
    expect(searchRange(MM, 10_000)).toBe(200);
    expect(searchRange(MM, 30_000)).toBe(400);
    expect(searchRange(MM, 600_000)).toBe(400);
  });
  it('both sides must accept the gap', () => {
    expect(compatible(MM, { rating: 1000, waitedMs: 30_000 }, { rating: 1300, waitedMs: 0 })).toBe(false);
    expect(compatible(MM, { rating: 1000, waitedMs: 30_000 }, { rating: 1300, waitedMs: 20_000 })).toBe(true);
  });
});
