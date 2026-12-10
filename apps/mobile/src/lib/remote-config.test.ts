import { describe, expect, it } from 'vitest';
import {
  cueChannels,
  eventText,
  isFever,
  FALLBACK_DISPLAY,
  mergeDisplayConfig,
  resourceErrorText,
  resourceLabel,
} from './remote-config.logic';
import { shouldShowEmote } from './emote.logic';
import { clampTextScale, scaleFont } from './text-scale.logic';

describe('display config (resources.displayNames / ui / presentation)', () => {
  it('falls back to the v1.5 names, never the retired ones', () => {
    const d = mergeDisplayConfig(undefined);
    expect(d.resources.displayNames).toEqual({ play_credit: '愛的小手', coins: '好寶寶貼紙', gems: '滿分考卷' });
    expect(JSON.stringify(d)).not.toMatch(/入場券|金幣|鑽石|寶箱/);
  });
  it('applies server values (config effect) and ignores malformed ones', () => {
    const d = mergeDisplayConfig({
      resources: { displayNames: { play_credit: '小手手', coins: '', gems: 42 }, iconIds: { coins: 'unknown-id' } },
      ui: { answerModeLabels: { TEXT_ENTRY: '打字' }, stickerGridPerRow: 8 },
      presentation: { feverTiers: [4, 6] },
    });
    expect(d.resources.displayNames).toEqual({ play_credit: '小手手', coins: '好寶寶貼紙', gems: '滿分考卷' });
    expect(resourceLabel(d, 'coins')).toBe('⭐ 好寶寶貼紙'); // unknown icon id → default glyph
    expect(d.ui.answerModeLabels.TEXT_ENTRY).toBe('打字');
    expect(d.presentation.feverTiers).toEqual([4, 6]);
    expect(resourceErrorText(d, 'INSUFFICIENT_PLAY_CREDIT')).toContain('小手手');
    expect(resourceErrorText(d, 'SOMETHING_ELSE')).toBeNull();
  });
  it('checkpoint banner shows the deterministic breakdown and the capped amount', () => {
    const e = {
      type: 'CHECKPOINT',
      checkpointIndex: 0,
      breakdown: { base: 60, noDamage: 30, combo: 30, fast: 0, raw: 120 },
      awarded: 60,
    };
    const t = eventText(FALLBACK_DISPLAY, e)!;
    expect(t).toContain('基本 60');
    expect(t).toContain('無失誤 +30');
    expect(t).toContain('60 好寶寶貼紙');
    expect(t).toContain('今日上限');
    expect(t).not.toMatch(/寶箱|隨機/);
    expect(eventText(FALLBACK_DISPLAY, { type: 'LIFE_LOST' })).toBeNull();
  });
});

describe('emote mute (local only)', () => {
  const muted = new Set(['b']);
  it('hides muted opponents, all others when muteEmotes / hideOthersEffects, never your own', () => {
    expect(shouldShowEmote({}, muted, 'b', 'a')).toBe(false);
    expect(shouldShowEmote({}, muted, 'c', 'a')).toBe(true);
    expect(shouldShowEmote({ muteEmotes: true }, muted, 'c', 'a')).toBe(false);
    expect(shouldShowEmote({ hideOthersEffects: true }, muted, 'c', 'a')).toBe(false);
    expect(shouldShowEmote({ muteEmotes: true }, muted, 'a', 'a')).toBe(true);
  });
});

describe('text size', () => {
  it('clamps to the server bounds and scales fonts', () => {
    expect(clampTextScale(undefined)).toBe(1);
    expect(clampTextScale(5)).toBe(2);
    expect(clampTextScale(0.1)).toBe(0.8);
    expect(scaleFont(16, 1.3)).toBe(21);
    expect(scaleFont(16, Number.NaN)).toBe(16);
  });
});

describe('presentation config', () => {
  it('fever threshold and audio/haptic defaults follow config; player choice wins', () => {
    const d = mergeDisplayConfig({ presentation: { feverTiers: [4, 6], audioDefault: false, hapticsDefault: false } });
    expect(isFever(d, 3)).toBe(false);
    expect(isFever(d, 4)).toBe(true);
    expect(cueChannels({}, d, 'correct')).toEqual({ sound: false, haptic: false });
    expect(cueChannels({ sfx: true, haptics: true }, d, 'correct')).toEqual({ sound: true, haptic: true });
    expect(cueChannels({ sfx: true, lockSfx: false }, d, 'lock').sound).toBe(false);
  });
});
