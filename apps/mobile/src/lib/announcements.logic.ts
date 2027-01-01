/**
 * Announcements V2 on the phone (takeover spec §5). The server already decides who sees what; this only turns a
 * notice into labels, a safe destination and whether the urgent dialog should open.
 */
export type NoticeCategory = 'NOTICE' | 'EVENT' | 'MAINTENANCE' | 'UPDATE';
export type NoticeAction =
  | 'SHOP'
  | 'TOPICS'
  | 'BATTLE'
  | 'RANKED'
  | 'CLASSIC'
  | 'MAIL'
  | 'LEADERBOARD'
  | 'ACHIEVEMENTS'
  | 'MISSIONS'
  | 'WARDROBE'
  | 'REDEEM'
  | 'FRIENDS';

export interface NoticeImage {
  url: string;
  alt: string;
  width: number;
  height: number;
}

/** A notice as /v1/home and /v1/announcements send it (V2 fields are absent on a server without migration 0049). */
export interface Notice {
  announcement_id: string;
  title: string;
  body: string;
  link_url?: string | null;
  category?: NoticeCategory | string;
  pinned?: boolean;
  urgent?: boolean;
  action_screen?: NoticeAction | string | null;
  image?: NoticeImage | null;
  read?: boolean | null;
  /** operations-ready §7 (server migration 0060): shown on the lobby board ahead of other notices */
  home_banner?: boolean;
  /** operations-ready §7: opens once per player after launch, until read */
  popup?: boolean;
}

const LABELS: Record<NoticeCategory, string> = {
  NOTICE: '公告',
  EVENT: '活動',
  MAINTENANCE: '維護',
  UPDATE: '更新',
};

/** The tag shown before a title; an unknown category from a newer server falls back to the plain one. */
export function categoryLabel(category: string | undefined): string {
  return category && Object.hasOwn(LABELS, category) ? LABELS[category as NoticeCategory] : LABELS.NOTICE;
}

/** The in-app places a notice may open, with the button text. Anything else is ignored rather than guessed. */
const ROUTES: Record<NoticeAction, { route: string; label: string }> = {
  SHOP: { route: '/shop', label: '前往造型館' },
  TOPICS: { route: '/topics', label: '前往主題挑戰' },
  BATTLE: { route: '/battle', label: '前往對戰' },
  RANKED: { route: '/ranked', label: '前往排位' },
  CLASSIC: { route: '/classic', label: '開始經典模式' },
  MAIL: { route: '/mail', label: '打開信箱' },
  LEADERBOARD: { route: '/leaderboard', label: '查看排行榜' },
  ACHIEVEMENTS: { route: '/achievements', label: '查看成就' },
  MISSIONS: { route: '/missions', label: '查看任務' },
  WARDROBE: { route: '/wardrobe', label: '打開衣櫃' },
  REDEEM: { route: '/redeem', label: '前往兌換' },
  FRIENDS: { route: '/friends', label: '查看好友' },
};

export type NoticeDestination =
  | { kind: 'screen'; route: string; label: string }
  | { kind: 'link'; url: string; label: string };

/** Where the notice's one button goes: a listed screen, or an https page opened by the system browser. */
export function noticeDestination(
  n: Pick<Notice, 'action_screen' | 'link_url'>,
  platform: string,
): NoticeDestination | null {
  // only the Android app has that page (ADR 0052)
  if (n.action_screen === 'REDEEM' && platform !== 'android') return null;
  const screen =
    n.action_screen && Object.hasOwn(ROUTES, n.action_screen) ? ROUTES[n.action_screen as NoticeAction] : undefined;
  if (screen) return { kind: 'screen', ...screen };
  if (n.link_url && /^https:\/\/[^\s/]+/.test(n.link_url)) return { kind: 'link', url: n.link_url, label: '開啟連結' };
  return null;
}

/** The urgent dialog opens for an unread urgent notice once per app session (read state comes from the server). */
export function urgentNotice(n: Notice | undefined, dismissed: ReadonlySet<string>): Notice | null {
  if (!n?.urgent || n.read !== false || dismissed.has(n.announcement_id)) return null;
  return n;
}

/**
 * The launch dialog (operations-ready §7): an unread urgent notice first, otherwise the first unread login popup.
 * "Once per player" is the server's read mark, set when the dialog closes; `dismissed` covers this session only, so
 * a failed mark asks again on the next launch rather than never.
 */
export function launchNotice(list: readonly Notice[] | undefined, dismissed: ReadonlySet<string>): Notice | null {
  const items = list ?? [];
  const urgent = urgentNotice(items[0], dismissed);
  if (urgent) return urgent;
  return items.find((n) => n.popup === true && n.read === false && !dismissed.has(n.announcement_id)) ?? null;
}

/** The notice on the lobby board: a home banner when one is live, otherwise the newest notice. */
export function boardNotice(list: readonly Notice[] | undefined): Notice | undefined {
  const items = list ?? [];
  return items.find((n) => n.home_banner === true) ?? items[0];
}

/** The list label: category tag, unread mark and title. */
export function noticeLabel(n: Notice): string {
  const tag = n.category ? `【${categoryLabel(n.category)}】` : '';
  return `${n.read === false ? '未讀・' : ''}${tag}${n.title}`;
}

/** A pinned notice remains the canonical row if it also appears in the current page. */
export function groupNotices(pinned?: readonly Notice[], regular?: readonly Notice[]) {
  const seen = new Set<string>();
  const unique = (items?: readonly Notice[]) =>
    (items ?? []).filter((item) => {
      if (seen.has(item.announcement_id)) return false;
      seen.add(item.announcement_id);
      return true;
    });
  return { pinned: unique(pinned), regular: unique(regular) };
}

/** The artwork fits entirely inside a bounded reading window, even for tall posters or invalid dimensions. */
export function noticeArtworkRatio({ width, height }: Pick<NoticeImage, 'width' | 'height'>): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 1.5;
  return Math.max(0.8, Math.min(2.4, width / height));
}
