/**
 * Sign in with Apple token revocation (ADR 0035, docs/ACCOUNT_DELETION_BOUNDARY.md).
 *
 * Apple asks apps that offer Sign in with Apple and account deletion to revoke the user's Apple tokens when the
 * account is deleted. Supabase Auth does not keep Apple's refresh token after a native sign-in, so the app sends us
 * the one-time authorization code right after it signs in; we exchange it at Apple (server to server, with a
 * client secret signed by the Sign in with Apple key), keep only the refresh token, sealed with AES-GCM, and revoke it
 * when the account deletion job runs. Revocation is best effort and never blocks or undoes a deletion.
 *
 * Everything here needs Worker secrets the Owner sets (APPLE_TEAM_ID, APPLE_SIGNIN_KEY_ID, APPLE_SIGNIN_PRIVATE_KEY,
 * APPLE_SIGNIN_TOKEN_KEY) plus APPLE_BUNDLE_ID; without any of them the feature is off. The private key and the
 * sealing key are never logged, stored in the database or sent to the CMS.
 */

export const APPLE_ID_ORIGIN = 'https://appleid.apple.com';
const CLIENT_SECRET_TTL_S = 300;

export interface AppleSignInBindings {
  APPLE_BUNDLE_ID?: string;
  APPLE_TEAM_ID?: string;
  APPLE_SIGNIN_KEY_ID?: string;
  APPLE_SIGNIN_PRIVATE_KEY?: string;
  /** base64 of 32 random bytes; seals the stored refresh tokens */
  APPLE_SIGNIN_TOKEN_KEY?: string;
}

export interface AppleSignInConfig {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKeyPem: string;
  tokenKeyB64: string;
}

/** A failed call to Apple. `retryable` is false when Apple rejected the request itself (bad or used code). */
export class AppleSignInError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AppleSignInError';
  }
}

export interface AppleSignInClient {
  readonly clientId: string;
  /** Exchanges a one-time authorization code; returns Apple's refresh token and the Apple user id it belongs to. */
  exchange(code: string): Promise<{ refreshToken: string; appleSub: string }>;
  /** Revokes a refresh token at Apple, which also ends the app's Sign in with Apple authorization for that user. */
  revoke(refreshToken: string): Promise<void>;
  seal(plain: string): Promise<string>;
  open(sealed: string): Promise<string>;
}

/** Null unless every binding is present and well formed; a missing value turns the feature off, never the Worker. */
export function appleSignInConfig(env: AppleSignInBindings): AppleSignInConfig | null {
  const clientId = env.APPLE_BUNDLE_ID?.trim();
  const teamId = env.APPLE_TEAM_ID?.trim();
  const keyId = env.APPLE_SIGNIN_KEY_ID?.trim();
  const privateKeyPem = env.APPLE_SIGNIN_PRIVATE_KEY;
  const tokenKeyB64 = env.APPLE_SIGNIN_TOKEN_KEY?.trim();
  if (!clientId || !teamId || !keyId || !privateKeyPem || !tokenKeyB64) return null;
  if (!/^[A-Za-z0-9.-]{3,155}$/.test(clientId)) return null;
  if (!/^[A-Z0-9]{10}$/.test(teamId) || !/^[A-Z0-9]{10}$/.test(keyId)) return null;
  let raw: Uint8Array;
  try {
    raw = fromB64(tokenKeyB64);
  } catch {
    return null;
  }
  if (raw.length !== 32) return null;
  return { clientId, teamId, keyId, privateKeyPem, tokenKeyB64 };
}

function fromB64(s: string): Uint8Array {
  const norm = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const b64urlText = (s: string) => b64url(new TextEncoder().encode(s));

function pemToPkcs8(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\\n/g, '')
    .replace(/\s+/g, '');
  return fromB64(body);
}

/** Reads a JWT payload without checking its signature (used only on a token Apple returned to us directly). */
function jwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split('.')[1];
  if (!part) throw new AppleSignInError('Apple returned a malformed id_token', false);
  try {
    return JSON.parse(new TextDecoder().decode(fromB64(part))) as Record<string, unknown>;
  } catch {
    throw new AppleSignInError('Apple returned a malformed id_token', false);
  }
}

export function createAppleSignInClient(
  cfg: AppleSignInConfig,
  fetcher: typeof fetch = fetch,
  clock: () => number = Date.now,
): AppleSignInClient {
  let signingKey: Promise<CryptoKey> | null = null;
  let sealingKey: Promise<CryptoKey> | null = null;
  const signKey = () =>
    (signingKey ??= crypto.subtle
      .importKey('pkcs8', pemToPkcs8(cfg.privateKeyPem), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
      .catch((e) => {
        signingKey = null;
        throw e;
      }));
  const sealKey = () =>
    (sealingKey ??= crypto.subtle.importKey('raw', fromB64(cfg.tokenKeyB64), { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ]));

  /** ES256 client secret for appleid.apple.com (iss team, sub client id, aud Apple, five minutes). */
  async function clientSecret(): Promise<string> {
    const nowS = Math.floor(clock() / 1000);
    const header = b64urlText(JSON.stringify({ alg: 'ES256', kid: cfg.keyId }));
    const payload = b64urlText(
      JSON.stringify({
        iss: cfg.teamId,
        iat: nowS,
        exp: nowS + CLIENT_SECRET_TTL_S,
        aud: APPLE_ID_ORIGIN,
        sub: cfg.clientId,
      }),
    );
    const sig = new Uint8Array(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        await signKey(),
        new TextEncoder().encode(`${header}.${payload}`),
      ),
    );
    return `${header}.${payload}.${b64url(sig)}`;
  }

  async function post(path: string, form: Record<string, string>): Promise<Response> {
    let res: Response;
    try {
      res = await fetcher(`${APPLE_ID_ORIGIN}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
      });
    } catch {
      throw new AppleSignInError('Apple could not be reached', true);
    }
    return res;
  }

  return {
    clientId: cfg.clientId,
    async exchange(code) {
      const res = await post('/auth/token', {
        client_id: cfg.clientId,
        client_secret: await clientSecret(),
        code,
        grant_type: 'authorization_code',
      });
      if (!res.ok) throw new AppleSignInError('Apple refused the authorization code', res.status >= 500, res.status);
      const body = (await res.json().catch(() => null)) as { refresh_token?: unknown; id_token?: unknown } | null;
      if (typeof body?.refresh_token !== 'string' || typeof body.id_token !== 'string')
        throw new AppleSignInError('Apple returned no refresh token', false);
      const claims = jwtPayload(body.id_token);
      const aud = claims.aud;
      if (
        claims.iss !== APPLE_ID_ORIGIN ||
        !(aud === cfg.clientId || (Array.isArray(aud) && aud.includes(cfg.clientId)))
      )
        throw new AppleSignInError('Apple id_token was issued for another client', false);
      if (typeof claims.sub !== 'string' || !claims.sub)
        throw new AppleSignInError('Apple id_token has no subject', false);
      return { refreshToken: body.refresh_token, appleSub: claims.sub };
    },
    async revoke(refreshToken) {
      const res = await post('/auth/revoke', {
        client_id: cfg.clientId,
        client_secret: await clientSecret(),
        token: refreshToken,
        token_type_hint: 'refresh_token',
      });
      if (!res.ok)
        throw new AppleSignInError('Apple refused the revocation', res.status >= 500 || res.status === 429, res.status);
    },
    async seal(plain) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(
        await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(), new TextEncoder().encode(plain)),
      );
      const out = new Uint8Array(iv.length + ct.length);
      out.set(iv);
      out.set(ct, iv.length);
      return b64url(out);
    },
    async open(sealed) {
      const raw = fromB64(sealed);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await sealKey(), raw.slice(12));
      return new TextDecoder().decode(pt);
    },
  };
}
