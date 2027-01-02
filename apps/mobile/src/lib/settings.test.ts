import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cueChannels, FALLBACK_DISPLAY, mergeDisplayConfig } from './remote-config.logic';
import {
  pollInterval,
  queryPolicy,
  SETTING_CAPABILITIES,
  SETTING_GROUPS,
  toggleDisabled,
  toggleValue,
  visibleSettingGroups,
  prefersStaticGameplay,
  volumeFraction,
  type ToggleKey,
} from './settings.logic';

const quiet = mergeDisplayConfig({ presentation: { audioDefault: false, hapticsDefault: false } });
const all = SETTING_GROUPS.flatMap((g) => g.toggles);

describe('settings page (NEW-UI-04)', () => {
  it('lists every switch the spec names once, each with a saved key and an effect line', () => {
    const keys = all.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.sort()).toEqual(
      [
        'analyticsConsent',
        'bgm',
        'feverSfx',
        'haptics',
        'hideOthersEffects',
        'leaderboardAlias',
        'lockSfx',
        'lowDataMode',
        'lowPowerMode',
        'muteEmotes',
        'prefetchArt',
        'pushDaily',
        'pushInvites',
        'pushNews',
        'pushSeason',
        'reduceMotion',
        'sfx',
      ].sort(),
    );
    // keys are typed as keyof Settings (mirror of the server's SettingsPatchZ), so tsc rejects an unsaved key
    for (const t of all) expect(t.effect.length).toBeGreaterThan(4);
  });

  it('shows the value the feedback code will use, published defaults included', () => {
    for (const k of ['sfx', 'haptics'] as ToggleKey[]) {
      expect(toggleValue({}, FALLBACK_DISPLAY, k)).toBe(true);
      expect(toggleValue({}, quiet, k)).toBe(false);
      expect(toggleValue({ [k]: true }, quiet, k)).toBe(true);
    }
    // the switch matches cueChannels for every combination of the sound settings
    for (const d of [FALLBACK_DISPLAY, quiet])
      for (const sfx of [undefined, true, false])
        for (const feverSfx of [undefined, true, false]) {
          const s = { sfx, feverSfx };
          expect(cueChannels(s, d, 'fever').sound).toBe(toggleValue(s, d, 'sfx') && toggleValue(s, d, 'feverSfx'));
          expect(cueChannels(s, d, 'correct').haptic).toBe(toggleValue(s, d, 'haptics'));
        }
    expect(toggleValue({}, FALLBACK_DISPLAY, 'reduceMotion')).toBe(false);
    expect(toggleValue({ lowDataMode: true }, FALLBACK_DISPLAY, 'lowDataMode')).toBe(true);
  });

  it('keeps low-data mode independent from the static gameplay preference', () => {
    expect(prefersStaticGameplay({ lowDataMode: true })).toBe(false);
    expect(prefersStaticGameplay({ reduceMotion: true })).toBe(true);
    expect(prefersStaticGameplay({ lowPowerMode: true })).toBe(true);
    expect(toggleValue({ lowPowerMode: true }, FALLBACK_DISPLAY, 'lowPowerMode')).toBe(true);
  });

  it('greys out Fever and lock sounds while sound is off', () => {
    const fever = all.find((t) => t.key === 'feverSfx')!;
    expect(toggleDisabled({}, quiet, fever)).toBe(true);
    expect(toggleDisabled({ sfx: true }, quiet, fever)).toBe(false);
    expect(toggleDisabled({}, quiet, all.find((t) => t.key === 'haptics')!)).toBe(false);
  });

  it('applies the volume to the player and silences cues at 0', () => {
    expect(volumeFraction({})).toBe(1);
    expect(volumeFraction({ volume: 50 })).toBe(0.5);
    expect(volumeFraction({ volume: 300 })).toBe(1);
    expect(cueChannels({ sfx: true, volume: 0 }, FALLBACK_DISPLAY, 'correct').sound).toBe(false);
    expect(cueChannels({ sfx: true, volume: 25 }, FALLBACK_DISPLAY, 'correct').sound).toBe(true);
  });

  it('mixes music and effects independently without forgetting the saved legacy volume', () => {
    const settings = { bgm: true, sfx: true, volume: 50, bgmVolume: 0, sfxVolume: 75 };
    expect(volumeFraction(settings, 'bgm')).toBe(0);
    expect(volumeFraction(settings, 'sfx')).toBe(0.75);
    expect(volumeFraction({ volume: 25 }, 'bgm')).toBe(0.25);
    expect(volumeFraction({ volume: 50, sfxVolume: Number.NaN }, 'sfx')).toBe(0.5);
    expect(cueChannels(settings, FALLBACK_DISPLAY, 'correct').sound).toBe(true);
    const mutedEffects = { ...settings, bgmVolume: 100, sfxVolume: 0 };
    expect(cueChannels(mutedEffects, FALLBACK_DISPLAY, 'correct').sound).toBe(false);
    expect(cueChannels({ ...settings, sfx: false, sfxVolume: 100 }, FALLBACK_DISPLAY, 'correct').sound).toBe(false);
  });

  it('stops background refetching in low-data mode', () => {
    expect(queryPolicy(false)).toEqual({ staleTime: 15_000, refetchOnWindowFocus: true, refetchOnReconnect: true });
    expect(queryPolicy(true)).toEqual({ staleTime: 120_000, refetchOnWindowFocus: false, refetchOnReconnect: false });
    expect(pollInterval(false, 30_000)).toBe(30_000);
    expect(pollInterval(true, 30_000)).toBe(false);
  });
});

describe('settings page shows only working switches', () => {
  it('hides sound and analytics switches while the app has no sound files or analytics', () => {
    const groups = visibleSettingGroups({ sound: false, analytics: false });
    const keys = groups.flatMap((g) => g.toggles.map((t) => t.key));
    expect(keys).not.toContain('sfx');
    expect(keys).not.toContain('feverSfx');
    expect(keys).not.toContain('lockSfx');
    expect(keys).not.toContain('analyticsConsent');
    expect(keys).toContain('haptics');
    expect(groups.some((g) => g.volume)).toBe(false);
    expect(groups.find((g) => g.toggles.some((t) => t.key === 'haptics'))?.title).toBe('震動');
  });

  it('brings every switch back once the capability exists', () => {
    const groups = visibleSettingGroups({ sound: true, analytics: true });
    expect(groups.flatMap((g) => g.toggles).length).toBe(all.length);
    expect(groups.find((g) => g.title === '聲音與震動')?.volume).toBe(true);
  });

  it('matches what is shipped: local audio is bundled and no analytics run', () => {
    expect(visibleSettingGroups().flatMap((g) => g.toggles.map((t) => t.key))).toContain('bgm');
    expect(toggleValue({}, FALLBACK_DISPLAY, 'bgm')).toBe(FALLBACK_DISPLAY.presentation.audioDefault);
    expect(toggleValue({ bgm: false }, FALLBACK_DISPLAY, 'bgm')).toBe(false);
    expect(SETTING_CAPABILITIES).toEqual({ sound: true, analytics: false });
  });
});

describe('low-data mode polling on player screens', () => {
  it('stops both Home badges from periodically fetching while low-data mode is on', () => {
    const home = readFileSync(new URL('../../app/(tabs)/index.tsx', import.meta.url), 'utf8');
    expect(home.match(/refetchInterval: pollInterval\(lowData, 5 \* 60_000\)/g) ?? []).toHaveLength(2);
  });

  it('updates credits on focus and refill without periodic network traffic', () => {
    const page = readFileSync(new URL('../../app/credits.tsx', import.meta.url), 'utf8');
    expect(page).not.toContain('refetchInterval');
    expect(page).toContain("refetchOnWindowFocus: 'always'");
    expect(page).toContain('enabled: focused && !!me');
    expect(page).toContain('Date.parse(nextAt) - serverClock.now()');
  });

  it('stops room invitations from periodically fetching while low-data mode is on', () => {
    const friends = readFileSync(new URL('../../app/friends.tsx', import.meta.url), 'utf8');
    const invitationOptions = friends.split("queryKey: ['friend-invitations', userId],")[1]?.split('});')[0];
    expect(invitationOptions).toContain('enabled: visible');
    expect(invitationOptions).toContain('refetchInterval: visible ? pollInterval(lowData, 30_000) : false');
  });
});
