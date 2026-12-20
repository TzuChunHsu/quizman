import { describe, expect, it } from 'vitest';
import {
  parseRenameQuote,
  renameRequest,
  renameState,
  shouldRetryRenameIntent,
  type RenameQuote,
} from './rename.logic';

const quote: RenameQuote = {
  enabled: false,
  free: false,
  freeLeft: 0,
  price: 0,
  currency: 'gems',
  balance: 0,
  resultingBalance: 0,
  affordable: false,
  cooldownUntil: null,
  expiresAt: '2026-12-21T00:00:00Z',
  guestMustLink: false,
  nicknameMin: 2,
  nicknameMax: 16,
};

describe('nickname quote', () => {
  it('shows that paid repeats are unavailable when the server gate is off', () => {
    expect(renameState(quote, 0)).toMatchObject({ kind: 'unavailable' });
  });
  it('keeps the first free change and a direct purchase path without tickets', () => {
    expect(renameState({ ...quote, free: true, freeLeft: 1, affordable: true }, 0)).toMatchObject({ kind: 'free' });
    expect(renameState({ ...quote, enabled: true, price: 90 }, 0)).toMatchObject({ kind: 'short', button: '購買汪鑽' });
  });
});

describe('汪鑽 rename confirmation', () => {
  const paid = { ...quote, enabled: true, price: 30, balance: 50, resultingBalance: 20, affordable: true };
  it('confirms exactly the published amount and currency, never a locally chosen price', () => {
    expect(renameState(paid, 0)).toMatchObject({ kind: 'paid', button: '支付 30 汪鑽並改名' });
    expect(renameRequest('競技柯基', paid)).toEqual({
      nickname: '競技柯基',
      expect: { price: 30, currency: 'gems', expiresAt: quote.expiresAt },
    });
  });
  it('rejects a malformed currency, nonpositive paid charge, and invalid expiry before confirmation', () => {
    expect(parseRenameQuote({ ...paid, currency: 'credits' })).toBeNull();
    expect(parseRenameQuote({ ...paid, price: 0 })).toBeNull();
    expect(parseRenameQuote({ ...paid, expiresAt: 'bad' })).toBeNull();
    expect(parseRenameQuote(paid)).toEqual(paid);
  });
  it('requires a new quote instead of submitting an expired one', () => {
    expect(renameState(paid, Date.parse(quote.expiresAt) + 1)).toMatchObject({ kind: 'expired' });
  });
  it('keeps the exact original intent on an unknown result but clears definitive rejections', () => {
    expect(shouldRetryRenameIntent('NETWORK', 0)).toBe(true);
    expect(shouldRetryRenameIntent('CONFLICT', 409)).toBe(true);
    expect(shouldRetryRenameIntent('INTERNAL', 500)).toBe(true);
    expect(shouldRetryRenameIntent('QUOTE_EXPIRED', 409)).toBe(false);
    expect(shouldRetryRenameIntent('PRICE_CHANGED', 409)).toBe(false);
    expect(shouldRetryRenameIntent('GUEST_NOT_ALLOWED', 403)).toBe(false);
  });
});
