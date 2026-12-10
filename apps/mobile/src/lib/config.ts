import Constants from 'expo-constants';

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;

export const APP_CONFIG = {
  apiUrl: String(process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? ''),
  supabaseUrl: String(process.env.EXPO_PUBLIC_SUPABASE_URL ?? extra.supabaseUrl ?? ''),
  /** the PUBLIC anon key only — never service_role */
  supabaseAnonKey: String(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? extra.supabaseAnonKey ?? ''),
  revenuecatAppleKey: String(process.env.EXPO_PUBLIC_RC_APPLE_KEY ?? extra.revenuecatAppleKey ?? ''),
  revenuecatGoogleKey: String(process.env.EXPO_PUBLIC_RC_GOOGLE_KEY ?? extra.revenuecatGoogleKey ?? ''),
  localLogin: __DEV__ && process.env.EXPO_PUBLIC_LOCAL_LOGIN === '1',
  protocol: Number(extra.protocol ?? 1),
  appVersion: Constants.expoConfig?.version ?? '0.0.0',
};
