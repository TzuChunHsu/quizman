/**
 * Supabase Auth JWT verification (plan §10): issuer, audience, expiry, signature.
 * Production uses the project's JWKS (asymmetric signing keys); HS256 secret only for local/test.
 * Tokens are read from the Authorization header only — never from query strings.
 */
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { ApiError } from '@ka/shared';

export interface AuthUser {
  userId: string;
  isGuest: boolean;
  sessionId: string | null;
  email?: string; // the account's address; only used to write to the player, never logged or stored
  /** sign-in providers on the account (app_metadata.providers, set by Supabase Auth), e.g. ['apple', 'google'] */
  providers?: string[];
}

export interface AuthVerifier {
  verify(token: string): Promise<AuthUser | null>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toUser(p: JWTPayload): AuthUser | null {
  if (typeof p.sub !== 'string' || !UUID_RE.test(p.sub)) return null;
  if (p.role !== undefined && p.role !== 'authenticated') return null; // reject service_role / anon tokens
  const sessionId = typeof p.session_id === 'string' && UUID_RE.test(p.session_id) ? p.session_id : null;
  const meta = p.app_metadata as { providers?: unknown } | undefined;
  const providers = Array.isArray(meta?.providers)
    ? meta.providers.filter((x): x is string => typeof x === 'string').slice(0, 10)
    : undefined;
  const isGuest = p.is_anonymous === true;
  const email = !isGuest && typeof p.email === 'string' && p.email.includes('@') ? p.email : undefined;
  return { userId: p.sub, isGuest, sessionId, ...(email ? { email } : {}), ...(providers ? { providers } : {}) };
}

export function requireSession(user: AuthUser): string {
  if (!user.sessionId) throw new ApiError('UNAUTHORIZED', 'verified session required');
  return user.sessionId;
}

/**
 * The project's public keys, one set per isolate. The verifier itself is built anew for every request, and a key set
 * made with it would download the keys from Supabase again each time. jose reads them again after 10 minutes, or at
 * once for a key id it does not know (key rotation), and never waits for a download another request started.
 */
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
function keySet(url: string) {
  let set = keySets.get(url);
  if (!set) keySets.set(url, (set = createRemoteJWKSet(new URL(url))));
  return set;
}

export function jwksVerifier(opts: { jwksUrl: string; issuer: string; audience: string }): AuthVerifier {
  const jwks = keySet(opts.jwksUrl);
  return {
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, jwks, {
          issuer: opts.issuer,
          audience: opts.audience,
          algorithms: ['ES256', 'RS256'],
        });
        return toUser(payload);
      } catch {
        return null;
      }
    },
  };
}

export function hs256Verifier(opts: {
  secret: string;
  issuer: string;
  audience: string;
  now?: () => number;
}): AuthVerifier {
  const key = new TextEncoder().encode(opts.secret);
  return {
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, key, {
          issuer: opts.issuer,
          audience: opts.audience,
          algorithms: ['HS256'],
          currentDate: opts.now ? new Date(opts.now()) : undefined,
        });
        return toUser(payload);
      } catch {
        return null;
      }
    },
  };
}
