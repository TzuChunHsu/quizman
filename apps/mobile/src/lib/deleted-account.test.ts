import { describe, expect, it } from 'vitest';
import { deletedAccount, deletedAccountText, RESTORE_ACCOUNT } from './deleted-account.logic';

const refusal = (details: unknown, code = 'UNAUTHORIZED') => Object.assign(new Error('refused'), { code, details });
const UNTIL = '2027-01-14T20:26:00.000Z';

describe('an account the player deleted', () => {
  it('can be restored until the minute the server names, in Taipei time', () => {
    const a = deletedAccount(refusal({ reason: 'ACCOUNT_DELETED', until: UNTIL, restorable: true }))!;
    expect(a).toEqual({ until: Date.parse(UNTIL), restorable: true });
    expect(RESTORE_ACCOUNT.body(a)).toBe('帳號停用中，1月15日 04:26 會永久刪除。');
    expect(deletedAccountText(a)).toBe('1月15日 04:26 前登入，就能恢復帳號。');
  });

  it('is only gone when that time is over, for a guest, or when an older server does not offer it', () => {
    for (const restorable of [false, undefined, 'yes']) {
      const a = deletedAccount(refusal({ reason: 'ACCOUNT_DELETED', until: UNTIL, restorable }))!;
      expect(a.restorable).toBe(false);
      expect(deletedAccountText(a)).toBe('這個帳號已經刪除。1月16日起，可以用同一個登入方式重新開始。');
    }
  });

  it('still says so when the server names no date', () => {
    for (const until of [undefined, 'soon']) {
      const a = deletedAccount(refusal({ reason: 'ACCOUNT_DELETED', until, restorable: true }))!;
      expect(a).toEqual({ until: null, restorable: false });
      expect(deletedAccountText(a)).toBe('這個帳號已經刪除。');
    }
  });

  it('leaves every other failure alone', () => {
    expect(deletedAccount(refusal(null))).toBeNull();
    expect(deletedAccount(refusal({ reason: 'ACCOUNT_DELETED' }, 'FORBIDDEN'))).toBeNull();
    expect(deletedAccount(new Error('offline'))).toBeNull();
    expect(deletedAccount(null)).toBeNull();
  });
});
