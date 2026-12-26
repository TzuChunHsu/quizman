import { describe, expect, it } from 'vitest';
import { splitHomeWallet, stackShopWallet, compactCount, modeEntries, taipeiBoardDate } from './home.logic';

describe('home presentation', () => {
  it('formats the board date in Taipei time, not the device zone', () => {
    // 2026-12-10T16:30Z is already Friday 11 December in Taipei
    expect(taipeiBoardDate(Date.UTC(2026, 11, 10, 16, 30))).toBe('12 月 11 日 星期五');
    expect(taipeiBoardDate(Date.UTC(2026, 11, 10, 15, 59))).toBe('12 月 10 日 星期四');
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

it('gives the wallet its own row on small screens or for longer balances', () => {
  expect(stackShopWallet(320, 1, 286, 0)).toBe(true);
  for (const w of [360, 375, 390, 430]) expect(stackShopWallet(w, 1, 286, 0)).toBe(false);
  expect(stackShopWallet(390, 1, 0, 999999)).toBe(true);
  expect(stackShopWallet(390, 1.3, 10, 0)).toBe(true);
});

it('separates home credits from long balances on compact or scaled displays', () => {
  expect(splitHomeWallet(320, 1, ['20', '286', '0'])).toBe(false);
  expect(splitHomeWallet(320, 1, ['20', '999,999', '123.4萬'])).toBe(true);
  expect(splitHomeWallet(320, 1.3, ['20', '286', '120'])).toBe(true);
  expect(splitHomeWallet(320, 1, ['999,999', '123.4萬'])).toBe(false);
});
