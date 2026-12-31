/**
 * Links that open the app (app/+native-intent.ts). Android hands the OAuth redirect (…://auth-callback?code=…) to the
 * router as well as to the sign-in flow that waits for it, and there is no such page. Pure, unit-tested in
 * incoming-link.test.ts.
 */
const AUTH_CALLBACK = /^(?:[a-z][a-z0-9+.-]*:\/{2,3}|\/)?auth-callback\/?(?:[?#]|$)/i;

export function isAuthCallback(url: string): boolean {
  return AUTH_CALLBACK.test(url);
}

/**
 * Where the router goes for an incoming link. null keeps the page the player is on: the running sign-in reads the
 * redirect itself. A cold start on the redirect (the system closed the app behind the browser) opens the home page.
 */
export function pageForLink(url: string, initial: boolean): string | null {
  if (!isAuthCallback(url)) return url;
  return initial ? '/' : null;
}
