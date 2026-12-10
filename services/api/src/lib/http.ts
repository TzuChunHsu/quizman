import type { Context } from 'hono';
import { ApiError, type ErrorCode } from '@ka/shared';
import type { z } from 'zod';
import type { AppEnv } from '../app';

export function ok<T>(c: Context<AppEnv>, data: T, status = 200, headers: Record<string, string> = {}): Response {
  for (const [k, v] of Object.entries(headers)) c.header(k, v);
  return c.json(
    { data, error: null, request_id: c.get('requestId'), server_time: new Date(c.get('deps').now()).toISOString() },
    status as 200,
  );
}

export function fail(code: ErrorCode, message?: string, details?: Record<string, unknown>): never {
  throw new ApiError(code, message, details);
}

export async function body<T extends z.ZodType>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    fail('VALIDATION_FAILED', 'invalid JSON body');
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    fail('VALIDATION_FAILED', 'request validation failed', {
      issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return r.data;
}

export function query<T extends z.ZodType>(c: Context<AppEnv>, schema: T): z.infer<T> {
  const r = schema.safeParse(c.req.query());
  if (!r.success)
    fail('VALIDATION_FAILED', 'query validation failed', {
      issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  return r.data;
}

export function idempotencyKey(c: Context<AppEnv>): string {
  const k = c.req.header('Idempotency-Key');
  if (!k || k.length < 8 || k.length > 64 || !/^[A-Za-z0-9_-]+$/.test(k))
    fail('VALIDATION_FAILED', 'Idempotency-Key header (8–64 [A-Za-z0-9_-]) required');
  return k;
}

const SECRET_KEYS = /token|secret|password|authorization|answer|code|email|receipt/i;
/** Structured log line with sensitive fields masked (plan §10, §12.2). */
export function mask(fields: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) out[k] = SECRET_KEYS.test(k) ? '[redacted]' : v;
  return out;
}
