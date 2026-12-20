import { describe, expect, it } from 'vitest';
import { homeThemePalette, CONTRAST_PAIRS, contrast, PALETTES, pickPalette } from './theme.logic';

describe('2026Q4 palettes', () => {
  it('falls back to light for an unknown scheme', () => {
    expect(pickPalette(null)).toBe(PALETTES.light);
    expect(pickPalette('dark')).toBe(PALETTES.dark);
  });

  it('both themes define the same tokens', () => {
    expect(Object.keys(PALETTES.dark).sort()).toEqual(Object.keys(PALETTES.light).sort());
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`${scheme}: every text pair meets WCAG AA 4.5:1`, () => {
      const p = PALETTES[scheme];
      const low = CONTRAST_PAIRS.map(([fg, bg]) => [fg, bg, contrast(p[fg], p[bg])] as const).filter(
        ([, , r]) => r < 4.5,
      );
      expect(low).toEqual([]);
    });
  }
});

it('renders validated lobby colors and rejects insufficient contrast', () => {
  const tokens = {
    background: '#FAF8F2',
    surface: '#FFFFFF',
    surfaceAlt: '#EEEAE2',
    textPrimary: '#16181D',
    textSecondary: '#555B66',
    border: '#E3DFD6',
    accentFill: '#C8401F',
  };
  expect(homeThemePalette('classic-light', tokens).floor).toBe('#FAF8F2');
  expect(homeThemePalette('classic-light', { ...tokens, textPrimary: '#FFFFFF' }).floor).toBe(PALETTES.light.floor);
});
