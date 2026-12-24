import { describe, expect, it } from 'vitest';
import { boardGreeting, compactCount, modeEntries, taipeiBoardDate } from './home.logic';

describe('home presentation', () => {
  it('formats the board date in Taipei time, not the device zone', () => {
    // 2026-12-10T16:30Z is already Friday 11 December in Taipei
    expect(taipeiBoardDate(Date.UTC(2026, 11, 10, 16, 30))).toBe('12 月 11 日 星期五');
    expect(taipeiBoardDate(Date.UTC(2026, 11, 10, 15, 59))).toBe('12 月 10 日 星期四');
  });
  it('greets by the Taipei hour, without school-day words', () => {
    expect(boardGreeting(Date.UTC(2026, 11, 10, 23))).toContain('早安'); // 07:00 Taipei
    expect(boardGreeting(Date.UTC(2026, 11, 11, 4))).toContain('午休'); // 12:00
    expect(boardGreeting(Date.UTC(2026, 11, 11, 8))).toContain('來比一場'); // 16:00
    expect(boardGreeting(Date.UTC(2026, 11, 11, 12))).toContain('打字題'); // 20:00 typing hint
    expect(boardGreeting(Date.UTC(2026, 11, 11, 13))).toContain('讓我考考你'); // 21:00
    expect(boardGreeting(Date.UTC(2026, 11, 11, 18))).toContain('還沒睡'); // 02:00
    for (let h = 0; h < 24; h++)
      expect(boardGreeting(Date.UTC(2026, 11, 11, h))).not.toMatch(/早自習|放學|晚自習|值日/);
    for (const h of [0, 4, 8, 13, 18]) expect(boardGreeting(Date.UTC(2026, 11, 11, h)).split('\n')).toHaveLength(2);
  });
  it('keeps the published order and always shows the three modes once', () => {
    expect(modeEntries(['ranked', 'classic', 'shop', 'room']).map((m) => m.key)).toEqual(['ranked', 'room', 'topics']);
    expect(modeEntries(['topics', 'topics', 'constructor']).map((m) => m.key)).toEqual(['topics', 'ranked', 'room']);
    expect(modeEntries(undefined).map((m) => m.key)).toEqual(['topics', 'ranked', 'room']);
  });
  it('formats counters for a small HUD', () => {
    expect(compactCount(9999)).toBe('9,999');
    expect(compactCount(123_456)).toBe('123,456');
    expect(compactCount(1_234_567)).toBe('123.4萬');
    expect(compactCount(250_000_000)).toBe('2.5億');
  });
});
