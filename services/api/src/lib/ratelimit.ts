/** Fixed-window limiter in PostgreSQL (atomic upsert). Coarse, per-actor; edge rate limiting can sit in front. */
import type { AnySql } from '@ka/db';
import { ApiError, sha256 } from '@ka/shared';

/**
 * Buckets whose counters may be lost on a database crash (Owner approval 2026-12-11, condition: only short-lived,
 * non-critical API flood limits). They live in ops.rate_limits_ephemeral, an UNLOGGED table that PostgreSQL empties
 * during crash recovery. Losing them lets a player send at most one more window of these requests, all of which the
 * server still judges in full (deadlines, revisions, idempotency, rewards):
 *  - answer       120 per minute per player: solo answer submissions
 *  - room.ticket   30 per minute per player: realtime tickets for rooms the player already joined
 *  - queue         30 per 10 minutes per player: ranked queue tickets
 * Every other bucket stays in ops.rate_limits (logged, crash-safe): nickname changes, guest mail claims and guest runs
 * per network address (economy abuse), room creation, room joins (code enumeration), reports, support requests.
 * Coins, purchases, rewards, daily quotas and idempotency never go through this limiter at all.
 */
export const EPHEMERAL_BUCKETS: ReadonlySet<string> = new Set(['answer', 'room.ticket', 'queue']);

/** Whether migration 0028 created ops.rate_limits_ephemeral; checked at most once per isolate every 5 minutes. */
let ephemeralTable: { ok: boolean; checkedAt: number } | null = null;
const RECHECK_MS = 5 * 60_000;

export async function ephemeralLimiterAvailable(sql: AnySql, now: number): Promise<boolean> {
  if (ephemeralTable && now - ephemeralTable.checkedAt >= 0 && now - ephemeralTable.checkedAt < RECHECK_MS)
    return ephemeralTable.ok;
  // to_regclass never raises, so this is safe inside a caller's transaction.
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('ops.rate_limits_ephemeral') IS NOT NULL AS ok`;
  ephemeralTable = { ok: !!row?.ok, checkedAt: now };
  return ephemeralTable.ok;
}

/** Tests only: forget the cached table check. */
export function resetRateLimitTableCache(): void {
  ephemeralTable = null;
}

export async function rateLimit(
  sql: AnySql,
  actor: string,
  bucket: string,
  limit: number,
  windowMs: number,
  now: number,
): Promise<void> {
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const ephemeral = EPHEMERAL_BUCKETS.has(bucket) && (await ephemeralLimiterAvailable(sql, now));
  const [row] = ephemeral
    ? await sql<{ hits: number }[]>`
    INSERT INTO ops.rate_limits_ephemeral (actor, bucket, window_start, hits) VALUES (${actor}, ${bucket}, ${windowStart}, 1)
    ON CONFLICT (actor, bucket, window_start) DO UPDATE SET hits = ops.rate_limits_ephemeral.hits + 1
    RETURNING hits`
    : await sql<{ hits: number }[]>`
    INSERT INTO ops.rate_limits (actor, bucket, window_start, hits) VALUES (${actor}, ${bucket}, ${windowStart}, 1)
    ON CONFLICT (actor, bucket, window_start) DO UPDATE SET hits = ops.rate_limits.hits + 1
    RETURNING hits`;
  if (row && row.hits > limit)
    throw new ApiError('RATE_LIMITED', 'too many requests', { retryAfterMs: windowStart.getTime() + windowMs - now });
}

/**
 * Network key for per-address limits (B11): Cloudflare's CF-Connecting-IP, hashed so ops.rate_limits never holds a
 * raw address (rows are pruned after a day). null where the header is absent (local dev, tests without it), in which
 * case only the per-user limit applies.
 */
export async function networkKey(header: string | undefined): Promise<string | null> {
  const ip = header?.trim();
  if (!ip || ip.length > 64) return null;
  return `ip:${(await sha256(`ka-rate-limit:${ip}`)).slice(0, 32)}`;
}
