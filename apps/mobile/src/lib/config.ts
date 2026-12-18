import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { pickSupabaseKey } from './supabase-key.logic';

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;

export const APP_CONFIG = {
  apiUrl: String(process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? ''),
  supabaseUrl: String(process.env.EXPO_PUBLIC_SUPABASE_URL ?? extra.supabaseUrl ?? ''),
  /** the PUBLIC publishable key (or legacy anon key) only; a secret or service_role key throws */
  supabaseKey: pickSupabaseKey(
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || String(extra.supabasePublishableKey ?? ''),
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || String(extra.supabaseAnonKey ?? ''),
  ),
  revenuecatAppleKey: String(process.env.EXPO_PUBLIC_RC_APPLE_KEY ?? extra.revenuecatAppleKey ?? ''),
  revenuecatGoogleKey: String(process.env.EXPO_PUBLIC_RC_GOOGLE_KEY ?? extra.revenuecatGoogleKey ?? ''),
  /** Owner-provided legal pages (https); no row is shown in Settings while unset */
  privacyUrl: String(process.env.EXPO_PUBLIC_PRIVACY_URL ?? extra.privacyUrl ?? ''),
  termsUrl: String(process.env.EXPO_PUBLIC_TERMS_URL ?? extra.termsUrl ?? ''),
  /** invitation domain for friend code links (https://<host>/f/CODE); empty when the build has none */
  inviteHost: typeof extra.inviteHost === 'string' ? extra.inviteHost : '',
  localLogin: __DEV__ && process.env.EXPO_PUBLIC_LOCAL_LOGIN === '1',
  protocol: Number(extra.protocol ?? 1),
  appVersion: Constants.expoConfig?.version ?? '0.0.0',
  /** sent as X-Client-Platform so the server can target notices and store rules; web sends nothing */
  platform: Platform.OS === 'android' || Platform.OS === 'ios' ? Platform.OS : undefined,
};
