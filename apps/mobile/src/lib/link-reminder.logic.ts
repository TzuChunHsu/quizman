/**
 * Guests (Owner decision 2026-12-11): a guest plays without signing in, under an id the server gives the device.
 * Buying needs a linked account, and an unlinked guest loses everything with the device, so the app
 * reminds a guest to link once on every launch. Pure, unit-tested in link-reminder.test.ts.
 */
import type { Provider } from './account-link.logic';

export const LINK_REMINDER = {
  title: '綁定帳號，保住你的進度',
  body: '你目前是訪客。換手機、刪除 App 或清除資料後，訪客的進度、收藏和紀錄都會消失，也無法找回。綁定帳號就能保留，之後也才能儲值、用汪鑽和參加排位。',
  later: '稍後再說',
};

export const LINK_TO_BUY = '儲值和汪鑽商品需要先綁定帳號。綁定後進度會保留在同一個帳號；柯基幣商品訪客也能買。';

/** Published reminder settings (config `auth.linkReminder`); the defaults keep the Owner rule: every launch. */
export type LinkReminderSettings = { enabled: boolean; minHoursBetween: number };
export const DEFAULT_LINK_REMINDER: LinkReminderSettings = { enabled: true, minHoursBetween: 0 };

/**
 * Shown to a guest until dismissed or linked. `dismissed` lives in memory only, so with minHoursBetween 0 it comes
 * back on every launch. A larger minHoursBetween also waits that long after the last close on this device
 * (`lastDismissedAt`, epoch ms, kept on the device).
 */
export function showLinkReminder(
  me: { isGuest: boolean } | null | undefined,
  dismissed: boolean,
  settings: LinkReminderSettings = DEFAULT_LINK_REMINDER,
  lastDismissedAt: number | null = null,
  now: number = Date.now(),
): boolean {
  if (!me?.isGuest || dismissed || !settings.enabled) return false;
  if (settings.minHoursBetween <= 0 || lastDismissedAt === null) return true;
  return now - lastDismissedAt >= settings.minHoursBetween * 3_600_000;
}

/** Sign-in buttons the published config shows (config `auth.providers`); display only, never a security boundary. */
export type ProviderButtons = { apple: boolean; google: boolean; facebook: boolean; email: boolean; guest: boolean };
/** Same defaults as the shared config: Facebook (2026-12-31) and email (ADR 0049) wait until the Owner publishes them on. */
export const DEFAULT_PROVIDER_BUTTONS: ProviderButtons = {
  apple: true,
  google: true,
  facebook: false,
  email: false,
  guest: true,
};

/** Apple sign-in is offered on iOS only, like on the welcome screen; hidden providers are left out. */
export function linkProviders(os: string, buttons: ProviderButtons = DEFAULT_PROVIDER_BUTTONS): Provider[] {
  const all: Provider[] = os === 'ios' ? ['apple', 'google', 'facebook'] : ['google', 'facebook'];
  return all.filter((p) => buttons[p]);
}
