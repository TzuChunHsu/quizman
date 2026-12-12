/**
 * How players reach the studio (P0-06): the in-app support form is retired, players write an email instead. Same
 * values as packages/shared/src/contact.ts (STUDIO_CONTACT). The mail draft carries the app version and the player's
 * public id only, so the studio can find the account without the player typing it; nothing else is attached.
 */
export const STUDIO_CONTACT = {
  studio: 'Codegi Studio',
  email: 'hello@codegi.org',
  website: 'https://codegi.org',
} as const;

export function supportMailUrl(appVersion: string, publicAlias: string | null): string {
  const subject = 'QuizMan 考考你 問題回報';
  const body = [
    '請描述發生的事、時間和畫面上的訊息：',
    '',
    '',
    '---',
    `App 版本：${appVersion}`,
    ...(publicAlias ? [`公開代號：${publicAlias}`] : []),
  ].join('\n');
  return `mailto:${STUDIO_CONTACT.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * Privacy policy and terms of service pages (store requirement: the privacy policy is reachable inside the app). The
 * texts are the Owner's; a build without an address shows no row. Only an https address with a host is accepted.
 */
export function legalLinks(privacy: string, terms: string): { label: string; url: string }[] {
  const ok = (u: string) => {
    try {
      const url = new URL(u);
      return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
    } catch {
      return false;
    }
  };
  return [
    { label: '隱私權政策', url: privacy.trim() },
    { label: '服務條款', url: terms.trim() },
  ].filter((l) => ok(l.url));
}
