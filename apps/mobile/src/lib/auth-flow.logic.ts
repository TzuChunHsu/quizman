/**
 * Sign-in, linking and the Account Center (docs/AUTH_VERIFICATION.md). Pure, unit-tested in auth-flow.test.ts.
 *
 * Three separate flows, never mixed:
 * - sign in: no session yet, or switching away from a guest after the player confirmed (guest rule 4);
 * - link: adds a provider to the account that is signed in now, on the SAME user id (guest or registered);
 * - switch: only from a guest whose provider account already belongs to another user, after a confirmation.
 * Only one of them runs at a time on the device ({@link createExclusive}). Cancelling keeps the current session.
 */
import { METHOD_NAME, TAKEN_CODES, type Provider, type SignInMethod } from './account-link.logic';

/** expo-apple-authentication rejects with this code when the player closes the Apple sheet. */
export function isAppleCancel(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === 'ERR_REQUEST_CANCELED' || code === 'ERR_CANCELED';
}

/** Supabase Auth answers this when the provider account or its email address is already on another user. */
export function isIdentityExists(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown } | null;
  if (TAKEN_CODES.includes(err?.code)) return true;
  return typeof err?.message === 'string' && /already (been )?linked|identity.*already exists/i.test(err.message);
}

export function toHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/** A rejected start: another sign-in, link or switch is still running on this device. */
export class AuthBusyError extends Error {
  constructor() {
    super('登入還在進行中，請稍候。');
    this.name = 'AuthBusyError';
  }
}

/** Runs at most one auth flow at a time; a second start while one runs is refused, not queued. */
export function createExclusive() {
  let running = false;
  return {
    get busy() {
      return running;
    },
    async run<T>(fn: () => Promise<T>): Promise<T> {
      if (running) throw new AuthBusyError();
      running = true;
      try {
        return await fn();
      } finally {
        running = false;
      }
    },
  };
}

export type IdentityRow = { identityId: string; provider: SignInMethod; email: string | null; linkedAt: string | null };

/** The sign-in methods on the account, from supabase.auth.getUserIdentities(); anything else is left out. */
export function accountIdentities(
  list: readonly {
    identity_id?: string;
    id?: string;
    provider: string;
    created_at?: string;
    identity_data?: unknown;
  }[],
): IdentityRow[] {
  const out: IdentityRow[] = [];
  for (const i of list) {
    if (!(i.provider in METHOD_NAME)) continue;
    const data = (i.identity_data ?? {}) as { email?: unknown };
    out.push({
      identityId: i.identity_id ?? i.id ?? '',
      provider: i.provider as SignInMethod,
      email: typeof data.email === 'string' && data.email ? data.email : null,
      linkedAt: i.created_at ?? null,
    });
  }
  return out;
}

/**
 * Unlinking is offered only while another sign-in method stays on the account (Supabase enforces it too). An email
 * address stays: a code can still reach the account while any linked provider uses the same address.
 */
export function canUnlink(rows: readonly IdentityRow[], row: IdentityRow): boolean {
  return rows.length >= 2 && row.provider !== 'email';
}

/** Providers the player can still add: offered on this platform, shown by the published config, not linked yet. */
export function addableProviders(offered: readonly Provider[], rows: readonly IdentityRow[]): Provider[] {
  const have = new Set<SignInMethod>(rows.map((r) => r.provider));
  return offered.filter((p) => !have.has(p));
}

/** Hides most of an email address on screen: d***@gmail.com. */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.indexOf('@');
  if (at <= 0) return null;
  return `${email[0]}***${email.slice(at)}`;
}

export const ACCOUNT_CENTER = {
  title: '帳號與登入',
  intro: '這些登入方式都會進到同一個考考你帳號，進度、收藏和購買紀錄都在這個帳號裡。',
  linkedHeader: '已連結的登入方式',
  addHeader: '新增登入方式',
  add: (name: string) => `連結 ${name}`,
  unlink: '移除',
  unlinkTitle: (name: string) => `移除 ${name} 登入？`,
  unlinkBody: '移除後就不能再用這個方式登入這個帳號。至少要保留一種登入方式。',
  unlinkConfirm: '移除',
  keepOne: '這是目前唯一的登入方式，至少要保留一種，所以不能移除。',
  linked: (name: string) => `已連結 ${name}。`,
  unlinked: (name: string) => `已移除 ${name} 登入。`,
  exists: (name: string) =>
    `這個 ${name} 帳號已經綁在另一個考考你帳號上。為了保護兩邊的資料，我們不會合併帳號。想用那個帳號，請先登出再用它登入。`,
  loadFailed: '暫時讀不到登入方式，請稍後再試。',
} as const;
