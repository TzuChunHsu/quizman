/**
 * Guests (Owner decision 2026-12-11): a guest plays without signing in, under an id the server gives the device.
 * Buying needs a Google, Facebook or Apple link, and an unlinked guest loses everything with the device, so the app
 * reminds a guest to link once on every launch. Pure, unit-tested in link-reminder.test.ts.
 */
export const LINK_REMINDER = {
  title: '綁定帳號，保住你的進度',
  body: '你目前是訪客。換手機、刪除 App 或清除資料後，訪客的進度、收藏和紀錄都會消失，也無法找回。綁定 Google、Facebook 或 Apple 帳號就能保留，之後也才能儲值、用滿分考卷和參加排位。',
  later: '稍後再說',
};

export const LINK_TO_BUY =
  '儲值和滿分考卷商品需要先綁定 Google、Facebook 或 Apple 帳號。綁定後進度會保留在同一個帳號；好寶寶貼紙商品訪客也能買。';

/** Once per launch: shown to a guest until dismissed or linked; `dismissed` lives in memory only, so it resets. */
export function showLinkReminder(me: { isGuest: boolean } | null | undefined, dismissed: boolean): boolean {
  return !!me?.isGuest && !dismissed;
}

/** Apple sign-in is offered on iOS only, like on the welcome screen. */
export function linkProviders(os: string): ('apple' | 'google' | 'facebook')[] {
  return os === 'ios' ? ['apple', 'google', 'facebook'] : ['google', 'facebook'];
}
