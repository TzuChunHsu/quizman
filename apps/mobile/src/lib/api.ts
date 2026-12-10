/**
 * API client. Sends intents only (never score/balance/role). Value-changing calls carry an Idempotency-Key that is
 * REUSED on retry, so a network retry can never charge twice. Errors surface the server's stable error code.
 */
import * as Crypto from 'expo-crypto';
import { APP_CONFIG } from './config';
import { ServerClock } from './clock.logic';
import { accessToken } from './supabase';
import type { ApiEnvelope } from './types';
import { resourceErrorText } from './remote-config.logic';
import { useDisplay } from '../state/display';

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

export const newKey = () => Crypto.randomUUID();

interface Opts {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  auth?: boolean;
  retries?: number;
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
  const attempts = o.idempotencyKey || !o.method || o.method === 'GET' ? (o.retries ?? 2) + 1 : 1;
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
      if (json.error) {
        // a CONFLICT for an in-flight idempotent request is retried with the SAME key
        if (json.error.code === 'CONFLICT' && o.idempotencyKey && i < attempts - 1) {
          await new Promise((r) => setTimeout(r, 400 * (i + 1)));
          continue;
        }
        throw new ApiError(json.error.code, json.error.message, res.status, json.error.details);
      }
      return json.data as T;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      lastErr = e; // network failure → retry (same idempotency key)
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw new ApiError('NETWORK', '網路連線不穩，請稍後再試', 0, String(lastErr));
}

/** Human-readable zh-TW messages for stable error codes. */
export function errorText(e: unknown): string {
  const code = e instanceof ApiError ? e.code : 'UNKNOWN';
  const map: Record<string, string> = {
    INSUFFICIENT_FUNDS: '餘額不足。',
    POOL_UNAVAILABLE: '題庫暫時不足，這個難度先休息一下。',
    ACTIVE_RUN_EXISTS: '你還有一場未完成的考試。',
    QUEUE_CLOSED: '排位目前未開放，請看開放時段。',
    MODE_DISABLED: '此功能暫時關閉。',
    MAINTENANCE: '系統維護中。',
    CLIENT_TOO_OLD: '請更新 App 後再繼續。',
    GUEST_NOT_ALLOWED: '請先綁定帳號才能使用此功能。',
    DAILY_LIMIT: '今日次數已達上限。',
    PRICE_CHANGED: '價格已更新，請重新確認。',
    QUOTE_EXPIRED: '報價已過期，請重新確認。',
    ALREADY_OWNED: '你已擁有此物品。',
    ROOM_NOT_FOUND: '找不到房間或已過期。',
    ROOM_FULL: '房間已滿。',
    BANNED: '帳號暫停使用中。',
    RATE_LIMITED: '操作太頻繁，請稍後。',
    NETWORK: '網路連線不穩，請稍後再試。',
  };
  return (
    resourceErrorText(useDisplay.getState().display, code) ?? map[code] ?? (e instanceof Error ? e.message : '發生錯誤')
  );
}
