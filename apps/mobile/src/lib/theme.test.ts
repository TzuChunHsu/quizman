import { describe, expect, it } from 'vitest';
import { CONTRAST_PAIRS, contrast, PALETTE } from './theme.logic';

describe('the arena palette', () => {
  it('every text pair meets WCAG AA 4.5:1', () => {
    const low = CONTRAST_PAIRS.map(([fg, bg]) => [fg, bg, contrast(PALETTE[fg], PALETTE[bg])] as const).filter(
      ([, , r]) => r < 4.5,
    );
    expect(low).toEqual([]);
  });
});
