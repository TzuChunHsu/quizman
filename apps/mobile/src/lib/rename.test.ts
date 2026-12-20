import { describe, expect, it } from 'vitest';
import { renameState, type RenameQuote } from './rename.logic';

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
