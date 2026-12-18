/**
 * Announcements V2 (takeover spec §5). The database (migration 0049), the release manifest, the CMS and the app all
 * read these lists, so a value added here must also be added to the CHECK constraints of that migration's successor.
 */
export const ANNOUNCEMENT_CATEGORIES = ['NOTICE', 'EVENT', 'MAINTENANCE', 'UPDATE'] as const;
export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];

/** ALL includes guests; REGISTERED means linked (SSO) accounts; GUESTS means unlinked guest accounts only. */
export const ANNOUNCEMENT_AUDIENCES = ['ALL', 'REGISTERED', 'GUESTS'] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

export const ANNOUNCEMENT_PLATFORMS = ['android', 'ios'] as const;
export type AnnouncementPlatform = (typeof ANNOUNCEMENT_PLATFORMS)[number];

/**
 * The only in-app places a notice may open. A fixed list instead of a deep link: a notice can never open a purchase
 * sheet, a sign-in page or an arbitrary route. External links stay https-only and are opened by the system browser.
 */
export const ANNOUNCEMENT_ACTIONS = [
  'SHOP',
  'TOPICS',
  'BATTLE',
  'RANKED',
  'CLASSIC',
  'MAIL',
  'LEADERBOARD',
  'ACHIEVEMENTS',
  // migration 0060 (operations-ready)
  'MISSIONS',
  'WARDROBE',
  'REDEEM',
  'FRIENDS',
] as const;
export type AnnouncementAction = (typeof ANNOUNCEMENT_ACTIONS)[number];
/** Screens the database accepts only from migration 0060. */
export const ANNOUNCEMENT_ACTIONS_0060: readonly AnnouncementAction[] = ['MISSIONS', 'WARDROBE', 'REDEEM', 'FRIENDS'];

/**
 * External hosts a notice may link to (operations-ready §7). Fixed in code, not a CMS setting: a notice can point
 * players only at the studio's own site, the stores and the support mail page. Subdomains of a listed host match.
 */
export const ANNOUNCEMENT_LINK_HOSTS = [
  'codegi.org',
  'apps.apple.com',
  'play.google.com',
  'support.apple.com',
  'support.google.com',
] as const;

export function announcementLinkAllowed(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  return ANNOUNCEMENT_LINK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Plain x.y.z app versions, as the app sends them in X-Client-Version. */
export const APP_VERSION_RE = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/;

export function compareAppVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1;
  return 0;
}

/** Pure targeting rule, shared by the API (as SQL) and the CMS preview (as code); tests keep them in step. */
export interface AnnouncementTarget {
  audience: AnnouncementAudience;
  platforms: readonly AnnouncementPlatform[] | null;
  minAppVersion: string | null;
  maxAppVersion: string | null;
}
export interface AnnouncementViewer {
  isGuest: boolean;
  platform: AnnouncementPlatform | null;
  appVersion: string | null;
}
export function announcementVisibleTo(t: AnnouncementTarget, v: AnnouncementViewer): boolean {
  if (t.audience === 'REGISTERED' && v.isGuest) return false;
  if (t.audience === 'GUESTS' && !v.isGuest) return false;
  // a client that does not say what it is sees only notices meant for everyone
  if (t.platforms && (!v.platform || !t.platforms.includes(v.platform))) return false;
  if (t.minAppVersion || t.maxAppVersion) {
    if (!v.appVersion || !APP_VERSION_RE.test(v.appVersion)) return false;
    if (t.minAppVersion && compareAppVersions(v.appVersion, t.minAppVersion) < 0) return false;
    if (t.maxAppVersion && compareAppVersions(v.appVersion, t.maxAppVersion) > 0) return false;
  }
  return true;
}
