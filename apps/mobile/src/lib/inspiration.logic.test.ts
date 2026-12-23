import { describe, expect, it } from 'vitest';
import { exchangeRoom, inspirationState, quickPicks } from './inspiration.logic';

describe('inspiration recovery display', () => {
  it('preserves the actual 16 credits and treats 10 as a recovery threshold, not a hard cap', () => {
    expect(inspirationState(16, 10, null, 0)).toEqual({ fill: 100, status: 'surplus', nextMs: null });
  });
  it('shows the time to the server-projected next credit', () => {
    expect(inspirationState(3, 10, '2026-01-01T00:00:03.000Z', Date.parse('2026-01-01'))).toEqual({
      fill: 30,
      status: 'recovering',
      nextMs: 3000,
    });
  });
  it('never claims a credit before the server projection updates', () => {
    expect(inspirationState(9, 10, '2026-01-01T00:00:00.000Z', Date.parse('2026-01-01'))).toEqual({
      fill: 90,
      status: 'waiting',
      nextMs: null,
    });
  });
  it('distinguishes exactly full and unavailable recovery', () => {
    expect(inspirationState(10, 10, null, 0).status).toBe('full');
    expect(inspirationState(3, 10, null, 0).status).toBe('waiting');
  });
});
describe('taking an exchange several times', () => {
  const offer = { price: 5, credits: 1, perDay: 30, leftToday: 30 };
  it('stops at the daily limit, the reserve and the wallet, whichever is lowest', () => {
    expect(exchangeRoom(offer, { reserve: 0, reserveCap: 50 }, 1000)).toBe(30);
    expect(exchangeRoom(offer, { reserve: 45, reserveCap: 50 }, 1000)).toBe(5);
    expect(exchangeRoom(offer, { reserve: 0, reserveCap: 50 }, 23)).toBe(4);
    expect(exchangeRoom({ ...offer, leftToday: 0 }, { reserve: 0, reserveCap: 50 }, 1000)).toBe(0);
  });
  it('offers 1, 5, 10 and the most without repeats', () => {
    expect(quickPicks(30)).toEqual([1, 5, 10, 30]);
    expect(quickPicks(5)).toEqual([1, 5]);
    expect(quickPicks(0)).toEqual([]);
  });
});
