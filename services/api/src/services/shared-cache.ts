/**
 * Answers that are the same for every player, kept in the isolate's memory (docs/SERVER_LOAD.md).
 *
 * Production opens a new database client for every request, so nothing may be cached per client or in a closure of one
 * request: such a cache never has a hit. A `SharedCache` is a module constant and lives as long as the isolate does.
 * It keeps resolved values only, never a promise, because one request must not wait for the I/O of another (Workers).
 * Nothing that belongs to one player goes in here.
 */
const caches: { clear(): void }[] = [];

/** How long the others go on with the old answer while one request reads the new one. */
const REFRESH_MS = 5_000;

interface Entry<T> {
  from: number;
  until: number;
  value: T;
  /** set while a request reads a new value */
  refreshing?: number;
}

export class SharedCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(
    private readonly ttlMs: number,
    /** entries kept; the oldest one goes first */
    private readonly max = 16,
  ) {
    caches.push(this);
  }

  peek(key: string, now: number): T | undefined {
    const hit = this.entries.get(key);
    return hit && now >= hit.from && now < hit.until ? hit.value : undefined;
  }

  set(key: string, value: T, now: number, ttlMs = this.ttlMs): void {
    this.entries.delete(key);
    this.entries.set(key, { from: now, until: now + ttlMs, value });
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value!);
  }

  /**
   * The value, read again once it is too old. When many requests meet an old value at once, the first one reads and the
   * rest get the old value for that moment (never one older than twice its time), so an expiry is one query and not a
   * hundred. `ttlOf` may keep a value that was slow to read for longer.
   */
  async get(key: string, now: number, load: () => Promise<T>, ttlOf?: (tookMs: number) => number): Promise<T> {
    const hit = this.peek(key, now);
    if (hit !== undefined) return hit;
    const old = this.entries.get(key);
    if (old && now >= old.from) {
      const age = now - old.until;
      if (old.refreshing !== undefined && now < old.refreshing + REFRESH_MS && age < old.until - old.from)
        return old.value;
      old.refreshing = now;
    }
    const started = Date.now();
    const value = await load();
    this.set(key, value, now, ttlOf?.(Date.now() - started));
    return value;
  }

  clear(): void {
    this.entries.clear();
  }
}

/** A new release in this isolate, and tests: every shared answer is read again. */
export function clearSharedCaches(): void {
  for (const cache of caches) cache.clear();
}
