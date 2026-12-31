import { describe, expect, it } from 'vitest';
import { deletedAccountText } from './deleted-account.logic';

const refusal = (details: unknown, code = 'UNAUTHORIZED') => Object.assign(new Error('x'), { code, details });

describe('signing in to a deleted account (ADR 0050)', () => {
  it('names the first Taipei day on which a new account is sure to work', () => {
    // 2027-01-14 20:00 UTC is already the 15th in Taipei
    expect(deletedAccountText(refusal({ reason: 'ACCOUNT_DELETED', until: '2027-01-14T20:00:00.000Z' }))).toBe(
      '這個帳號已經刪除。1月16日起，可以用同一個登入方式重新開始。',
    );
  });

  it('still says what happened without a usable date', () => {
    expect(deletedAccountText(refusal({ reason: 'ACCOUNT_DELETED' }))).toBe('這個帳號已經刪除。');
    expect(deletedAccountText(refusal({ reason: 'ACCOUNT_DELETED', until: 'soon' }))).toBe('這個帳號已經刪除。');
  });

  it('leaves every other refusal alone', () => {
    expect(deletedAccountText(refusal(null))).toBeNull();
    expect(deletedAccountText(refusal({ reason: 'ACCOUNT_DELETED' }, 'FORBIDDEN'))).toBeNull();
    expect(deletedAccountText(new Error('offline'))).toBeNull();
    expect(deletedAccountText(null)).toBeNull();
  });
});
