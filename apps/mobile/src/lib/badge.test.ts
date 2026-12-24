import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS } from '../../../../packages/shared/src/achievements';
import { badgeCount, badgeLook } from './badge.logic';

describe('achievement badges', () => {
  it('gives every achievement a badge of its own', () => {
    const looks = new Map<string, string>();
    for (const a of ACHIEVEMENTS) {
      const look = badgeLook(a);
      expect(looks.get(look), `${a.id} looks like ${looks.get(look)}`).toBeUndefined();
      looks.set(look, a.id);
    }
  });
  it('writes large counts short', () => {
    expect(badgeCount('right_100')).toBe('100');
    expect(badgeCount('topic_right_2500')).toBe('2.5千');
    expect(badgeCount('right_10000')).toBe('1萬');
    expect(badgeCount('first_exam')).toBeNull();
  });
});
