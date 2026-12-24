/**
 * Friends, friend codes and 好友集結大作戰 on the phone (ADR 0033, docs/SOCIAL_SYSTEM.md). Pure helpers only: the
 * server owns every rule (who can be added, who qualifies, what is rewarded); these turn its answers into zh-TW copy.
 * The alphabet matches packages/shared FRIEND_CODE_RE (no 0, O, 1, I, L).
 */
export const FRIEND_CODE_RE = /^[A-HJKMNP-Z2-9]{8}$/;
/** A pending code from /f/CODE or the welcome field is replayed for this long after sign-in. */
export const PENDING_FRIEND_CODE_TTL_MS = 30 * 60_000;

/** Upper case, without spaces and hyphens; null unless it is a well-formed code. */
export function normalizeFriendCode(input: string): string | null {
  const c = input.normalize('NFKC').replace(/[\s-]/g, '').toUpperCase();
  return FRIEND_CODE_RE.test(c) ? c : null;
}

/** What the input box keeps while typing: allowed characters only, at most 8, shown as ABCD-7K9M. */
export function friendCodeInput(raw: string): string {
  const c = raw
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^A-HJKMNP-Z2-9]/g, '')
    .slice(0, 8);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

export function formatFriendCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** https://<invite host>/f/CODE, or null when the build has no invite host. */
export function friendLink(host: string | null | undefined, code: string): string | null {
  if (!host || !/^[a-z0-9.-]+$/i.test(host)) return null;
  return `https://${host}/f/${code}`;
}

export function friendShareText(code: string, link: string | null): string {
  const lines = [`來 考考你當我的好友！我的好友碼是 ${formatFriendCode(code)}`];
  lines.push('新玩家登入後，也可以把它填成推薦邀請碼。');
  if (link) lines.push(link);
  return lines.join('\n');
}

export type Presence = 'ONLINE' | 'IN_GAME' | 'OFFLINE';
export function presenceText(p: Presence): string {
  return p === 'ONLINE' ? '在線上' : p === 'IN_GAME' ? '對戰中' : '離線';
}

/** What the host reads after inviting: the friend's app shows it with its next heartbeat, a closed app cannot. */
export function sentText(p: Presence): string {
  return p === 'ONLINE' ? '送出了，兩分鐘內會收到' : p === 'IN_GAME' ? '打完這場就會收到' : '不在線上，再傳房號提醒';
}

export type Relation = 'SELF' | 'FRIEND' | 'REQUESTED' | 'REQUESTED_YOU' | 'NONE';
export function relationText(r: Relation): string | null {
  switch (r) {
    case 'SELF':
      return '這是你自己的好友碼。';
    case 'FRIEND':
      return '你們已經是好友了。';
    case 'REQUESTED':
      return '已送出好友申請，等對方回覆。';
    case 'REQUESTED_YOU':
      return '對方已經邀請你，按下加好友就會直接成為好友。';
    default:
      return null;
  }
}

/** Server refusal reasons (details.reason) to zh-TW. Unknown reasons fall back to the server's own text. */
const REASONS: Record<string, string> = {
  SELF: '不能加自己為好友，也不能填自己的好友碼。',
  TARGET_GUEST: '對方還沒有綁定帳號，暫時無法加好友。',
  REQUESTS_CLOSED: '對方目前不接受好友申請。',
  INVITES_CLOSED: '對方目前不接受房間邀請。',
  PENDING_LIMIT: '你送出的申請太多了，請等對方回覆或取消一些再試。',
  YOUR_FRIEND_LIMIT: '你的好友名單已滿。',
  THEIR_FRIEND_LIMIT: '對方的好友名單已滿。',
  NOT_FOUND: '找不到這個好友碼，請再確認一次。',
  ALREADY_BOUND: '你已經填過推薦邀請碼，無法更改。',
  WINDOW_CLOSED: '推薦邀請碼只能在加入後 7 天內填寫，現在已經過了期限。',
  REVERSE_PAIR: '你邀請過對方，所以不能再填對方的好友碼。',
  CYCLE: '這組推薦關係會繞回你自己，無法填寫。',
  DISABLED: '目前沒有開放推薦邀請碼。',
};
export function socialErrorText(code: string, details: unknown, fallback: string): string {
  const reason = (details as { reason?: unknown } | null | undefined)?.reason;
  if (typeof reason === 'string' && REASONS[reason]) return REASONS[reason]!;
  if (code === 'GUEST_NOT_ALLOWED') return '綁定 Google、Facebook 或 Apple 帳號後才能加好友。';
  if (code === 'RATE_LIMITED') return '操作太頻繁了，請稍後再試。';
  if (code === 'FEATURE_UNAVAILABLE' || code === 'FEATURE_DISABLED') return '好友功能還沒開放，請稍後再來。';
  if (code === 'EXPIRED') return '這則申請已經過期了。';
  return fallback;
}
export function bindingStatusText(s: string): string {
  switch (s) {
    case 'PENDING':
      return '進行中';
    case 'REVIEW':
      return '審核中';
    case 'QUALIFIED':
      return '已達成';
    case 'REJECTED':
      return '未通過';
    case 'VOID':
      return '已失效';
    default:
      return s;
  }
}

/** What the invitee still needs; reason LINK_REQUIRED / WINDOW_ENDED come from the server's evaluation. */
export function progressText(
  p: { games: number; days: number; reason: string | null } | null,
  q: { games: number; days: number } | null,
): string | null {
  if (!p || !q) return null;
  if (p.reason === 'LINK_REQUIRED') return '綁定帳號後，你玩過的場次才會開始計算。';
  if (p.reason === 'WINDOW_ENDED') return '計算期間已經結束了。';
  const games = Math.max(0, q.games - p.games);
  const days = Math.max(0, q.days - p.days);
  if (games === 0 && days === 0) return '條件已經完成，正在確認中。';
  const parts = [games > 0 ? `再玩 ${games} 場` : null, days > 0 ? `再 ${days} 天上線遊玩` : null].filter(Boolean);
  return `還差：${parts.join('，')}。`;
}

/** The milestones the server listed, with the next one to reach, for the 好友集結大作戰 progress row. */
export function nextMilestone(milestones: { count: number; reached: boolean }[]): number | null {
  return milestones.find((m) => !m.reached)?.count ?? null;
}

export function taipeiDate(iso: string): string {
  return new Date(iso).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' });
}

export interface PendingFriendCode {
  code: string;
  /** the welcome field: open the referral confirmation instead of the friend card */
  referral: boolean;
  at: number;
}

/** The code on the current route when it is /f/[code] with a well-formed code. */
export function pendingFriendCodeFrom(
  segments: readonly string[],
  params: { code?: unknown },
  now: number,
): PendingFriendCode | null {
  if (segments[0] !== 'f') return null;
  const raw = typeof params.code === 'string' ? params.code : Array.isArray(params.code) ? params.code[0] : undefined;
  const code = typeof raw === 'string' ? normalizeFriendCode(raw) : null;
  return code ? { code, referral: false, at: now } : null;
}

export function pendingFriendCodeHref(p: PendingFriendCode | null, now: number): string | null {
  if (!p || now < p.at || now - p.at > PENDING_FRIEND_CODE_TTL_MS) return null;
  return p.referral ? `/f/${p.code}?ref=1` : `/f/${p.code}`;
}
