import { describe, expect, it } from 'vitest';
import { SettingsPatchZ } from './api';

describe('player mixer settings updates', () => {
  it('keeps independent levels, explicit zero and legacy requests intact', () => {
    expect(SettingsPatchZ.parse({ bgmVolume: 0, sfxVolume: 75 })).toEqual({ bgmVolume: 0, sfxVolume: 75 });
    expect(SettingsPatchZ.parse({ bgmVolume: 50 })).toEqual({ bgmVolume: 50 });
    expect(SettingsPatchZ.parse({ volume: 50, sfx: true })).toEqual({ volume: 50, sfx: true });
  });

  it('rejects invalid gains rather than saving unsupported sound values', () => {
    for (const value of [-1, 101, 1.5, '25']) {
      expect(SettingsPatchZ.safeParse({ bgmVolume: value }).success).toBe(false);
      expect(SettingsPatchZ.safeParse({ sfxVolume: value }).success).toBe(false);
    }
  });
});
