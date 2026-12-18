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
  email?: string; // never logged or stored in CMS projections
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
  return { userId: p.sub, isGuest: p.is_anonymous === true, sessionId, ...(providers ? { providers } : {}) };
}

export function requireSession(user: AuthUser): string {
  if (!user.sessionId) throw new ApiError('UNAUTHORIZED', 'verified session required');
  return user.sessionId;
}

export function jwksVerifier(opts: { jwksUrl: string; issuer: string; audience: string }): AuthVerifier {
  const jwks = createRemoteJWKSet(new URL(opts.jwksUrl));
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
