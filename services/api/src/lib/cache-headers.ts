/**
 * API Cache-Control & Multi-Tier Abuse Protection Policies (V5 Part G: G05, G08).
 *
 * - Public catalog/config/theme thumbnails use CDN-friendly Cache-Control with ETag support.
 * - Private player state (wallet, purchases, entitlements, ranked) strictly uses `private, no-store` so
 *   intermediaries never cache sensitive data across players or serve stale balances.
 */

export type CacheClass =
  | 'PUBLIC_IMMUTABLE_ASSET'
  | 'PUBLIC_CATALOG'
  | 'PUBLIC_LEADERBOARD'
  | 'PRIVATE_PROFILE'
  | 'PRIVATE_SENSITIVE';

export const CACHE_CONTROL_HEADERS: Record<CacheClass, string> = {
  PUBLIC_IMMUTABLE_ASSET: 'public, max-age=31536000, immutable',
  PUBLIC_CATALOG: 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
  PUBLIC_LEADERBOARD: 'public, max-age=15, s-maxage=30, stale-while-revalidate=30',
  PRIVATE_PROFILE: 'private, max-age=15, must-revalidate',
  PRIVATE_SENSITIVE: 'private, no-store, max-age=0',
};

export function cacheHeadersFor(kind: CacheClass, etag?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Cache-Control': CACHE_CONTROL_HEADERS[kind],
  };
  if (kind === 'PRIVATE_PROFILE' || kind === 'PRIVATE_SENSITIVE') {
    headers.Vary = 'Authorization';
  }
  if (etag && kind !== 'PRIVATE_SENSITIVE') {
    headers.ETag = etag.startsWith('"') ? etag : `"${etag}"`;
  }
  return headers;
}

/** Check HTTP If-None-Match against a current ETag for 304 Not Modified responses (G01). */
export function isEtagMatch(ifNoneMatch: string | null | undefined, currentEtag: string): boolean {
  if (!ifNoneMatch) return false;
  const clean = (s: string) => s.trim().replace(/^W\//, '').replace(/^"|"$/g, '');
  const target = clean(currentEtag);
  return ifNoneMatch.split(',').some((part) => clean(part) === target || part.trim() === '*');
}

/** Configurable multi-tier abuse & cost protection limits (G08). Never uses IP as sole player identity. */
export interface AbuseProtectionLimits {
  perIpRequestsPerMin: number;
  perAccountRequestsPerMin: number;
  perRoomCreatesPerHour: number;
  perAccountCandidateSubmissionsPerDay: number;
  maxWsMessagesPer10s: number;
  maxWsPayloadBytes: number;
  maxConcurrentSessionsPerAccount: number;
  maxRoomLifetimeMs: number;
  maxThemeDownloadsPerHour: number;
}

export const DEFAULT_ABUSE_PROTECTION_LIMITS: AbuseProtectionLimits = {
  perIpRequestsPerMin: 240,
  perAccountRequestsPerMin: 120,
  perRoomCreatesPerHour: 20,
  perAccountCandidateSubmissionsPerDay: 50,
  maxWsMessagesPer10s: 30,
  maxWsPayloadBytes: 8 * 1024,
  maxConcurrentSessionsPerAccount: 2,
  maxRoomLifetimeMs: 3_600_000,
  maxThemeDownloadsPerHour: 60,
};
