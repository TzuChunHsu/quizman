import { describe, expect, it } from 'vitest';
import {
  accountIdentities,
  addableProviders,
  AuthBusyError,
  canUnlink,
  createExclusive,
  isAppleCancel,
  isIdentityExists,
  maskEmail,
  toHex,
} from './auth-flow.logic';

describe('auth flow helpers (docs/AUTH_VERIFICATION.md)', () => {
  it('treats only the Apple cancel codes as a cancel', () => {
    expect(isAppleCancel({ code: 'ERR_REQUEST_CANCELED' })).toBe(true);
    expect(isAppleCancel({ code: 'ERR_CANCELED' })).toBe(true);
    expect(isAppleCancel({ code: 'ERR_REQUEST_FAILED' })).toBe(false);
    expect(isAppleCancel(null)).toBe(false);
  });

  it('recognises an identity that belongs to another account', () => {
    expect(isIdentityExists({ code: 'identity_already_exists' })).toBe(true);
    expect(isIdentityExists({ message: 'Identity is already linked to another user' })).toBe(true);
    // the provider's email address is on an account bound by email code
    expect(isIdentityExists({ code: 'email_exists' })).toBe(true);
    expect(isIdentityExists({ code: 'invalid_credentials', message: 'Invalid nonce' })).toBe(false);
  });

  it('encodes nonce bytes as lower-case hex', () => {
    expect(toHex(new Uint8Array([0, 15, 16, 255]))).toBe('000f10ff');
  });

  it('runs one auth flow at a time and refuses a second start', async () => {
    const ex = createExclusive();
    let release!: () => void;
    const first = ex.run(() => new Promise<string>((r) => (release = () => r('done'))));
    expect(ex.busy).toBe(true);
    await expect(ex.run(async () => 'second')).rejects.toBeInstanceOf(AuthBusyError);
    release();
    await expect(first).resolves.toBe('done');
    expect(ex.busy).toBe(false);
    // a failed flow frees the lock too
    await expect(ex.run(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(ex.run(async () => 'again')).resolves.toBe('again');
  });

  it('lists only the supported sign-in methods and allows unlinking while another remains', () => {
    const rows = accountIdentities([
      {
        identity_id: 'a',
        provider: 'apple',
        created_at: '2026-12-01',
        identity_data: { email: 'x@privaterelay.appleid.com' },
      },
      { identity_id: 'p', provider: 'phone' },
    ]);
    expect(rows).toEqual([
      { identityId: 'a', provider: 'apple', email: 'x@privaterelay.appleid.com', linkedAt: '2026-12-01' },
    ]);
    expect(canUnlink(rows, rows[0]!)).toBe(false);
    const two = [...rows, { identityId: 'g', provider: 'google' as const, email: null, linkedAt: null }];
    expect(canUnlink(two, two[0]!)).toBe(true);
    expect(addableProviders(['apple', 'google', 'facebook'], two)).toEqual(['facebook']);
  });

  it('counts an email address as a sign-in method that stays', () => {
    const rows = accountIdentities([
      { identity_id: 'e', provider: 'email', identity_data: { email: 'dana@example.com' } },
      { identity_id: 'g', provider: 'google', identity_data: { email: 'dana@example.com' } },
    ]);
    expect(rows.map((r) => r.provider)).toEqual(['email', 'google']);
    expect(canUnlink(rows, rows[0]!)).toBe(false);
    expect(canUnlink(rows, rows[1]!)).toBe(true);
  });

  it('masks emails on screen', () => {
    expect(maskEmail('dana@gmail.com')).toBe('d***@gmail.com');
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail('broken')).toBeNull();
  });
});
