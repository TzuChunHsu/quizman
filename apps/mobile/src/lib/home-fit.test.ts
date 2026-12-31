import { describe, expect, it } from 'vitest';
import { bandShape, fitHome } from './home.logic';

/** player row, foot and gaps as measured on the page */
const FIXED = 128 + 114 + 48;
const phones: [string, number, number, number, number][] = [
  // name, width, height, top inset, bottom inset
  ['iPhone SE', 375, 667, 20, 0],
  ['iPhone 13 mini', 375, 812, 50, 34],
  ['iPhone 16', 393, 852, 59, 34],
  ['iPhone 16 Pro Max', 440, 956, 62, 34],
  ['small Android', 360, 740, 24, 48],
  ['Galaxy S', 360, 780, 32, 16],
  ['Pixel', 412, 915, 50, 24],
];

describe('the home page stands on one screen', () => {
  it.each(phones)('%s', (_name, width, height, top, bottom) => {
    const room = height - bottom - 62 - top - FIXED;
    const f = fitHome(width, room, 3);
    expect(f.band + (f.poster * 185) / 104).toBeLessThanOrEqual(room);
    expect(3 * f.poster + 2 * f.gap).toBeLessThanOrEqual(width - 40);
    expect(f.poster).toBeGreaterThan(60);
  });
  it('keeps the usual sizes when there is enough room', () => {
    expect(fitHome(390, 900, 3)).toEqual({ band: 358, poster: 104, gap: 11 });
  });
  it('keeps every piece of the wall inside its block', () => {
    for (const height of [180, 230, 296, 320, 358]) {
      const b = bandShape(390, height);
      expect(b.band.height + b.band.bottom).toBeLessThanOrEqual(height);
      expect(b.corgi.height + b.corgi.bottom).toBeLessThanOrEqual(height * 1.01);
      expect(b.mark.left).toBeGreaterThanOrEqual(0);
    }
  });
});
