/** Fixed-window limiter in PostgreSQL (atomic upsert). Coarse, per-actor; edge rate limiting can sit in front. */
import type { AnySql } from '@ka/db';
import { ApiError } from '@ka/shared';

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
