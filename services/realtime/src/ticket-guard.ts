/**
 * One-time ticket consumption and connection-attempt limits for a Durable Object (Stabilization Phase 2).
 *
 * consume(): atomically claim the jti in DO storage until the ticket expires. The claim survives eviction and
 * hibernation. Each ticket targets exactly one room or queue DO, which owns the claim for that ticket.
 *
 * allowAttempt(): at most `perMinute` upgrade attempts per user per DO in a sliding 60 s window (in memory; resets
 * on eviction, which only makes it more lenient). The API rate-limits ticket issuance separately.
 */

export interface TicketStore {
  claim(key: string, exp: number): Promise<boolean>;
  delete(keys: string[]): Promise<number>;
  list<T>(opts: { prefix: string; limit: number; startAfter?: string }): Promise<Map<string, T>>;
}

/**
 * Messages one socket may send per 10 s. The app sends a few a second at most; a socket that sends this many is not the
 * app, and every message waits in the same queue as the other players' answers.
 */
export const SOCKET_MESSAGES = { limit: 200, windowMs: 10_000 } as const;

/** In memory like allowAttempt(): forgotten with the socket, or on eviction. */
export class MessageMeter {
  private readonly seen = new WeakMap<object, { from: number; n: number }>();

  /** false once the socket is over the limit of its current window */
  allow(socket: object, now: number): boolean {
    let w = this.seen.get(socket);
    if (!w || now - w.from >= SOCKET_MESSAGES.windowMs) this.seen.set(socket, (w = { from: now, n: 0 }));
    return ++w.n <= SOCKET_MESSAGES.limit;
  }
}

const PREFIX = 'jti:';
const ATTEMPT_WINDOW_MS = 60_000;
const PRUNE_BATCH_SIZE = 128; // DurableObjectStorage.delete() accepts at most 128 keys.

export class TicketGuard {
  private readonly attempts = new Map<string, number[]>();
  private consumedSincePrune = 0;
  private nextAttemptSweep = 0;

  constructor(
    private readonly store: TicketStore,
    private readonly perMinute = 20,
  ) {}

  /** true exactly once per jti (until it expires); false for any replay, including concurrent ones */
  async consume(jti: string, exp: number, now: number): Promise<boolean> {
    if (!Number.isSafeInteger(exp) || exp < now) return false;
    if (!(await this.store.claim(PREFIX + jti, exp))) return false;
    if (++this.consumedSincePrune >= 50) await this.prune(now);
    return true;
  }

  allowAttempt(userId: string, now: number): boolean {
    const cutoff = now - ATTEMPT_WINDOW_MS;
    if (now >= this.nextAttemptSweep) {
      this.nextAttemptSweep = now + ATTEMPT_WINDOW_MS;
      for (const [id, times] of this.attempts) {
        if (times[times.length - 1]! <= cutoff) this.attempts.delete(id);
      }
    }
    const recent = (this.attempts.get(userId) ?? []).filter((t) => t > cutoff);
    if (recent.length >= this.perMinute) return false;
    recent.push(now);
    this.attempts.set(userId, recent);
    return true;
  }

  /** drop records of tickets that can no longer be used anyway */
  async prune(now: number): Promise<number> {
    this.consumedSincePrune = 0;
    let count = 0;
    let startAfter: string | undefined;
    for (;;) {
      const rows = [...(await this.store.list<number>({ prefix: PREFIX, startAfter, limit: PRUNE_BATCH_SIZE }))];
      const expired = rows.filter(([, exp]) => exp < now).map(([key]) => key);
      if (expired.length) count += await this.store.delete(expired);
      if (rows.length < PRUNE_BATCH_SIZE) return count;
      startAfter = rows.at(-1)![0];
    }
  }
}

/** Adapter for DurableObjectStorage (kept separate so the guard is unit-testable without workerd). */
export function doTicketStore(storage: DurableObjectStorage): TicketStore {
  return {
    claim: (key, exp) =>
      storage.transaction(async (txn) => {
        if ((await txn.get(key)) !== undefined) return false;
        await txn.put(key, exp);
        return true;
      }),
    delete: (keys) => storage.delete(keys),
    list: (opts) => storage.list({ ...opts, noCache: true }),
  };
}
