/** Stateless HTTP transport helpers. TanStack Query owns all server-state caching. */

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

/** Bound each request without adding a second cache or a second retry engine. */
export async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs = 10_000,
): Promise<Response> {
  const controller = new AbortController();
  const parent = init.signal;
  const abort = () => controller.abort();
  if (parent?.aborted) abort();
  parent?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', abort);
  }
}

export interface ConditionalValue<T> {
  data: T;
  etag?: string;
}

/** A 304 reuses the value owned by the caller, never an independent transport cache. */
export function resolveConditionalValue<T>(
  status: number,
  etag: string | undefined,
  previous: ConditionalValue<T> | undefined,
  data?: T,
): ConditionalValue<T> {
  if (status === 304) {
    if (!previous) throw new Error('304 without a cached representation');
    return { data: previous.data, etag: etag ?? previous.etag };
  }
  if (status < 200 || status >= 300 || data === undefined) throw new Error('Invalid conditional response');
  return { data, etag };
}
