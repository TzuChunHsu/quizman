import { expo } from '../../app.json';
import { expect, it } from 'vitest';
import { stageChrome } from './stage-chrome';

function luminance(hex: string) {
  const parts = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((part) => {
      const s = parseInt(part, 16) / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
  return parts[0]! * 0.2126 + parts[1]! * 0.7152 + parts[2]! * 0.0722;
}

it('keeps all player-facing stage chrome copy at WCAG AA normal-text contrast', () => {
  for (const [foreground, background] of [
    [stageChrome.ink, stageChrome.shell],
    [stageChrome.soft, stageChrome.panel],
    [stageChrome.gold, stageChrome.panel],
    [stageChrome.ice, stageChrome.panel],
    [stageChrome.flame, stageChrome.panel],
    [stageChrome.onAction, stageChrome.action],
    [stageChrome.ink, stageChrome.panel],
    [stageChrome.ink, stageChrome.selected],
    [stageChrome.gold, stageChrome.panelInset],
    [stageChrome.shell, stageChrome.gold],
    [stageChrome.soft, stageChrome.shell],
  ]) {
    const levels = [luminance(foreground!), luminance(background!)].sort((a, b) => b - a);
    expect((levels[0]! + 0.05) / (levels[1]! + 0.05)).toBeGreaterThanOrEqual(4.5);
  }
});

it('keeps the native launch surfaces aligned with the dark stage', () => {
  expect(expo.userInterfaceStyle).toBe('dark');
  expect(expo.backgroundColor).toBe(stageChrome.shell);
  expect(expo.ios.backgroundColor).toBe(stageChrome.shell);
  expect(expo.android.backgroundColor).toBe(stageChrome.shell);
  expect(expo.plugins).toContainEqual([
    'expo-splash-screen',
    expect.objectContaining({
      backgroundColor: stageChrome.shell,
      dark: expect.objectContaining({ backgroundColor: stageChrome.shell }),
    }),
  ]);
});
