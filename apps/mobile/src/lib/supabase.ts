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

export const supabase = createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseAnonKey, {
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
export async function signInWithProvider(provider: 'apple' | 'google' | 'facebook') {
  const redirectTo = Linking.createURL('auth-callback');
  const { data: session } = await supabase.auth.getSession();
  const linking = session.session?.user.is_anonymous === true;
  const { data, error } = linking
    ? await supabase.auth.linkIdentity({ provider, options: { redirectTo, skipBrowserRedirect: true } })
    : await supabase.auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true } });
  if (error || !data?.url) throw error ?? new Error('no auth url');
  const res = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (res.type !== 'success') return false;
  const code = new URL(res.url).searchParams.get('code');
  if (!code) return false;
  const { error: exErr } = await supabase.auth.exchangeCodeForSession(code);
  if (exErr) throw exErr;
  return true;
}

export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
