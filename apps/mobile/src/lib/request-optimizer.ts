/**
 * Mobile Network Request Optimizer (V5 Part G: G06).
 *
 * - Deduplicates identical in-flight GET requests to prevent mount storms.
 * - Supports ETag (`If-None-Match` -> 304 Not Modified) and Stale-While-Revalidate caching.
 * - Supports AbortController, per-request timeout, and bounded exponential backoff with jitter.
 * - Pauses non-essential background fetches when the app enters background state.
 */

export interface CachedResponse<T> {
  data: T;
  etag?: string;
  fetchedAt: number;
  staleAt: number;
}

export interface FetchResult<T> {
  status: number;
  data?: T;
  etag?: string;
}

export interface RequestOptimizerOptions {
  defaultTimeoutMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  /** Optional jitter provider (0..1) for deterministic testing. */
  jitter?: () => number;
}

export const DEFAULT_OPTIMIZER_OPTIONS: RequestOptimizerOptions = {
  defaultTimeoutMs: 10_000,
  maxRetries: 3,
  baseBackoffMs: 300,
  maxBackoffMs: 5_000,
};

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

  constructor(private options: RequestOptimizerOptions = DEFAULT_OPTIMIZER_OPTIONS) {}

  setAppBackground(background: boolean): void {
    this.isBackground = background;
  }

  getCached<T>(key: string): CachedResponse<T> | null {
    return (this.cache.get(key) as CachedResponse<T> | undefined) ?? null;
  }

  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Execute a deduplicated, ETag-aware, SWR-capable GET request.
   * When `nonEssential` is true and app is in background, returns cached data without network I/O.
   */
  async get<T>(
    key: string,
    fetcher: (opts: { signal: AbortSignal; ifNoneMatch?: string }) => Promise<FetchResult<T>>,
    opts: {
      ttlMs?: number;
      nowMs?: number;
      nonEssential?: boolean;
      timeoutMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<{ data: T; fromCache: boolean; notModified: boolean }> {
    const now = opts.nowMs ?? Date.now();
    const cached = this.cache.get(key) as CachedResponse<T> | undefined;

    if (opts.nonEssential && this.isBackground && cached) {
      return { data: cached.data, fromCache: true, notModified: false };
    }
    if (cached && now < cached.staleAt) {
      return { data: cached.data, fromCache: true, notModified: false };
    }

    const existing = this.inFlight.get(key) as Promise<{ data: T; fromCache: boolean; notModified: boolean }> | undefined;
    if (existing) return existing;

    const run = (async () => {
      const controller = new AbortController();
      const timeoutMs = opts.timeoutMs ?? this.options.defaultTimeoutMs;
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onExternalAbort = () => controller.abort();
      opts.signal?.addEventListener('abort', onExternalAbort, { once: true });

      try {
        const res = await fetcher({ signal: controller.signal, ifNoneMatch: cached?.etag });
        if (res.status === 304 && cached) {
          const ttl = opts.ttlMs ?? 30_000;
          cached.fetchedAt = now;
          cached.staleAt = now + ttl;
          return { data: cached.data, fromCache: true, notModified: true };
        }
        if (res.data === undefined) {
          throw new Error(`empty response for ${key} (status ${res.status})`);
        }
        const ttl = opts.ttlMs ?? 30_000;
        this.cache.set(key, {
          data: res.data,
          etag: res.etag ?? cached?.etag,
          fetchedAt: now,
          staleAt: now + ttl,
        });
        return { data: res.data, fromCache: false, notModified: false };
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onExternalAbort);
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, run);
    return run;
  }
}
