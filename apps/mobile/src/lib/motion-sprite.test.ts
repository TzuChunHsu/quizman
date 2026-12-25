import { describe, expect, it } from 'vitest';
import { frameTrack } from './motion-sprite.logic';

describe('owner motion sprite playback', () => {
  it('selects each cell in reading order at the actual display size without sliding across the sheet', () => {
    const t = frameTrack(24);
    expect(t.x.filter((_, i) => i % 2 === 0)).toEqual([0, -24, -48, -72, 0, -24, -48, -72]);
    expect(t.y.filter((_, i) => i % 2 === 0)).toEqual([0, 0, 0, 0, -24, -24, -24, -24]);
    for (let i = 0; i < 16; i += 2) {
      expect(t.x[i]).toBe(t.x[i + 1]);
      expect(t.y[i]).toBe(t.y[i + 1]);
      expect(t.inRange[i + 1]! - t.inRange[i]!).toBeGreaterThan(0.999);
    }
  });
});
