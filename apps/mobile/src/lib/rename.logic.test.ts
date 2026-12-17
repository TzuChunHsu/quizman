import { describe, expect, it } from 'vitest';
import { localNameProblem, parseRenameQuote, renameRequest, renameState, type RenameQuote } from './rename.logic';

const base: RenameQuote = {
  enabled: true,
  free: false,
  freeLeft: 0,
  price: 30,
  currency: 'gems',
  balance: 50,
  resultingBalance: 20,
  affordable: true,
  cooldownUntil: null,
  expiresAt: '2026-12-17T10:05:00.000Z',
  guestMustLink: false,
  nicknameMin: 2,
  nicknameMax: 12,
};
const NOW = Date.parse('2026-12-17T10:00:00.000Z');

describe('rename sheet', () => {
  it('the first change is free and sends no price', () => {
    const q = { ...base, free: true, freeLeft: 1, price: 0 };
    expect(renameState(q, NOW)).toMatchObject({ kind: 'free', button: '免費改名' });
    expect(renameRequest('新名字', q)).toEqual({ nickname: '新名字' });
  });
  it('a paid change shows the price and sends exactly what was shown', () => {
    expect(renameState(base, NOW)).toMatchObject({ kind: 'paid' });
    expect(renameRequest('新名字', base)).toEqual({
      nickname: '新名字',
      expect: { price: 30, currency: 'gems', expiresAt: base.expiresAt },
    });
  });
  it('not enough gems offers the buy option, guests must link, a cooldown blocks', () => {
    expect(renameState({ ...base, affordable: false, balance: 5 }, NOW)).toMatchObject({
      kind: 'short',
      button: '購買汪鑽',
    });
    expect(renameState({ ...base, guestMustLink: true }, NOW).kind).toBe('link');
    expect(renameState({ ...base, cooldownUntil: '2026-12-18T00:00:00.000Z' }, NOW).kind).toBe('cooldown');
  });
  it('a no-op or out-of-range name is caught before sending', () => {
    expect(localNameProblem('小明', '小明', base)).toMatch(/一樣/);
    expect(localNameProblem('a', '小明', base)).toMatch(/2–12/);
    expect(localNameProblem('小華', '小明', base)).toBeNull();
  });
  it('a malformed quote is not treated as free', () => {
    expect(parseRenameQuote({ price: 0 })).toBeNull();
    expect(parseRenameQuote({ ...base, currency: 'other' })?.currency).toBe('gems');
  });
});
