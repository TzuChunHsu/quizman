/**
 * Native Sign in with Apple (iOS only; ADR 0035, docs/AUTH_VERIFICATION.md).
 *
 * The app makes a fresh random nonce for every request, sends its SHA-256 to Apple and the raw value to Supabase Auth
 * with the identity token, so Supabase can check that the token was issued for this request (replay protection).
 * The identity token goes to Supabase only; the one-time authorization code goes to our API, which exchanges it with
 * Apple so the account can be revoked at Apple when the player deletes it (Apple requirement for account deletion).
 * Android and the web preview never call this module: they keep the browser flow (PKCE) for Google and Facebook,
 * and Apple is not offered there.
 */
import { Platform } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { isAppleCancel, toHex } from './auth-flow.logic';

export type AppleCredential = { identityToken: string; rawNonce: string; authorizationCode: string | null };

/** True on an iOS device that supports Sign in with Apple. */
export async function nativeAppleAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    return await AppleAuthentication.isAvailableAsync();
  } catch {
    return false;
  }
}

/** Shows the Apple sheet. Null when the player cancelled it; throws on any other failure. */
export async function requestAppleCredential(): Promise<AppleCredential | null> {
  const rawNonce = toHex(Crypto.getRandomBytes(32));
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  try {
    const c = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashedNonce,
    });
    if (!c.identityToken) throw new Error('Apple 沒有回傳登入資料，請再試一次。');
    return { identityToken: c.identityToken, rawNonce, authorizationCode: c.authorizationCode ?? null };
  } catch (e) {
    if (isAppleCancel(e)) return null;
    throw e;
  }
}
