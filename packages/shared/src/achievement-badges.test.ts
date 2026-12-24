import { describe, expect, it } from 'vitest';
import { badgeLook } from '../../../apps/mobile/src/lib/badge.logic';
import { ACHIEVEMENTS } from './achievements';

describe('achievement badges', () => {
  it('gives every achievement a badge of its own', () => {
    const looks = new Map<string, string>();
    for (const a of ACHIEVEMENTS) {
      const look = badgeLook(a);
      expect(looks.get(look), `${a.id} looks like ${looks.get(look)}`).toBeUndefined();
      looks.set(look, a.id);
    }
  });
});
