/**
 * Owner guest rule 4 (2026-12-11): when a guest tries to link a Google, Facebook or Apple account that already
 * belongs to another QuizMan account, nothing is merged and nothing is deleted. The player chooses: stay on the
 * guest progress, or switch to the existing account after a clear confirmation. The guest session is kept on this
 * device so the player can come back to it. Pure, unit-tested in account-link.test.ts.
 */

export type Provider = 'apple' | 'google' | 'facebook';

export const PROVIDER_NAME: Record<Provider, string> = { apple: 'Apple', google: 'Google', facebook: 'Facebook' };

/** Supabase Auth error code for an identity that is already linked to a user. */
export const IDENTITY_EXISTS = 'identity_already_exists';

export type AuthCallback = { code: string | null; errorCode: string | null; errorDescription: string | null };

/** Reads the OAuth redirect. Supabase may put an error in the query string or in the fragment. */
export function parseAuthCallback(url: string): AuthCallback {
  let query = '';
  let hash = '';
  const h = url.indexOf('#');
  const base = h >= 0 ? url.slice(0, h) : url;
  if (h >= 0) hash = url.slice(h + 1);
  const q = base.indexOf('?');
  if (q >= 0) query = base.slice(q + 1);
  const a = new URLSearchParams(query);
  const b = new URLSearchParams(hash);
  const get = (k: string) => a.get(k) ?? b.get(k);
  return { code: get('code'), errorCode: get('error_code'), errorDescription: get('error_description') };
}

export type LinkOutcome =
  | { kind: 'linked'; code: string }
  | { kind: 'identity_exists' }
  | { kind: 'error'; message: string }
  | { kind: 'cancelled' };

export function linkOutcome(cb: AuthCallback): LinkOutcome {
  if (cb.errorCode === IDENTITY_EXISTS || /already (been )?linked|already exists/i.test(cb.errorDescription ?? ''))
    return { kind: 'identity_exists' };
  if (cb.errorCode || cb.errorDescription) return { kind: 'error', message: cb.errorDescription ?? cb.errorCode! };
  if (cb.code) return { kind: 'linked', code: cb.code };
  return { kind: 'cancelled' };
}

export type SavedGuest = { userId: string; refreshToken: string; savedAt: number };

export function parseSavedGuest(raw: string | null | undefined): SavedGuest | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<SavedGuest>;
    if (typeof v.userId !== 'string' || typeof v.refreshToken !== 'string' || typeof v.savedAt !== 'number')
      return null;
    if (!v.userId || !v.refreshToken) return null;
    return { userId: v.userId, refreshToken: v.refreshToken, savedAt: v.savedAt };
  } catch {
    return null;
  }
}

export const EXISTING_ACCOUNT = {
  title: (p: Provider) => `這個 ${PROVIDER_NAME[p]} 帳號已經有自己的進度`,
  body:
    '它已經綁在另一個 QuizMan 帳號上。為了保護兩邊的資料，我們不會自動合併好寶寶貼紙、愛的小手、獎勵或戰績，' +
    '也不會刪除任何一邊。',
  stay: '留在目前的訪客進度',
  switchTo: (p: Provider) => `改用既有的 ${PROVIDER_NAME[p]} 帳號`,
  confirmTitle: '確定要切換嗎？',
  confirmBody:
    '切換後會看到既有帳號的進度。目前的訪客進度不會合併，也不會刪除，會先保存在這台裝置上，之後可以在設定裡切回來。' +
    '但如果刪除 App 或換手機，保存的訪客進度就找不回來了。',
  confirm: '我了解，切換帳號',
  cancel: '先不要',
  savedGuestTitle: '保存的訪客進度',
  savedGuestBody: '你之前從訪客切換到既有帳號。訪客的進度還保存在這台裝置上，可以切回去繼續玩。',
  returnToGuest: '切回訪客進度',
  savedGuestGone: '保存的訪客進度已經無法使用。',
} as const;
