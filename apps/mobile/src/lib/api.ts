/**
 * API client. Sends intents only (never score/balance/role). Value-changing calls carry an Idempotency-Key that is
 * REUSED on retry, so a network retry can never charge twice. Errors surface the server's stable error code.
 */
import * as Crypto from 'expo-crypto';
import { APP_CONFIG } from './config';
import { ServerClock } from './clock.logic';
import { activeRunIdFrom, apiErrorText } from './errors.logic';
import { accessToken, supabase } from './supabase';
import type { ApiEnvelope } from './types';
import type { Notice } from './announcements.logic';
import { resourceErrorText } from './remote-config.logic';
import { useDisplay } from '../state/display';
import { useUpdateGate } from '../state/update-gate';
import { useService } from '../state/service';
import { gateFromError } from './service-gate.logic';
import {
  computeBackoffMs,
  waitForRetry,
  withRequestDeadline,
  type RequestDeadline,
  parseRetryAfterMs,
  resolveConditionalValue,
  type ConditionalValue,
} from './request-optimizer';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details: unknown,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export const serverClock = new ServerClock();

export const newKey = () => Crypto.randomUUID();

export type PageTag = { validator?: { path: string; account: string; etag: string } };
interface Opts {
  conditional?: { previous?: object; tag?: (etag: string | null) => void };
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  auth?: boolean;
  retries?: number;
  signal?: AbortSignal;
  /**
   * The body carries its own replay key (solo answers: `requestId`; `/next`: `expectedRevision`), so the server
   * returns the original result on a repeat and a network retry is safe without an Idempotency-Key header.
   */
  replaySafe?: boolean;
  /** Extra request headers, e.g. `X-Client-Platform` for routes the server limits by store platform. */
  headers?: Record<string, string>;
}

// Invalidate all authenticated work for the previous identity. Same-user refresh/link is not a switch.
let requestAccountId: string | null | undefined;
let accountRequests = new AbortController();
supabase.auth.onAuthStateChange((_event, session) => {
  const id = session?.user.id ?? null;
  if (requestAccountId !== undefined && requestAccountId !== id) {
    accountRequests.abort();
    accountRequests = new AbortController();
  }
  requestAccountId = id;
});

export async function api<T>(path: string, o: Opts = {}): Promise<T> {
  try {
    return await withRequestDeadline(
      (deadline) => request<T>(path, o, deadline),
      [o.signal, o.auth === false ? undefined : accountRequests.signal],
    );
  } catch (e) {
    if (!(e instanceof Error) || e.name !== 'TimeoutError') throw e;
    useService.getState().note({ kind: 'network-failed' });
    throw new ApiError('NETWORK', '網路連線不穩，請稍後再試', 0, e.message);
  }
}

// The validator lives only on its matching React Query page, never in device storage.
export async function privatePage<T extends object>(
  path: string,
  signal: AbortSignal,
  previous?: T & PageTag,
): Promise<T & PageTag> {
  const account = requestAccountId;
  const tag = previous?.validator;
  const cached = account && tag?.account === account && tag.path === path ? previous : undefined;
  let etag: string | null = null;
  const data = await api<T>(path, {
    signal,
    headers: cached?.validator ? { 'If-None-Match': cached.validator.etag } : {},
    conditional: {
      previous: cached,
      tag: (value) => {
        etag = value;
      },
    },
  });
  return etag && account ? { ...data, validator: { path, account, etag } } : data;
}

async function request<T>(path: string, o: Opts, deadline: RequestDeadline): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client-Version': APP_CONFIG.appVersion,
    'X-Protocol': String(APP_CONFIG.protocol),
    'X-Request-Id': Crypto.randomUUID(),
    ...(APP_CONFIG.platform ? { 'X-Client-Platform': APP_CONFIG.platform } : {}),
    ...o.headers,
  };
  if (o.auth !== false) {
    const t = await accessToken();
    deadline.assertActive();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  if (o.idempotencyKey) headers['Idempotency-Key'] = o.idempotencyKey;
  const body = o.body === undefined ? undefined : JSON.stringify(o.body);
  const isGet = !o.method || o.method === 'GET';
  // React Query owns GET retry policy. Explicit imperative retries and replay-safe mutations remain supported.
  const attempts = o.idempotencyKey || o.replaySafe || isGet ? (o.retries ?? (isGet ? 0 : 2)) + 1 : 1;
  let lastErr: unknown = null;
  for (let i = 0; i < attempts; i++) {
    const sent = Date.now();
    try {
      deadline.assertActive();
      const res = await fetch(`${APP_CONFIG.apiUrl}${path}`, {
        method: o.method ?? 'GET',
        headers,
        body,
        signal: deadline.signal,
      });
      deadline.assertActive();
      if (isGet && res.status === 304 && o.conditional?.previous && headers['If-None-Match']) {
        useService.getState().note({ kind: 'answer', code: null });
        return o.conditional.previous as T;
      }
      const json = (await res.json()) as ApiEnvelope<T>;
      deadline.assertActive();
      if (json.server_time) serverClock.sample(Date.parse(json.server_time), sent, Date.now());
      useService.getState().note({ kind: 'answer', code: json.error?.code ?? null });
      if (json.error) {
        // a CONFLICT for an in-flight idempotent request is retried with the SAME key
        if (json.error.code === 'CONFLICT' && o.idempotencyKey && i < attempts - 1) {
          await waitForRetry(parseRetryAfterMs(res.headers.get('Retry-After')) ?? 400 * (i + 1), deadline);
          continue;
        }
        if (json.error.code === 'CLIENT_TOO_OLD')
          useUpdateGate.getState().set(
            gateFromError(json.error.code, json.error.details, {
              version: APP_CONFIG.appVersion,
              protocol: APP_CONFIG.protocol,
            }),
          );
        throw new ApiError(
          json.error.code,
          json.error.message,
          res.status,
          json.error.details,
          parseRetryAfterMs(res.headers.get('Retry-After')),
        );
      }
      o.conditional?.tag?.(res.headers.get('ETag'));
      return json.data as T;
    } catch (e) {
      deadline.assertActive();
      if (e instanceof ApiError) throw e;
      lastErr = e; // network failure → retry (same idempotency key)
      if (i < attempts - 1) await waitForRetry(computeBackoffMs(i, 500, 5000, Math.random), deadline);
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

/** Public config conditional GET. The previous representation is supplied by React Query. */
export async function fetchPublicConfig(
  previous?: ConditionalValue<{ config: unknown }>,
  signal?: AbortSignal,
): Promise<ConditionalValue<{ config: unknown }>> {
  type Doc = { config: unknown; staticHash?: string; partial?: boolean };
  const old = previous?.data as Doc | undefined;
  const hash = old?.staticHash;
  const current = await fetchConditionalRepresentation<Doc>('/v1/config', previous, signal, hash);
  if (!current.data.partial) return current;
  if (!hash || current.data.staticHash !== hash || !old?.config || typeof old.config !== 'object')
    throw new Error('Missing static configuration');
  const { resources, ui, presentation, copy } = old.config as Record<string, unknown>;
  const data = { ...current.data, config: { resources, ui, presentation, copy, ...(current.data.config as object) } };
  delete data.partial;
  return { ...current, data };
}

/** The authenticated lobby feed revalidates against the current release and notice schedule. */
export function fetchHomeRepresentation<T>(
  previous?: ConditionalValue<T>,
  signal?: AbortSignal,
): Promise<ConditionalValue<T>> {
  return fetchConditionalRepresentation('/v1/home?preview=1', previous, signal);
}

export interface AnnouncementCursor {
  releaseId: string;
  after: string;
}

export interface AnnouncementPage {
  releaseId: string;
  items: Notice[];
  nextCursor: AnnouncementCursor | null;
  /** first page only, on a server with announcements V2: pinned notices, highest priority first */
  pinned?: Notice[];
}

/** Read only from the current release; the server validates the cursor when content changes. */
export function fetchAnnouncementsPage(
  cursor: AnnouncementCursor | null,
  previous?: ConditionalValue<AnnouncementPage>,
  signal?: AbortSignal,
): Promise<ConditionalValue<AnnouncementPage>> {
  const suffix = cursor ? new URLSearchParams({ releaseId: cursor.releaseId, after: cursor.after }).toString() : '';
  return fetchConditionalRepresentation(suffix ? `/v1/announcements?${suffix}` : '/v1/announcements', previous, signal);
}

export function markAnnouncementRead(releaseId: string, announcementId: string) {
  return api<{ read: true }>(
    `/v1/announcements/${encodeURIComponent(releaseId)}/${encodeURIComponent(announcementId)}/read`,
    { method: 'PUT', replaySafe: true },
  );
}

function fetchConditionalRepresentation<T>(
  path:
    | '/v1/config'
    | '/v1/catalog/themes'
    | '/v1/home?preview=1'
    | '/v1/announcements'
    | `/v1/announcements?${string}`,
  previous?: ConditionalValue<T>,
  signal?: AbortSignal,
  staticHash?: string,
): Promise<ConditionalValue<T>> {
  const headers: Record<string, string> = {
    'X-Client-Version': APP_CONFIG.appVersion,
    'X-Protocol': String(APP_CONFIG.protocol),
    'X-Request-Id': Crypto.randomUUID(),
    ...(APP_CONFIG.platform ? { 'X-Client-Platform': APP_CONFIG.platform } : {}),
  };
  if (staticHash) headers['X-QuizMan-Static'] = staticHash;
  if (previous?.etag) headers['If-None-Match'] = previous.etag;
  const authenticated = path !== '/v1/config' && path !== '/v1/catalog/themes';
  return withRequestDeadline(
    async (deadline) => {
      if (authenticated) {
        const token = await accessToken();
        deadline.assertActive();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      const response = await fetch(`${APP_CONFIG.apiUrl}${path}`, { headers, signal: deadline.signal });
      deadline.assertActive();
      const etag = response.headers.get('ETag') ?? undefined;
      if (response.status === 304) return resolveConditionalValue(response.status, etag, previous);
      const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
      if (
        response.status === 503 &&
        path === '/v1/config' &&
        response.headers.get('X-QuizMan-Status') === 'NO_ACTIVE_RELEASE'
      )
        throw new ApiError('NO_ACTIVE_RELEASE', '遊戲內容準備中', 503, null, retryAfterMs);
      if (response.status === 429 || response.status === 503)
        throw new ApiError('NETWORK', 'Service temporarily unavailable', response.status, null, retryAfterMs);
      const json = (await response.json()) as ApiEnvelope<T>;
      deadline.assertActive();
      if (json.error)
        throw new ApiError(json.error.code, json.error.message, response.status, json.error.details, retryAfterMs);
      if (json.data == null) throw new Error('Missing API representation');
      return resolveConditionalValue(response.status, etag, previous, json.data);
    },
    [signal, authenticated ? accountRequests.signal : undefined],
  );
}
