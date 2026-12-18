/**
 * Custom redemption codes (ADR 0027). The server decides everything: whether codes are open, which codes are valid
 * and what they give. The app only tidies what the player typed, keeps one Idempotency-Key per code across retries,
 * and says in plain words why a code was not accepted.
 */

/** Same rule as the server: letters and digits, spaces and dashes ignored, upper-cased, 8–32 long. */
export function normalizeRedeemInput(raw: string): string {
  return raw
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 32);
}

export function isRedeemCodeShaped(code: string): boolean {
  return /^[A-Z0-9]{8,32}$/.test(code);
}

/** Groups of four for reading back before confirming (ABCD EFGH J…); never sent this way. */
export function groupedCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1 ');
}

/** Android always shows the entry; iOS only while flags.customRedeemIos is on (docs/REDEMPTION.md). */
export function redeemEntryVisible(o: {
  enabled: boolean;
  iosEnabled: boolean;
  platform: string;
  isGuest: boolean;
}): boolean {
  const platformOk = o.platform === 'android' || (o.platform === 'ios' && o.iosEnabled);
  return o.enabled && platformOk && !o.isGuest;
}

const REJECTION_TEXT: Record<string, string> = {
  INVALID: '這組兌換碼不正確，請再檢查一次。',
  NOT_STARTED: '這個兌換活動還沒開始。',
  ENDED: '這個兌換活動已經結束。',
  PAUSED: '這個兌換活動暫停中，請稍後再試。',
  EXHAUSTED: '這組兌換碼已經兌換完了。',
  ALREADY_REDEEMED: '你已經兌換過這組兌換碼了。',
  NOT_ELIGIBLE: '這組兌換碼不適用於你的帳號。',
};

/** Text for a failed redemption: the server's reason first, then the generic error text. */
export function redeemErrorText(code: string, details: unknown, fallback: string): string {
  const reason = details && typeof details === 'object' ? (details as { reason?: unknown }).reason : undefined;
  if (typeof reason === 'string' && REJECTION_TEXT[reason]) return REJECTION_TEXT[reason];
  if (code === 'RATE_LIMITED') return '輸入錯誤太多次了，請過 15 分鐘再試。';
  if (code === 'GUEST_NOT_ALLOWED') return '綁定帳號後才能兌換。';
  if (code === 'FEATURE_UNAVAILABLE' || code === 'MODE_DISABLED') return '目前沒有開放兌換。';
  return fallback;
}

export interface RedeemResult {
  redemptionId: string;
  title: string;
  coins: number;
  credits: { toFree: number; toReserve: number; pending: number };
  redeemedAt: string;
  /** V8 汪鑽; absent when the code gives none */
  gems?: number;
  /** V7 cosmetics granted with the code; owned ones are reported, never granted twice */
  items?: { granted: string[]; duplicates: string[]; skipped: string[] };
}

/** "兌換成功：新年禮，得到 100 柯基幣、2 靈感（1 靈感已存進待領取）". */
export function redeemSuccessText(
  r: RedeemResult,
  names: { coins: string; play_credit: string; gems?: string },
): string {
  const credits = r.credits.toFree + r.credits.toReserve + r.credits.pending;
  const parts = [
    r.coins > 0 ? `${r.coins} ${names.coins}` : null,
    credits > 0 ? `${credits} ${names.play_credit}` : null,
    (r.gems ?? 0) > 0 ? `${r.gems} ${names.gems ?? '汪鑽'}` : null,
  ]
    .filter(Boolean)
    .join('、');
  const pending = r.credits.pending > 0 ? `（${r.credits.pending} ${names.play_credit}已存進待領取）` : '';
  const items = r.items?.granted.length ? `${parts ? '、' : ''}${r.items.granted.length} 個造型` : '';
  const owned = r.items?.duplicates.length ? `（${r.items.duplicates.length} 個造型你已經有了，不會重複發）` : '';
  return `兌換成功：${r.title}，得到 ${parts}${items}${pending}${owned}。`;
}

/** One key per normalised code: a retry of the same code reuses it, a different code gets a new one. */
export class RedeemKeys {
  private keys = new Map<string, string>();
  constructor(private readonly make: () => string) {}
  keyFor(code: string): string {
    let k = this.keys.get(code);
    if (!k) {
      k = this.make();
      this.keys.set(code, k);
    }
    return k;
  }
  /** after an answer from the server (accepted or refused), the next try of that code is a new request */
  settle(code: string) {
    this.keys.delete(code);
  }
  clear() {
    this.keys.clear();
  }
}
