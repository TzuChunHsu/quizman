/**
 * An account the player deleted (ADR 0050): it is off at once and can be restored for 14 days by signing in to it. The
 * server refuses every other request of it and says until when. Pure, unit-tested in deleted-account.test.ts.
 */
export interface DeletedAccount {
  /** the end of the time to restore; null when the server did not say */
  until: number | null;
  restorable: boolean;
}

/** The deleted account behind a refused request; null for every other error. */
export function deletedAccount(e: unknown): DeletedAccount | null {
  const err = e as {
    code?: unknown;
    details?: { reason?: unknown; until?: unknown; restorable?: unknown } | null;
  } | null;
  if (err?.code !== 'UNAUTHORIZED' || err.details?.reason !== 'ACCOUNT_DELETED') return null;
  const until = typeof err.details.until === 'string' ? Date.parse(err.details.until) : NaN;
  if (Number.isNaN(until)) return { until: null, restorable: false };
  return { until, restorable: err.details.restorable === true };
}

const taipei = (at: number, o: Intl.DateTimeFormatOptions) =>
  new Date(at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'long', day: 'numeric', ...o });
/** 1月15日 04:26 */
const minute = (at: number) => taipei(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Why a sign-in ended on the welcome page although the account exists. */
export function deletedAccountText(a: DeletedAccount): string {
  if (a.until === null) return '這個帳號已經刪除。';
  if (a.restorable) return `${minute(a.until)} 前登入，就能恢復帳號。`;
  // the clean-up runs within the hour after that moment, so the day after is the first one that is sure
  return `這個帳號已經刪除。${taipei(a.until + 24 * 3_600_000, {})}起，可以用同一個登入方式重新開始。`;
}

export const RESTORE_ACCOUNT = {
  title: '恢復帳號？',
  body: (a: DeletedAccount) => (a.until === null ? '帳號停用中。' : `帳號停用中，${minute(a.until)} 會永久刪除。`),
  gain: '恢復後，進度、好友和收藏都會回來。',
  yes: '恢復帳號',
  no: '先不要',
} as const;

/** What the player reads before deleting. A guest cannot sign in again, so a guest account is gone at once. */
export const DELETE_ACCOUNT = {
  guest: ['帳號、暱稱、收藏與紀錄會被刪除，無法復原。交易紀錄依法保留去識別化資料。'],
  linked: ['帳號會馬上停用，14 天後永久刪除。交易紀錄依法保留去識別化資料。', '14 天內用同一個方式登入，就能恢復。'],
} as const;
