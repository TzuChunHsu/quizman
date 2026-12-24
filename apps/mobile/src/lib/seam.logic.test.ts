import { describe, expect, it } from 'vitest';
import { clashPlace, seamGap, seamShift } from './seam.logic';

describe('the line between red and blue', () => {
  it('never touches a plate on either side, on any screen', () => {
    for (const width of [320, 360, 390, 430, 768]) {
      for (const height of [50, 52, 58, 64, 86]) {
        const line = (4 / 390) * width;
        const half = seamGap(height, width) / 2;
        // the line leans towards the right plate at the top and towards the left one at the bottom
        const reach = (height / 2) * 0.182 + line;
        expect(half - reach, `${width} wide, ${height} high`).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('covers the whole scoreboard wherever the plates are', () => {
    for (const width of [320, 360, 390, 430]) {
      const { height, top } = clashPlace(width, 152);
      expect(top).toBeLessThanOrEqual(0);
      expect(top + height).toBeGreaterThanOrEqual(152 + 190);
    }
  });

  it('moves left on the way down', () => {
    expect(seamShift(100)).toBe(18);
    expect(seamShift(-100)).toBe(-18);
  });
});
