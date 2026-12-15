/**
 * Mobile Network Request Optimizer (V5 Part H: H1, H2).
 *
 * - Deduplicates identical in-flight GET requests to prevent mount storms.
 * - Supports ETag (`If-None-Match` -> 304 Not Modified) and genuine Stale-While-Revalidate caching.
 * - Scopes cache keys by user identity, auth scope, locale, market, and resource version (H2);
 *   `clearPrivateCache()` purges all user-scoped entries on logout or account switch.
 * - Supports AbortController, per-request timeout, bounded exponential backoff with randomized jitter,
 *   and server `Retry-After` headers.
 * - Suppresses non-essential fetches when app is in background — even when no cached response exists.
 * - Enforces bounded LRU cache capacity.
 */

export type CacheScope = 'public' | 'private';

export interface CachedResponse<T> {
  data: T;
  etag?: string;
  scope: CacheScope;
  fetchedAt: number;
  staleAt: number;
  swrUntil: number;
}

export interface FetchResult<T> {
  status: number;
  data?: T;
  etag?: string;
  /** Optional Retry-After delay in milliseconds parsed from HTTP `Retry-After` header. */
  retryAfterMs?: number;
}

export interface RequestOptimizerOptions {
  defaultTimeoutMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  maxEntries: number;
  /** Optional jitter provider (0..1) for deterministic testing. */
  jitter?: () => number;
  /** Optional sleep function for deterministic testing. */
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_OPTIMIZER_OPTIONS: RequestOptimizerOptions = {
  defaultTimeoutMs: 10_000,
  maxRetries: 3,
  baseBackoffMs: 300,
  maxBackoffMs: 5_000,
  maxEntries: 128,
  jitter: Math.random,
};

export class BackgroundSuppressedError extends Error {
  readonly code = 'BACKGROUND_SUPPRESSED';
  constructor(key: string) {
    super(`non-essential request suppressed while app is in background: ${key}`);
  }
}

export function buildScopedCacheKey(parts: {
  path: string;
  scope: CacheScope;
  userId?: string | null;
  locale?: string;
  market?: string;
  version?: string;
}): string {
  const actor = parts.scope === 'private' ? `u:${parts.userId ?? 'anon'}` : 'pub';
  return `${actor}|${parts.locale ?? 'zh-TW'}|${parts.market ?? 'TW'}|${parts.version ?? '1'}|${parts.path}`;
}

export function parseRetryAfterMs(header: string | null | undefined, nowMs = Date.now()): number | undefined {
  if (!header) return undefined;
  const secs = Number(header.trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.min(60_000, Math.round(secs * 1000));
  const parsed = Date.parse(header);
  if (Number.isFinite(parsed)) return Math.max(0, Math.min(60_000, parsed - nowMs));
  return undefined;
}

export function computeBackoffMs(
  attempt: number,
  baseMs: number,
  maxMs: number,
  jitterFn: () => number = () => 0.5,
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, attempt));
  const jitter = Math.max(0, Math.min(1, jitterFn()));
  return Math.round(exp * (0.5 + 0.5 * jitter));
}

export class MobileRequestOptimizer {
  private inFlight = new Map<string, Promise<unknown>>();
  private cache = new Map<string, CachedResponse<unknown>>();
  private isBackground = false;
  private privateGeneration = 0;

  constructor(private options: RequestOptimizerOptions = DEFAULT_OPTIMIZER_OPTIONS) {}

  setAppBackground(background: boolean): void {
    this.isBackground = background;
  }

  getCached<T>(key: string): CachedResponse<T> | null {
    return (this.cache.get(key) as CachedResponse<T> | undefined) ?? null;
  }

  cacheSize(): number {
    return this.cache.size;
  }

  clearCache(): void {
    this.privateGeneration++;
    this.cache.clear();
  }

  /** Purge all user-scoped/private entries on logout or account switch (H2). */
  clearPrivateCache(): void {
    this.privateGeneration++;
    for (const [k, v] of this.cache) {
      if (v.scope === 'private') this.cache.delete(k);
    }
  }

  private setCache<T>(key: string, entry: CachedResponse<T>): void {
    // Refresh insertion order for LRU eviction
    if (this.cache.has(key)) this.cache.delete(key);
    this.cache.set(key, entry);
    const max = Math.max(1, this.options.maxEntries ?? 128);
    while (this.cache.size > max) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  /**
   * Execute a deduplicated, ETag-aware, SWR-capable GET request with bounded retries and background suppression.
   */
  async get<T>(
    key: string,
    fetcher: (opts: { signal: AbortSignal; ifNoneMatch?: string }) => Promise<FetchResult<T>>,
    opts: {
      ttlMs?: number;
      swrWindowMs?: number;
      nowMs?: number;
      nonEssential?: boolean;
      scope?: CacheScope;
      timeoutMs?: number;
      maxRetries?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<{ data: T; fromCache: boolean; notModified: boolean }> {
    const now = opts.nowMs ?? Date.now();
    const scope: CacheScope = opts.scope ?? 'public';
    const cached = this.cache.get(key) as CachedResponse<T> | undefined;

    // Background suppression works even when no cached entry exists (H1)
    if (opts.nonEssential && this.isBackground) {
      if (cached) {
        return { data: cached.data, fromCache: true, notModified: false };
      }
      throw new BackgroundSuppressedError(key);
    }

    // Fresh cache hit
    if (cached && now < cached.staleAt) {
      return { data: cached.data, fromCache: true, notModified: false };
    }

    // Genuine Stale-While-Revalidate: serve stale immediately and revalidate asynchronously
    if (cached && now < cached.swrUntil) {
      if (!this.inFlight.has(key)) {
        void this.fetchWithRetry(key, fetcher, cached, scope, opts, now).catch(() => undefined);
      }
      return { data: cached.data, fromCache: true, notModified: false };
    }

    return this.fetchWithRetry(key, fetcher, cached, scope, opts, now);
  }

  private fetchWithRetry<T>(
    key: string,
    fetcher: (opts: { signal: AbortSignal; ifNoneMatch?: string }) => Promise<FetchResult<T>>,
    cached: CachedResponse<T> | undefined,
    scope: CacheScope,
    opts: {
      ttlMs?: number;
      swrWindowMs?: number;
      timeoutMs?: number;
      maxRetries?: number;
      signal?: AbortSignal;
    },
    now: number,
  ): Promise<{ data: T; fromCache: boolean; notModified: boolean }> {
    const generation = this.privateGeneration;
    const flightKey = scope === 'private' ? `${key}|generation:${generation}` : key;
    const existing = this.inFlight.get(flightKey) as
      | Promise<{ data: T; fromCache: boolean; notModified: boolean }>
      | undefined;
    if (existing) return existing;

    const maxRetries = opts.maxRetries ?? this.options.maxRetries;
    const sleep = this.options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

    const writeCache = (entry: CachedResponse<T>) => {
      if (scope === 'public' || generation === this.privateGeneration) this.setCache(key, entry);
    };
    const run = (async () => {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const controller = new AbortController();
        const timeoutMs = opts.timeoutMs ?? this.options.defaultTimeoutMs;
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const onExternalAbort = () => controller.abort();
        opts.signal?.addEventListener('abort', onExternalAbort, { once: true });

        try {
          const res = await fetcher({ signal: controller.signal, ifNoneMatch: cached?.etag });
          if (res.status === 304 && cached) {
            const ttl = opts.ttlMs ?? 30_000;
            const swr = opts.swrWindowMs ?? 0;
            writeCache({
              ...cached,
              fetchedAt: now,
              staleAt: now + ttl,
              swrUntil: now + ttl + swr,
            });
            return { data: cached.data, fromCache: true, notModified: true };
          }
          if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
            const delay =
              res.retryAfterMs ??
              computeBackoffMs(attempt, this.options.baseBackoffMs, this.options.maxBackoffMs, this.options.jitter);
            await sleep(delay);
            continue;
          }
          if (res.data === undefined) {
            throw new Error(`empty response for ${key} (status ${res.status})`);
          }
          const ttl = opts.ttlMs ?? 30_000;
          const swr = opts.swrWindowMs ?? 0;
          writeCache({
            data: res.data,
            etag: res.etag ?? cached?.etag,
            scope,
            fetchedAt: now,
            staleAt: now + ttl,
            swrUntil: now + ttl + swr,
          });
          return { data: res.data, fromCache: false, notModified: false };
        } catch (err) {
          lastErr = err;
          if (opts.signal?.aborted || attempt >= maxRetries) throw err;
          const delay = computeBackoffMs(
            attempt,
            this.options.baseBackoffMs,
            this.options.maxBackoffMs,
            this.options.jitter,
          );
          await sleep(delay);
        } finally {
          clearTimeout(timer);
          opts.signal?.removeEventListener('abort', onExternalAbort);
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(`request failed for ${key}`);
    })().finally(() => {
      this.inFlight.delete(flightKey);
    });

    this.inFlight.set(flightKey, run);
    return run;
  }
}
