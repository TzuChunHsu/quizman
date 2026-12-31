import { describe, expect, it } from 'vitest';
import { EXISTING_ACCOUNT, linkOutcome, parseAuthCallback, parseSavedGuest } from './account-link.logic';

describe('linking a guest to an OAuth account (Owner guest rule 4, 2026-12-11)', () => {
  it('reads the code or the error from the query string or the fragment', () => {
    expect(parseAuthCallback('quizman://auth-callback?code=abc')).toEqual({
      code: 'abc',
      errorCode: null,
      errorDescription: null,
    });
    const q = parseAuthCallback(
      'quizman://auth-callback?error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked+to+another+user',
    );
    expect(q.errorCode).toBe('identity_already_exists');
    expect(q.errorDescription).toBe('Identity is already linked to another user');
    expect(parseAuthCallback('quizman://auth-callback#error_code=identity_already_exists').errorCode).toBe(
      'identity_already_exists',
    );
  });

  it('turns an existing identity into a choice, never into a merge or an error', () => {
    expect(linkOutcome(parseAuthCallback('x://cb?error_code=identity_already_exists'))).toEqual({
      kind: 'identity_exists',
    });
    expect(
      linkOutcome(parseAuthCallback('x://cb?error_description=Identity+is+already+linked+to+another+user')),
    ).toEqual({ kind: 'identity_exists' });
    // a provider account whose email address is already on an account bound by email code
    expect(linkOutcome(parseAuthCallback('x://cb?error_code=email_exists&error_description=taken'))).toEqual({
      kind: 'identity_exists',
    });
    expect(linkOutcome(parseAuthCallback('x://cb?code=c1'))).toEqual({ kind: 'linked', code: 'c1' });
    expect(linkOutcome(parseAuthCallback('x://cb?error_code=bad_oauth_state'))).toEqual({
      kind: 'error',
      message: 'bad_oauth_state',
    });
    expect(linkOutcome(parseAuthCallback('x://cb'))).toEqual({ kind: 'cancelled' });
  });

  it('only trusts a complete saved guest session', () => {
    expect(parseSavedGuest(JSON.stringify({ userId: 'u', refreshToken: 'r', savedAt: 1 }))).toEqual({
      userId: 'u',
      refreshToken: 'r',
      savedAt: 1,
    });
    expect(parseSavedGuest(null)).toBeNull();
    expect(parseSavedGuest('not json')).toBeNull();
    expect(parseSavedGuest(JSON.stringify({ userId: 'u', savedAt: 1 }))).toBeNull();
    expect(parseSavedGuest(JSON.stringify({ userId: '', refreshToken: 'r', savedAt: 1 }))).toBeNull();
  });

  it('tells the player nothing is merged or deleted before they confirm', () => {
    expect(EXISTING_ACCOUNT.body).toContain('不會自動合併');
    expect(EXISTING_ACCOUNT.body).toContain('不會刪除');
    expect(EXISTING_ACCOUNT.confirmBody).toContain('保存在這台裝置上');
    expect(EXISTING_ACCOUNT.title('google')).toBe('這個 Google 帳號已經有自己的進度');
    expect(EXISTING_ACCOUNT.title('email')).toBe('這個 Email 已經有自己的進度');
  });
});
