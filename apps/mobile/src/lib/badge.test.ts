import { describe, expect, it } from 'vitest';
import { badgeCount } from './badge.logic';

// that no two achievements share a look is checked in packages/shared, where the achievements are
describe('achievement badges', () => {
  it('writes large counts short', () => {
    expect(badgeCount('right_100')).toBe('100');
    expect(badgeCount('topic_right_2500')).toBe('2.5千');
    expect(badgeCount('right_10000')).toBe('1萬');
    expect(badgeCount('first_exam')).toBeNull();
  });
});
