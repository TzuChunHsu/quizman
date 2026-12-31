import { describe, expect, it } from 'vitest';
import { climaxTenthsAt, multiplierLabel, rematchLabel, resultStamp, xpFraction } from './campus.logic';
import { FALLBACK_DISPLAY, mergeDisplayConfig, scheduleText } from './remote-config.logic';

describe('report card stamp', () => {
  it('uses real stars for topic runs', () => {
    expect(resultStamp({ isTopic: true, stars: 3 })).toBe('無懈可擊');
    expect(resultStamp({ isTopic: true, stars: 2 })).toBe('表現亮眼');
    expect(resultStamp({ isTopic: true, stars: 1 })).toBe('穩穩過關');
    expect(resultStamp({ isTopic: true, stars: 0 })).toBe('再接再厲');
    expect(resultStamp({ isTopic: true, stars: null })).toBe('再接再厲');
  });
  it('uses cleared levels for classic runs, never a made-up grade', () => {
    expect(resultStamp({ isTopic: false, levelsCleared: 4 })).toBe('過 4 關');
    expect(resultStamp({ isTopic: false, levelsCleared: 0 })).toBe('完賽');
    expect(resultStamp({ isTopic: false })).toBe('完賽');
  });
});

describe('fever and multiplier display', () => {
  it('labels only real multipliers', () => {
    expect(multiplierLabel(10)).toBeNull();
    expect(multiplierLabel(null)).toBeNull();
    expect(multiplierLabel(15)).toBe('×1.5');
    expect(multiplierLabel(20)).toBe('×2');
  });
  it('reads the climax table from the end of the match', () => {
    const climax = [15, 20]; // second-to-last ×1.5, last ×2
    expect([0, 7, 8, 9].map((i) => climaxTenthsAt(climax, 10, i))).toEqual([10, 10, 15, 20]);
    expect(climaxTenthsAt([], 10, 9)).toBe(10);
  });
});

describe('play again (§19.5)', () => {
  it('always shows the real cost and the balance left', () => {
    expect(rematchLabel('靈感', 1, 4)).toBe('再來一局（靈感 ×1，現有 4）');
    expect(rematchLabel('靈感', 2, null)).toBe('再來一局（靈感 ×2）');
  });
});

describe('xp bar', () => {
  it('is the server projection, clamped to 0–1', () => {
    expect(xpFraction(50, 200)).toBe(0.25);
    expect(xpFraction(250, 200)).toBe(1);
    expect(xpFraction(10, 0)).toBe(0);
    expect(xpFraction(0, null)).toBe(1); // max level
  });
});

describe('ranked opening hours (ranked.schedule)', () => {
  it('is open all day unless a release says otherwise (Owner 2026-12-31)', () => {
    const d = mergeDisplayConfig(undefined);
    expect(scheduleText(d.rankedSchedule.MULTIPLE_CHOICE)).toBe('全天開放');
    expect(scheduleText(d.rankedSchedule.TEXT_ENTRY)).toBe('全天開放');
    expect(scheduleText({ alwaysOpen: false, windows: [{ start: '20:00', end: '23:00' }] })).toBe(
      '每日 20:00–23:00（台灣時間）',
    );
  });
  it('applies a well-formed published schedule and rejects a malformed one', () => {
    const d = mergeDisplayConfig({
      ranked: {
        schedule: {
          MULTIPLE_CHOICE: { alwaysOpen: false, windows: [] },
          TEXT_ENTRY: { alwaysOpen: false, windows: [{ start: '25:00', end: '23:00' }] },
        },
      },
    });
    expect(scheduleText(d.rankedSchedule.MULTIPLE_CHOICE)).toBe('暫停開放');
    expect(d.rankedSchedule.TEXT_ENTRY).toEqual(FALLBACK_DISPLAY.rankedSchedule.TEXT_ENTRY);
  });
  it('ignores an out-of-range sticker grid width', () => {
    expect(mergeDisplayConfig({ ui: { stickerGridPerRow: 4 } }).ui.stickerGridPerRow).toBe(10);
    expect(mergeDisplayConfig({ ui: { stickerGridPerRow: 12.5 } }).ui.stickerGridPerRow).toBe(10);
    expect(mergeDisplayConfig({ ui: { stickerGridPerRow: 12 } }).ui.stickerGridPerRow).toBe(12);
  });
});

it('honours both switches for friend rooms while retaining legacy support', () => {
  expect(mergeDisplayConfig({}).roomsEnabled).toBe(true);
  expect(mergeDisplayConfig({ flags: { rooms: false } }).roomsEnabled).toBe(false);
  expect(mergeDisplayConfig({ modeEnabled: { ROOM: false } }).roomsEnabled).toBe(false);
});

it('shows the published rival terms only on enabled tracks', () => {
  const rivals = { MULTIPLE_CHOICE: true, TEXT_ENTRY: false, ranked: true };
  expect(
    mergeDisplayConfig({ rivals: { MULTIPLE_CHOICE: true, daily: 0, season: 100, elo: 50, ceiling: 1499 } }).rivals,
  ).toBeUndefined();
  expect(mergeDisplayConfig({ rivals }).rivals).toEqual(rivals);
  expect(mergeDisplayConfig({ rivals: { MULTIPLE_CHOICE: true } }).rivals).toBeUndefined();
  expect(mergeDisplayConfig({}).rivals).toBeUndefined();
});
