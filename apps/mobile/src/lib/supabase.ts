/**
 * Supabase Auth only (no table access from the app — game data goes through the API).
 * Session tokens are kept in SecureStore. Guests use anonymous sign-in and can later link Apple/Google/Facebook
 * on the SAME user id, so progress is preserved (plan §04.1).
 */
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { APP_CONFIG } from './config';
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

/** OAuth via the system browser (PKCE). Native Sign in with Apple can replace this after the device POC (T01-V14). */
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
    if (exErr.code === 'identity_already_exists') return { kind: 'identity_exists' };
    throw exErr;
  }
  return out;
}

/**
 * Sign in, or for a guest link the provider on the SAME user id. Returns true when done, false when cancelled.
 * Throws when a guest's provider account already belongs to another user; screens that offer linking use
 * linkProvider instead so the player can choose (guest rule 4).
 */
export async function signInWithProvider(provider: Provider) {
  const { data: session } = await supabase.auth.getSession();
  const out = await runOAuth(provider, session.session?.user.is_anonymous === true);
  if (out.kind === 'error') throw new Error(out.message);
  if (out.kind === 'identity_exists') throw new Error('這個帳號已經綁在另一個 QuizMan 帳號上。');
  return out.kind === 'linked';
}

/** Guest linking that reports an existing account instead of failing, so the app can ask the player what to do. */
export async function linkProvider(provider: Provider): Promise<'linked' | 'cancelled' | 'identity_exists'> {
  const { data: session } = await supabase.auth.getSession();
  const out = await runOAuth(provider, session.session?.user.is_anonymous === true);
  if (out.kind === 'error') throw new Error(out.message);
  return out.kind;
}

const SAVED_GUEST_KEY = 'quizman.savedGuest';

export async function savedGuest(): Promise<SavedGuest | null> {
  return parseSavedGuest(await secureStorage.getItem(SAVED_GUEST_KEY));
}

/**
 * Guest rule 4: after the player confirmed, sign in to the provider's existing account. Nothing is merged and nothing
 * is deleted. The guest session is not signed out (that would revoke it); its refresh token is kept in SecureStore so
 * returnToSavedGuest can bring the guest progress back on this device. Returns false if the player cancelled, in
 * which case the guest stays signed in and nothing is saved.
 */
export async function switchToExistingAccount(provider: Provider): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  if (!s?.user.is_anonymous) throw new Error('只有訪客可以切換到既有帳號。');
  // a token refresh between saving and signing in would leave a used refresh token behind
  await supabase.auth.stopAutoRefresh();
  try {
    const saved: SavedGuest = { userId: s.user.id, refreshToken: s.refresh_token, savedAt: Date.now() };
    await secureStorage.setItem(SAVED_GUEST_KEY, JSON.stringify(saved));
    const out = await runOAuth(provider, false);
    if (out.kind === 'error') throw new Error(out.message);
    if (out.kind !== 'linked') {
      await secureStorage.removeItem(SAVED_GUEST_KEY);
      return false;
    }
    return true;
  } catch (e) {
    await secureStorage.removeItem(SAVED_GUEST_KEY);
    throw e;
  } finally {
    await supabase.auth.startAutoRefresh();
  }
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
