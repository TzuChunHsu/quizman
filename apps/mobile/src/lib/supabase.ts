/**
 * Supabase Auth only (no table access from the app — game data goes through the API).
 * Session tokens are kept in SecureStore. Guests use anonymous sign-in and can later link Apple/Google/Facebook or an
 * email address on the SAME user id, so progress is preserved (plan §04.1). Sign-in, link and switch are separate flows
 * and only one runs at a time (docs/AUTH_VERIFICATION.md); Apple is native on iOS (apple-auth.ts), Google and Facebook
 * use PKCE, email uses a one-time code (email-auth.ts).
 */
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { APP_CONFIG } from './config';
import { nativeAppleAvailable, requestAppleCredential } from './apple-auth';
import { createEmailAuth, type EmailRequest, type EmailTicket } from './email-auth';
import { accountIdentities, canUnlink, createExclusive, isIdentityExists, type IdentityRow } from './auth-flow.logic';
import {
  linkOutcome,
  parseAuthCallback,
  parseSavedGuest,
  type LinkOutcome,
  type Provider,
  type SavedGuest,
} from './account-link.logic';

// The web build is the local screenshot preview only (ADR 0018), where SecureStore has no implementation; native
// builds always keep the session in the Keychain / Keystore.
const secureStorage =
  Platform.OS === 'web'
    ? {
        getItem: async (k: string) => globalThis.localStorage?.getItem(k) ?? null,
        setItem: async (k: string, v: string) => globalThis.localStorage?.setItem(k, v),
        removeItem: async (k: string) => globalThis.localStorage?.removeItem(k),
      }
    : {
        getItem: (k: string) => SecureStore.getItemAsync(k),
        setItem: (k: string, v: string) => SecureStore.setItemAsync(k, v),
        removeItem: (k: string) => SecureStore.deleteItemAsync(k),
      };

export const supabase = createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseKey, {
  auth: {
    storage: secureStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

export async function signInAsGuest() {
  const { error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
}

export async function signInToLocalDevelopment(email: string, password: string) {
  if (!APP_CONFIG.localLogin) throw new Error('Local login is unavailable');
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

/** One sign-in, link or switch at a time on this device; a second start is refused (AuthBusyError). */
const exclusive = createExclusive();

/** OAuth via the system browser (PKCE): Google and Facebook everywhere, Apple only where native Apple is unavailable. */
async function runOAuth(provider: Provider, linking: boolean): Promise<LinkOutcome> {
  const redirectTo = Linking.createURL('auth-callback');
  const { data, error } = linking
    ? await supabase.auth.linkIdentity({ provider, options: { redirectTo, skipBrowserRedirect: true } })
    : await supabase.auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true } });
  if (error || !data?.url) throw error ?? new Error('no auth url');
  const res = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (res.type !== 'success') return { kind: 'cancelled' };
  const out = linkOutcome(parseAuthCallback(res.url));
  if (out.kind !== 'linked') return out;
  const { error: exErr } = await supabase.auth.exchangeCodeForSession(out.code);
  if (exErr) {
    if (isIdentityExists(exErr)) return { kind: 'identity_exists' };
    throw exErr;
  }
  return out;
}

/**
 * The system can close the app while the browser is open. The next start then arrives on the OAuth redirect with no
 * flow waiting for it, so the code is exchanged here. The PKCE verifier saved on this device is needed: a used or a
 * foreign code changes nothing and the current session stays.
 */
export function finishInterruptedSignIn(url: string): void {
  const out = linkOutcome(parseAuthCallback(url));
  if (out.kind !== 'linked') return;
  void exclusive.run(() => supabase.auth.exchangeCodeForSession(out.code)).catch(() => undefined);
}

let onAppleCode: ((code: string) => void) | null = null;

/**
 * Receives the one-time Apple authorization code after a native Apple sign-in or link. The app sends it to the API,
 * which keeps what it needs to revoke the account at Apple on deletion. Best effort: a failure never blocks sign-in.
 */
export function setAppleAuthorizationCodeHandler(fn: ((code: string) => void) | null) {
  onAppleCode = fn;
}

/** Native Sign in with Apple (iOS): signs in, or links to the signed-in account, with a fresh nonce. */
async function runNativeApple(linking: boolean): Promise<LinkOutcome> {
  const c = await requestAppleCredential();
  if (!c) return { kind: 'cancelled' };
  const creds = { provider: 'apple' as const, token: c.identityToken, nonce: c.rawNonce };
  const { error } = linking ? await supabase.auth.linkIdentity(creds) : await supabase.auth.signInWithIdToken(creds);
  if (error) {
    if (isIdentityExists(error)) return { kind: 'identity_exists' };
    throw error;
  }
  if (c.authorizationCode && onAppleCode) {
    try {
      onAppleCode(c.authorizationCode);
    } catch {
      // best effort only
    }
  }
  return { kind: 'linked', code: '' };
}

async function runProvider(provider: Provider, linking: boolean): Promise<LinkOutcome> {
  if (provider === 'apple' && (await nativeAppleAvailable())) return runNativeApple(linking);
  return runOAuth(provider, linking);
}

async function currentSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/**
 * Welcome screen: sign in with a provider. A guest who somehow reaches it links instead, so guest progress is never
 * replaced; an account that already exists then fails with a message (linking screens use linkProvider instead so
 * the player can choose, guest rule 4). Returns true when done, false when cancelled.
 */
export async function signInWithProvider(provider: Provider) {
  return exclusive.run(async () => {
    const out = await runProvider(provider, (await currentSession())?.user.is_anonymous === true);
    if (out.kind === 'error') throw new Error(out.message);
    if (out.kind === 'identity_exists') throw new Error('這個帳號已經綁在另一個 考考你帳號上。');
    return out.kind === 'linked';
  });
}

/**
 * Link mode: adds the provider to the account signed in now (guest or registered), keeping the same user id. Never
 * signs in to another account. Reports an account that already exists instead of failing.
 */
export async function linkProvider(provider: Provider): Promise<'linked' | 'cancelled' | 'identity_exists'> {
  return exclusive.run(async () => {
    if (!(await currentSession())) throw new Error('請先登入再連結其他登入方式。');
    const out = await runProvider(provider, true);
    if (out.kind === 'error') throw new Error(out.message);
    return out.kind;
  });
}

/** Account Center: the sign-in methods on the signed-in account. */
export async function listIdentities(): Promise<IdentityRow[]> {
  const { data, error } = await supabase.auth.getUserIdentities();
  if (error) throw error;
  return accountIdentities(data?.identities ?? []);
}

/** Account Center: removes one sign-in method while another remains (Supabase Auth refuses the last one too). */
export async function unlinkProvider(identityId: string): Promise<void> {
  return exclusive.run(async () => {
    const { data, error } = await supabase.auth.getUserIdentities();
    if (error) throw error;
    const all = data?.identities ?? [];
    const rows = accountIdentities(all);
    const row = rows.find((r) => r.identityId === identityId);
    const target = all.find((i) => i.identity_id === identityId);
    if (!row || !target) throw new Error('找不到這個登入方式，請重新整理後再試。');
    if (!canUnlink(rows, row)) throw new Error('至少要保留一種登入方式。');
    const { error: unErr } = await supabase.auth.unlinkIdentity(target);
    if (unErr) throw unErr;
    // the access token still lists the removed provider until it is refreshed
    await supabase.auth.refreshSession();
  });
}

const SAVED_GUEST_KEY = 'quizman.savedGuest';

export async function savedGuest(): Promise<SavedGuest | null> {
  return parseSavedGuest(await secureStorage.getItem(SAVED_GUEST_KEY));
}

/**
 * Guest rule 4: after the player confirmed, sign in to the provider's existing account. Returns false if the player
 * cancelled, in which case the guest stays signed in and nothing is saved.
 */
export async function switchToExistingAccount(provider: Provider): Promise<boolean> {
  return exclusive.run(() =>
    keepingGuest(async () => {
      const out = await runProvider(provider, false);
      if (out.kind === 'error') throw new Error(out.message);
      return out.kind === 'linked';
    }),
  );
}

/**
 * Runs a sign-in to another account from a guest. Nothing is merged and nothing is deleted. The guest session is not
 * signed out (that would revoke it); its refresh token is kept in SecureStore so returnToSavedGuest can bring the guest
 * progress back on this device. A sign-in that fails or is cancelled leaves what was saved before.
 */
async function keepingGuest(signIn: () => Promise<boolean>): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  if (!s?.user.is_anonymous) throw new Error('只有訪客可以切換到既有帳號。');
  const before = await secureStorage.getItem(SAVED_GUEST_KEY);
  const restore = () =>
    before === null ? secureStorage.removeItem(SAVED_GUEST_KEY) : secureStorage.setItem(SAVED_GUEST_KEY, before);
  // a token refresh between saving and signing in would leave a used refresh token behind
  await supabase.auth.stopAutoRefresh();
  try {
    const saved: SavedGuest = { userId: s.user.id, refreshToken: s.refresh_token, savedAt: Date.now() };
    await secureStorage.setItem(SAVED_GUEST_KEY, JSON.stringify(saved));
    const done = await signIn();
    if (!done) await restore();
    return done;
  } catch (e) {
    await restore();
    throw e;
  } finally {
    await supabase.auth.startAutoRefresh();
  }
}

const emailAuth = createEmailAuth(
  supabase.auth,
  () =>
    createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseKey, {
      auth: {
        storageKey: 'quizman.emailDraft',
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    }).auth,
);

/**
 * Sends a code to an email address (ADR 0051). `signIn`: to the account of this address or a new one; a guest who
 * reaches the welcome screen binds instead, as with the providers. `link`: binds it to the guest signed in now.
 * `switch`: guest rule 4, after the player confirmed.
 */
export type EmailPurpose = 'signIn' | 'link' | 'switch';
export async function requestEmailCode(purpose: EmailPurpose, email: string): Promise<EmailRequest> {
  return exclusive.run(async () => {
    const guest = (await currentSession())?.user.is_anonymous === true;
    // adding an address to a registered account needs a code from its old address too, which this flow does not ask for
    if (purpose !== 'signIn' && !guest) throw new Error('only a guest binds or switches by email');
    if (purpose === 'switch') return emailAuth.requestSwitch(email);
    return guest ? emailAuth.requestLink(email) : emailAuth.requestSignIn(email);
  });
}

/** Checks the code and finishes what requestEmailCode started. A wrong code changes nothing. */
export async function confirmEmailCode(purpose: EmailPurpose, ticket: EmailTicket, code: string): Promise<void> {
  return exclusive.run(async () => {
    if (purpose !== 'switch') return emailAuth.confirm(ticket, code);
    await keepingGuest(async () => {
      await emailAuth.confirm(ticket, code);
      return true;
    });
  });
}

/** Switch this device back to the guest progress saved by switchToExistingAccount. False if it can no longer be used. */
export async function returnToSavedGuest(): Promise<boolean> {
  const saved = await savedGuest();
  if (!saved) return false;
  // Check the saved token on a throwaway client first: a failed refresh on the main client would sign the player out
  // of the account they are using now.
  const probe = createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await probe.auth.refreshSession({ refresh_token: saved.refreshToken });
  const next = data.session;
  if (error || !next || next.user.id !== saved.userId) return false;
  const { error: setErr } = await supabase.auth.setSession({
    access_token: next.access_token,
    refresh_token: next.refresh_token,
  });
  if (setErr) return false;
  await secureStorage.removeItem(SAVED_GUEST_KEY);
  return true;
}

export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
