/**
 * Flood limits that run before anything else and never touch the database (ADR 0052). Cloudflare's rate limiting
 * bindings count in the data centre that received the request, so a flood costs a counter, not a query. They are wide:
 * no player reaches them by playing. The narrow limits of each feature stay in PostgreSQL (ratelimit.ts).
 */
import { ApiError } from '@ka/shared';
import { networkOf } from './ratelimit';

export interface EdgeLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface EdgeLimits {
  /** requests per network address per minute, signed in or not */
  network: EdgeLimiter;
  /** requests per signed-in account per minute */
  player: EdgeLimiter;
}

async function check(limiter: EdgeLimiter | undefined, key: string | null): Promise<void> {
  if (!limiter || !key) return;
  // a limiter that cannot answer must not close the game
  const { success } = await limiter.limit({ key }).catch(() => ({ success: true }));
  if (!success) throw new ApiError('RATE_LIMITED', 'too many requests', { retryAfterMs: 60_000 });
}

export const limitNetwork = (edge: EdgeLimits | null | undefined, ip: string | undefined) =>
  check(edge?.network, networkOf(ip));
export const limitPlayer = (edge: EdgeLimits | null | undefined, userId: string) => check(edge?.player, userId);
