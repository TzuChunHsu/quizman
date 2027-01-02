/** Input cleaning and wording of the email code sign-in (ADR 0051). Pure, unit-tested in email-auth.test.ts. */
export const EMAIL_CODE_LENGTH = 6;
export const completeCode = (code: string) => code.length === EMAIL_CODE_LENGTH && /^\d+$/.test(code);
/** Supabase Auth sends at most one mail a minute to a player. */
export const RESEND_SECONDS = 60;

/** Full-width characters from a Chinese keyboard become plain ones; Supabase stores addresses in lower case. */
export function normalizeEmail(raw: string): string {
  return raw.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

/** Catches slips before a mail is sent; the server decides what a valid address is. */
export function isEmailShaped(email: string): boolean {
  return email.length <= 254 && /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(email);
}

export function normalizeCode(raw: string): string {
  const digits = raw.normalize('NFKC').replace(/\D/g, '');
  return digits.length > EMAIL_CODE_LENGTH ? '' : digits;
}

/** Seconds until the server sends another mail, from its refusal; null when the refusal is about something else. */
export function waitSeconds(e: unknown): number | null {
  const err = e as { code?: unknown; message?: unknown } | null;
  if (err?.code !== 'over_email_send_rate_limit') return null;
  const m = typeof err.message === 'string' ? /after (\d+) seconds?/.exec(err.message) : null;
  return m ? Math.min(Number(m[1]), RESEND_SECONDS) : null;
}

const ERRORS: Record<string, string> = {
  validation_failed: '這個 Email 好像打錯了，再檢查一次。',
  email_address_invalid: '這個 Email 好像打錯了，再檢查一次。',
  // Supabase Auth gives one answer for a wrong code and an old one
  otp_expired: '驗證碼不對，或已經過期了。',
  over_email_send_rate_limit: '現在寄不出驗證碼，請過一會兒再試。',
  over_request_rate_limit: '試太多次了，請過一會兒再試。',
  user_banned: '這個帳號目前不能登入。',
};

export function emailErrorText(e: unknown): string {
  const err = e as { code?: unknown; name?: unknown; status?: unknown } | null;
  if (err?.name === 'AuthBusyError') return (e as Error).message;
  // status 0: no answer at all; a 5xx answer has the same name and is the server's trouble
  if (err?.name === 'AuthRetryableFetchError' && !err.status) return '連不上網路，請再試一次。';
  return (typeof err?.code === 'string' && ERRORS[err.code]) || '現在沒辦法用 Email 登入，請稍後再試。';
}

export const EMAIL_FORM = {
  signIn: '用 Email 登入',
  link: '綁定 Email',
  switch: '登入這個 Email 的帳號',
  placeholder: '你的 Email',
  send: '寄驗證碼',
  sendIn: (s: number) => `${s} 秒後可以再寄`,
  codeTitle: `輸入 ${EMAIL_CODE_LENGTH} 位數驗證碼`,
  sentTo: (email: string) => `已寄到 ${email}`,
  codeLabel: `${EMAIL_CODE_LENGTH} 位數驗證碼`,
  confirm: '確認',
  resend: '重新寄送',
  spam: '沒收到的話，看看垃圾郵件。',
  otherEmail: '換一個 Email',
  back: '返回',
} as const;
