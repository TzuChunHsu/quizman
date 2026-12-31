/**
 * Signing in to an account the player deleted (ADR 0050): the server refuses it and says from when the same sign-in
 * method starts a new account. Pure, unit-tested in deleted-account.test.ts.
 */
export function deletedAccountText(e: unknown): string | null {
  const err = e as { code?: unknown; details?: { reason?: unknown; until?: unknown } | null } | null;
  if (err?.code !== 'UNAUTHORIZED' || err.details?.reason !== 'ACCOUNT_DELETED') return null;
  const until = typeof err.details.until === 'string' ? Date.parse(err.details.until) : NaN;
  if (Number.isNaN(until)) return '這個帳號已經刪除。';
  // the clean-up runs within the hour after that moment, so the day after is the first one that is sure
  const day = new Date(until + 24 * 3_600_000).toLocaleDateString('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'long',
    day: 'numeric',
  });
  return `這個帳號已經刪除。${day}起，可以用同一個登入方式重新開始。`;
}

export const DELETE_ACCOUNT = {
  body: '帳號、暱稱、收藏與紀錄會被刪除，無法復原。交易紀錄依法保留去識別化資料。',
  login: '登入資料會在 14 天後刪除，在那之前不能用同一個登入方式重新開始。',
} as const;
