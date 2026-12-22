import { describe, expect, it } from 'vitest';
import { rankMove, rankMoveText, rankName, ratingLines, signed, type RankPlace } from './ranked-result.logic';

const at = (tier: string, division: 1 | 2 | 3 | null, rating = 1000): RankPlace => ({
  rating,
  tier,
  division,
  progressPct: 40,
  pointsToNext: 60,
});

describe('ranked result', () => {
  it('names a place with its division, and none above master', () => {
    expect(rankName('GOLD', 2)).toMatch(/ II$/);
    expect(rankName('MASTER', null)).not.toMatch(/I/);
    expect(rankName('NOPE', 1)).toBe('');
  });
  it('knows which way the player moved', () => {
    expect(rankMove(at('SILVER', 1), at('GOLD', 3))).toBe('TIER_UP');
    expect(rankMove(at('GOLD', 3), at('GOLD', 2))).toBe('STEP_UP');
    expect(rankMove(at('GOLD', 2), at('GOLD', 3))).toBe('STEP_DOWN');
    expect(rankMove(at('GOLD', 3), at('SILVER', 1))).toBe('TIER_DOWN');
    expect(rankMove(at('DIAMOND', 1), at('MASTER', null))).toBe('TIER_UP');
    expect(rankMove(at('GOLD', 2), at('GOLD', 2))).toBeNull();
    expect(rankMoveText({ before: at('GOLD', 3), after: at('SILVER', 1), parts: [] })).toContain('退回');
  });
  it('lists the reasons, counts the streak and leaves out zeros', () => {
    const lines = ratingLines({
      before: at('GOLD', 3),
      after: at('GOLD', 2),
      streak: 5,
      parts: [
        { code: 'BASE', points: 16 },
        { code: 'STREAK', points: 4 },
        { code: 'FAST', points: 0 },
        { code: 'LATER', points: 1 },
      ],
    });
    expect(lines.map((l) => l.label)).toEqual(['勝負', '5 連勝', '其他']);
    expect([signed(4), signed(-3), signed(0)]).toEqual(['+4', '−3', '±0']);
  });
});
