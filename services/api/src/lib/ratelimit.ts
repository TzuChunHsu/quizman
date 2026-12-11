/** Fixed-window limiter in PostgreSQL (atomic upsert). Coarse, per-actor; edge rate limiting can sit in front. */
import type { AnySql } from '@ka/db';
import { ApiError, sha256 } from '@ka/shared';

export async function rateLimit(
  sql: AnySql,
  actor: string,
  bucket: string,
  limit: number,
  windowMs: number,
  now: number,
): Promise<void> {
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const [row] = await sql<{ hits: number }[]>`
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
