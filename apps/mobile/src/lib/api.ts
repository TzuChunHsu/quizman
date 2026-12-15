/**
 * API client. Sends intents only (never score/balance/role). Value-changing calls carry an Idempotency-Key that is
 * REUSED on retry, so a network retry can never charge twice. Errors surface the server's stable error code.
 */
import * as Crypto from 'expo-crypto';
import { APP_CONFIG } from './config';
import { ServerClock } from './clock.logic';
import { activeRunIdFrom, apiErrorText } from './errors.logic';
import { accessToken } from './supabase';
import type { ApiEnvelope } from './types';
import { resourceErrorText } from './remote-config.logic';
import { useDisplay } from '../state/display';
import { useUpdateGate } from '../state/update-gate';
import { useService } from '../state/service';
import { gateFromError } from './service-gate.logic';
import { buildScopedCacheKey, MobileRequestOptimizer, parseRetryAfterMs } from './request-optimizer';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details: unknown,
  ) {
    super(message);
  }
}

export const serverClock = new ServerClock();
export const requestOptimizer = new MobileRequestOptimizer();
export const clearPrivateApiCache = () => requestOptimizer.clearPrivateCache();
export const setApiAppBackground = (bg: boolean) => requestOptimizer.setAppBackground(bg);

export const newKey = () => Crypto.randomUUID();

interface Opts {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  auth?: boolean;
  retries?: number;
  /**
   * The body carries its own replay key (solo answers: `requestId`; `/next`: `expectedRevision`), so the server
   * returns the original result on a repeat and a network retry is safe without an Idempotency-Key header.
   */
  replaySafe?: boolean;
}

export async function api<T>(path: string, o: Opts = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client-Version': APP_CONFIG.appVersion,
    'X-Protocol': String(APP_CONFIG.protocol),
    'X-Request-Id': Crypto.randomUUID(),
  };
  if (o.auth !== false) {
    const t = await accessToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
  const attempts = o.idempotencyKey || o.replaySafe || !o.method || o.method === 'GET' ? (o.retries ?? 2) + 1 : 1;
  let lastErr: unknown = null;
  for (let i = 0; i < attempts; i++) {
    const sent = Date.now();
    try {
      const res = await fetch(`${APP_CONFIG.apiUrl}${path}`, {
        method: o.method ?? 'GET',
        headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
      });
      const json = (await res.json()) as ApiEnvelope<T>;
      if (json.server_time) serverClock.sample(Date.parse(json.server_time), sent, Date.now());
      useService.getState().note({ kind: 'answer', code: json.error?.code ?? null });
      if (json.error) {
        // a CONFLICT for an in-flight idempotent request is retried with the SAME key
        if (json.error.code === 'CONFLICT' && o.idempotencyKey && i < attempts - 1) {
          await new Promise((r) => setTimeout(r, parseRetryAfterMs(res.headers.get('Retry-After')) ?? 400 * (i + 1)));
          continue;
        }
        if (json.error.code === 'CLIENT_TOO_OLD')
          useUpdateGate.getState().set(
            gateFromError(json.error.code, json.error.details, {
              version: APP_CONFIG.appVersion,
              protocol: APP_CONFIG.protocol,
            }),
          );
        throw new ApiError(json.error.code, json.error.message, res.status, json.error.details);
      }
      return json.data as T;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      lastErr = e; // network failure → retry (same idempotency key)
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  useService.getState().note({ kind: 'network-failed' });
  throw new ApiError('NETWORK', '網路連線不穩，請稍後再試', 0, String(lastErr));
}

/** The unfinished run behind an ACTIVE_RUN_EXISTS refusal, so the screen can offer to go back to it. */
export function activeRunOf(e: unknown): string | null {
  return e instanceof ApiError ? activeRunIdFrom(e.code, e.details) : null;
}

/** Human-readable zh-TW messages for stable error codes. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError)
    return resourceErrorText(useDisplay.getState().display, e.code) ?? apiErrorText(e.code, e.details);
  return e instanceof Error ? e.message : '發生錯誤';
}

/** Deduplicated, ETag/304 & SWR-capable GET helper for cacheable endpoints (H1/H2). */
export async function apiGetCached<T>(
  path: string,
  opts: {
    auth?: boolean;
    userId?: string | null;
    locale?: string;
    market?: string;
    ttlMs?: number;
    swrWindowMs?: number;
    nonEssential?: boolean;
  } = {},
): Promise<T> {
  // Only explicitly public, cacheable endpoints are eligible until private route policies are audited.
  if (opts.auth !== false) return api<T>(path, { auth: opts.auth });
  const scope = 'public';
  const key = buildScopedCacheKey({
    path,
    scope,
    userId: opts.userId,
    locale: opts.locale,
    market: opts.market,
    version: APP_CONFIG.appVersion,
  });
  const res = await requestOptimizer.get<T>(
    key,
    async ({ signal, ifNoneMatch }) => {
      const headers: Record<string, string> = {
        'X-Client-Version': APP_CONFIG.appVersion,
        'X-Protocol': String(APP_CONFIG.protocol),
        'X-Request-Id': Crypto.randomUUID(),
      };
      if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
      const r = await fetch(`${APP_CONFIG.apiUrl}${path}`, { method: 'GET', headers, signal });
      const etag = r.headers.get('ETag') ?? undefined;
      const retryAfterMs = parseRetryAfterMs(r.headers.get('Retry-After'));
      if (r.status === 304) return { status: 304, etag };
      if (r.status === 429 || r.status === 503) return { status: r.status, retryAfterMs };
      const json = (await r.json()) as ApiEnvelope<T>;
      if (json.error) throw new ApiError(json.error.code, json.error.message, r.status, json.error.details);
      return { status: r.status, data: json.data as T, etag, retryAfterMs };
    },
    {
      scope,
      ttlMs: opts.ttlMs,
      swrWindowMs: opts.swrWindowMs,
      nonEssential: opts.nonEssential,
    },
  );
  return res.data;
}
