import { describe, expect, it } from 'vitest';
import { shelf } from '../src/services/experience';

const pool = [
  ...Array.from({ length: 200 }, (_, i) => ({ id: `avatar-${i}`, type: 'avatar', weight: 10 })),
  ...Array.from({ length: 60 }, (_, i) => ({ id: `frame-${i}`, type: 'frame', weight: 10 })),
  ...['pet', 'emote_pack', 'vs_banner', 'answer_effect'].flatMap((type) =>
    Array.from({ length: 4 }, (_, i) => ({ id: `${type}-${i}`, type, weight: 6 })),
  ),
];

describe('a shop shelf', () => {
  it('is the same for everybody all period long and changes with the period', () => {
    expect(shelf(pool, 'D:2026-12-24', 1, 12)).toEqual(shelf([...pool].reverse(), 'D:2026-12-24', 1, 12));
    expect(shelf(pool, 'D:2026-12-24', 1, 12)).not.toEqual(shelf(pool, 'D:2026-12-25', 1, 12));
  });
  it('never fills up with one type while others still have items', () => {
    for (let day = 1; day <= 28; day++) {
      const picks = shelf(pool, `D:2026-12-${day}`, 1, 12);
      expect(new Set(picks).size).toBe(12);
      expect(picks.filter((id) => id.startsWith('avatar-')).length).toBeLessThanOrEqual(3);
    }
  });
  it('still fills the shelf when only one type is left, and stops at the end of the pool', () => {
    const avatars = pool.filter((x) => x.type === 'avatar');
    expect(shelf(avatars, 'W:2026-W52', 1, 12)).toHaveLength(12);
    expect(shelf(avatars.slice(0, 5), 'W:2026-W52', 1, 12)).toHaveLength(5);
    expect(shelf([], 'W:2026-W52', 1, 12)).toEqual([]);
  });
});
