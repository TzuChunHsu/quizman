/**
 * Official mailbox view logic (NEW-MAIL-05). The server decides what each player can see and claim; this file only
 * words it. Dates are Taipei time like the rest of the game.
 */
export type MailKind = 'NOTICE' | 'EVENT_REWARD' | 'MAINTENANCE_COMPENSATION';

export interface MailItem {
  mailId: string;
  kind: MailKind;
  title: string;
  body: string;
  attachments: {
    coins: number;
    credits: number;
    /** V8 汪鑽; absent when the mail has none */
    gems?: number;
    items?: { itemId: string; name: string; type: string }[];
  };
  sentAt: string;
  expiresAt: string | null;
  read: boolean;
  claimed: boolean;
  claimable: boolean;
}

export interface MailList {
  items: MailItem[];
  unread: number;
  claimable: number;
}

export interface ClaimAllResult {
  claimed: { items?: { granted: string[] } }[];
  failed: { mailId: string; code: string }[];
  totals: { coins: number; credits: number; gems?: number };
}

export const KIND_LABEL: Record<MailKind, string> = {
  NOTICE: '官方通知',
  EVENT_REWARD: '活動獎勵',
  MAINTENANCE_COMPENSATION: '維護補償',
};

const DAY = 86_400_000;

/** "12/11" in Taipei, or "今天" / "昨天" for the last two Taipei days. */
export function sentText(iso: string, nowMs: number): string {
  const day = (ms: number) => Math.floor((ms + 8 * 3_600_000) / DAY);
  const diff = day(nowMs) - day(Date.parse(iso));
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  const d = new Date(Date.parse(iso) + 8 * 3_600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** Only for rewards still waiting to be claimed: how long is left, or null when there is no deadline worth showing. */
export function expiryText(m: Pick<MailItem, 'expiresAt' | 'claimable'>, nowMs: number): string | null {
  if (!m.expiresAt || !m.claimable) return null;
  const left = Date.parse(m.expiresAt) - nowMs;
  if (left <= 0) return '已過期';
  if (left < 3_600_000) return '1 小時內到期';
  if (left < DAY) return `${Math.ceil(left / 3_600_000)} 小時後到期`;
  if (left <= 7 * DAY) return `${Math.ceil(left / DAY)} 天後到期`;
  return null;
}

/** Resource names from config; gems fall back to the product name when an older config has none. */
export type ResourceNames = { coins: string; play_credit: string; gems?: string };
export const gemName = (n: ResourceNames) => n.gems ?? '汪鑽';

/** Attachment chips, in resource names from config. */
export function attachmentParts(
  a: MailItem['attachments'],
  names: ResourceNames,
): { kind: 'coins' | 'play_credit' | 'gems' | 'item'; text: string }[] {
  const out: { kind: 'coins' | 'play_credit' | 'gems' | 'item'; text: string }[] = [];
  if (a.coins > 0) out.push({ kind: 'coins', text: `${names.coins} ×${a.coins.toLocaleString('zh-TW')}` });
  if (a.credits > 0) out.push({ kind: 'play_credit', text: `${names.play_credit} ×${a.credits}` });
  if ((a.gems ?? 0) > 0) out.push({ kind: 'gems', text: `${gemName(names)} ×${a.gems}` });
  // V7 cosmetics: named by the catalog; one the player already owns is not given twice
  for (const i of a.items ?? []) out.push({ kind: 'item', text: `造型「${i.name}」` });
  return out;
}

/** Unclaimed rewards first, then unread, then newest. The server already sorts by date; this keeps that order. */
export function sortMail(items: MailItem[]): MailItem[] {
  const rank = (m: MailItem) => (m.claimable ? 0 : !m.read ? 1 : 2);
  return items
    .map((m, i) => ({ m, i }))
    .sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i)
    .map((x) => x.m);
}

/** The result line after "全部領取". */
export function claimAllText(r: ClaimAllResult, names: ResourceNames): string {
  const got = [
    r.totals.coins > 0 ? `${names.coins} ${r.totals.coins.toLocaleString('zh-TW')}` : null,
    r.totals.credits > 0 ? `${names.play_credit} ${r.totals.credits}` : null,
    (r.totals.gems ?? 0) > 0 ? `${gemName(names)} ${r.totals.gems}` : null,
  ].filter(Boolean);
  const head = got.length ? `領到 ${got.join('、')}。` : '沒有可以領的附件。';
  return r.failed.length ? `${head}有 ${r.failed.length} 封沒領成功，稍後再試。` : head;
}

/** The badge on the envelope: rewards waiting count first; otherwise unread; nothing when both are zero. */
export function badgeText(c: { unread: number; claimable: number } | undefined): string | null {
  if (!c) return null;
  const n = c.claimable || c.unread;
  if (n <= 0) return null;
  return n > 99 ? '99+' : String(n);
}

/** One claimed mail in the reward history (GET /v1/me/mail/history). */
export interface MailHistoryItem {
  mailId: string;
  kind: MailKind;
  title: string;
  claimedAt: string;
  coins: number;
  credits: number;
  /** V8 汪鑽; absent when none */
  gems?: number;
}

export interface MailHistoryPage {
  items: MailHistoryItem[];
  nextCursor: string | null;
}

/** The history page path; the cursor is the server's opaque keyset token. */
export function mailHistoryPath(cursor: string | null): string {
  return cursor ? `/v1/me/mail/history?cursor=${encodeURIComponent(cursor)}` : '/v1/me/mail/history';
}

/** "好寶寶貼紙 ×100、愛的小手 ×2", or "（沒有附件）" for a history row that paid nothing (e.g. all credits capped). */
export function historyReward(h: Pick<MailHistoryItem, 'coins' | 'credits' | 'gems'>, names: ResourceNames) {
  const parts = attachmentParts({ coins: h.coins, credits: h.credits, gems: h.gems }, names).map((p) => p.text);
  return parts.length ? parts.join('、') : '（沒有附件）';
}

/**
 * The words for a refused claim. INVALID_STATE on a reward the player can still see means the campaign's total budget
 * or claim cap ran out; everything else uses the shared error text.
 */
export function claimErrorText(code: string | undefined, fallback: string): string {
  return code === 'INVALID_STATE' ? '這封信的獎勵已經發完了，下次早點來領。' : fallback;
}
