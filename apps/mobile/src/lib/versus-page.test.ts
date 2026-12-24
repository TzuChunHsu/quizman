import { describe, expect, it } from 'vitest';
import { versusPage } from './versus-page.logic';

const SCREENS = [
  [360, 640, 24, 0],
  [360, 740, 24, 16],
  [390, 844, 47, 34],
  [430, 932, 59, 34],
  [768, 1024, 24, 20],
  // the preview in the shop keeps a bar at the bottom
  [390, 700, 47, 0],
] as const;

describe('versusPage', () => {
  it.each(SCREENS)('keeps the plates, the badges and the faces apart on %i x %i', (w, h, top, bottom) => {
    const p = versusPage(w, h, { top, bottom });
    // the faces break out of the banner but stay off the plates
    expect(p.rivalFace.y - p.face / 2).toBeGreaterThan(p.rivalPlate + p.plate - 6);
    expect(p.myFace.y + p.face / 2).toBeLessThan(p.myPlate + 6);
    expect(p.rivalFace.x + p.face / 2).toBeLessThanOrEqual(w + 4);
    expect(p.myFace.x - p.face / 2).toBeGreaterThanOrEqual(-4);
    // a badge has room in its corner
    expect(p.rivalRank.badge).toBeGreaterThan(40);
    expect(p.myRank.badge).toBeGreaterThan(40);
    // and the turned banner still covers the page from side to side
    expect(p.band.width * Math.cos(Math.PI / 20) - p.band.height * Math.sin(Math.PI / 20)).toBeGreaterThan(w);
  });
});
