/**
 * Rename sheet (V7 §9) helpers: what the sheet says for the quote the server sent. Pure, so it is unit tested. The
 * server decides price, currency, free changes and cooldown; the app only shows them and sends back what was shown.
 */

export interface RenameQuote {
  enabled: boolean;
  free: boolean;
  freeLeft: number;
  price: number;
  currency: 'coins' | 'gems';
  balance: number;
  resultingBalance: number;
  affordable: boolean;
  cooldownUntil: string | null;
  expiresAt: string;
  guestMustLink: boolean;
  nicknameMin: number;
  nicknameMax: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const int = (v: unknown, d = 0) => (Number.isSafeInteger(v) ? (v as number) : d);

/** Reads the server's quote defensively; a malformed quote reads as "not available" rather than free. */
export function parseRenameQuote(v: unknown): RenameQuote | null {
  if (
    !isObj(v) ||
    typeof v.enabled !== 'boolean' ||
    typeof v.free !== 'boolean' ||
    typeof v.expiresAt !== 'string' ||
    !Number.isFinite(Date.parse(v.expiresAt)) ||
    (v.currency !== 'coins' && v.currency !== 'gems') ||
    typeof v.price !== 'number' ||
    !Number.isSafeInteger(v.price) ||
    (v.enabled && !v.free ? v.price <= 0 : v.price !== 0)
  )
    return null;
  const currency = v.currency;
  return {
    enabled: v.enabled === true,
    free: v.free,
    freeLeft: Math.max(0, int(v.freeLeft)),
    price: Math.max(0, int(v.price)),
    currency,
    balance: int(v.balance),
    resultingBalance: int(v.resultingBalance),
    affordable: v.affordable === true,
    cooldownUntil: typeof v.cooldownUntil === 'string' ? v.cooldownUntil : null,
    expiresAt: v.expiresAt,
    guestMustLink: v.guestMustLink === true,
    nicknameMin: Math.max(1, int(v.nicknameMin, 2)),
    nicknameMax: Math.max(1, int(v.nicknameMax, 16)),
  };
}

export const currencyName = (c: 'coins' | 'gems') => (c === 'gems' ? '汪鑽' : '柯基幣');

/** Grapheme length, the way the server counts the nickname bounds. */
export function nameLength(t: string): number {
  const s = t.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl)
    return [...new Intl.Segmenter('zh-TW', { granularity: 'grapheme' }).segment(s)].length;
  return [...s].length;
}

/** A local check before sending (the server validates again); null when the name may be sent. */
export function localNameProblem(
  name: string,
  current: string | undefined,
  q: Pick<RenameQuote, 'nicknameMin' | 'nicknameMax'>,
): string | null {
  const n = nameLength(name);
  if (n === 0) return '請輸入新的暱稱。';
  if (n < q.nicknameMin || n > q.nicknameMax) return `暱稱需要 ${q.nicknameMin}–${q.nicknameMax} 個字。`;
  if (current !== undefined && name.normalize('NFKC').trim().replace(/\s+/gu, ' ') === current)
    return '新暱稱和現在的一樣，不會扣費。';
  return null;
}

export type RenameState =
  | { kind: 'free'; text: string; button: string }
  | { kind: 'paid'; text: string; button: string }
  | { kind: 'short'; text: string; button: string }
  | { kind: 'link'; text: string; button: string }
  | { kind: 'cooldown'; text: string; button: string }
  | { kind: 'unavailable'; text: string; button: string }
  | { kind: 'expired'; text: string; button: string };

/** What the sheet shows and what its main button does, for one quote. */
export function renameState(q: RenameQuote, now: number): RenameState {
  if (!q.enabled && !q.free)
    return { kind: 'unavailable', text: '免費改名已用完，付費改名目前還沒開放。', button: '知道了' };
  if (q.cooldownUntil && Date.parse(q.cooldownUntil) > now) {
    const t = new Date(q.cooldownUntil);
    return {
      kind: 'cooldown',
      text: `剛改過暱稱，${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')} 之後才能再改。`,
      button: '知道了',
    };
  }
  if (q.free)
    return {
      kind: 'free',
      text: q.freeLeft > 0 ? `這次改名免費（剩下 ${q.freeLeft} 次，包含本次）。` : '目前是免費改名活動期間。',
      button: '免費改名',
    };
  if (Date.parse(q.expiresAt) <= now)
    return { kind: 'expired', text: '改名報價已到期，請重新確認費用。', button: '更新報價' };
  const name = currencyName(q.currency);
  if (q.guestMustLink)
    return { kind: 'link', text: `改名需要 ${q.price} ${name}。綁定帳號後才能付費改名。`, button: '去綁定' };
  if (!q.affordable)
    return {
      kind: 'short',
      text: `${name}不足，改名需要 ${q.price} ${name}，你目前有 ${q.balance}。`,
      button: q.currency === 'gems' ? `購買${name}` : '知道了',
    };
  return { kind: 'paid', text: `改名需要 ${q.price} ${name}。`, button: `支付 ${q.price} ${name}並改名` };
}

/** The body of POST /v1/me/nickname: the name and, for a paid change, exactly what the sheet showed. */
export function renameRequest(name: string, q: RenameQuote) {
  return {
    nickname: name,
    ...(q.enabled && !q.free ? { expect: { price: q.price, currency: q.currency, expiresAt: q.expiresAt } } : {}),
  };
}

/** Replay the original request if a transport or server error cannot prove that it did not commit. */
export function shouldRetryRenameIntent(code: string | undefined, status: number | undefined): boolean {
  return status === undefined || status === 0 || status >= 500 || code === 'NETWORK' || code === 'CONFLICT';
}
