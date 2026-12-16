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

export interface RequestDeadline {
  signal: AbortSignal;
  assertActive(): void;
}

function requestError(name: string, message: string): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

/** Cover the full logical request, even when native fetch/body reading ignores AbortSignal. */
export async function withRequestDeadline<T>(
  operation: (deadline: RequestDeadline) => Promise<T>,
  parents: ReadonlyArray<AbortSignal | undefined>,
  timeoutMs = 10_000,
): Promise<T> {
  const controller = new AbortController();
  const expiresAt = Date.now() + timeoutMs;
  const signals = parents.filter((signal): signal is AbortSignal => signal !== undefined);
  const cancelled = requestError('AbortError', 'HTTP request cancelled');
  const timedOut = requestError('TimeoutError', 'HTTP request deadline exceeded');
  let reject!: (error: Error) => void;
  const interrupted = new Promise<never>((_, stop) => {
    reject = stop;
  });
  const stop = (error: Error) => {
    reject(error);
    controller.abort();
  };
  const onAbort = () => stop(cancelled);
  const assertActive = () => {
    if (signals.some((signal) => signal.aborted)) throw cancelled;
    // Native JS timers may pause while the app is in the background.
    if (Date.now() >= expiresAt) throw timedOut;
    if (controller.signal.aborted) throw timedOut;
  };
  for (const signal of signals) signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => stop(timedOut), timeoutMs);
  try {
    const result = await Promise.race([
      interrupted,
      Promise.resolve().then(() => {
        assertActive();
        return operation({ signal: controller.signal, assertActive });
      }),
    ]);
    assertActive();
    return result;
  } catch (err) {
    controller.abort();
    throw err;
  } finally {
    clearTimeout(timer);
    for (const signal of signals) signal.removeEventListener('abort', onAbort);
  }
}

export async function waitForRetry(ms: number, deadline: RequestDeadline): Promise<void> {
  deadline.assertActive();
  await new Promise<void>((resolve) => {
    const { signal } = deadline;
    const complete = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', complete);
      resolve();
    };
    const timer = setTimeout(complete, ms);
    signal.addEventListener('abort', complete, { once: true });
  });
  deadline.assertActive();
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
