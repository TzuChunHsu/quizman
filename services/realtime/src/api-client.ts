/** Signed calls from the realtime Worker/DOs to the API's /internal routes (HMAC over ts+method+path+sha256(body)). */
import { signRequest, withDefaultScoring, type GameConfig } from '@ka/shared';

export interface RealtimeEnv {
  API: { fetch(req: Request): Promise<Response> } | undefined;
  API_URL?: string;
  SERVICE_SIGNING_SECRET: string;
  TICKET_SECRET: string;
  PUBLIC_WS_URL?: string;
  /** Full hex commit id set by tools/deploy/deploy.mjs; /health reports it for the post-deploy smoke */
  BUILD_COMMIT?: string;
  ROOMS: DurableObjectNamespace;
  MATCHMAKER: DurableObjectNamespace;
}

export class ApiCallError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | null,
    message: string,
    public readonly details?: Record<string, unknown> | null,
  ) {
    super(message);
  }
}

export async function apiCall<T>(env: RealtimeEnv, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const text = body === undefined ? '' : JSON.stringify(body);
  const ts = Date.now();
  const sig = await signRequest(env.SERVICE_SIGNING_SECRET, method, path, text, ts);
  const init: RequestInit = {
    method,
    headers: { 'Content-Type': 'application/json', 'X-KA-Timestamp': String(ts), 'X-KA-Signature': sig },
    body: method === 'GET' ? undefined : text,
  };
  const res = env.API
    ? await env.API.fetch(new Request(`https://api${path}`, init))
    : await fetch(`${env.API_URL}${path}`, init);
  const json = (await res.json().catch(() => null)) as {
    data: T;
    error: { code: string; message: string; details?: Record<string, unknown> | null } | null;
  } | null;
  if (!res.ok || !json || json.error)
    throw new ApiCallError(
      res.status,
      json?.error?.code ?? null,
      json?.error?.message ?? `api ${res.status}`,
      json?.error?.details,
    );
  return json.data;
}

const configCache = new Map<string, GameConfig>();
export async function releaseConfig(env: RealtimeEnv, releaseId: string): Promise<GameConfig> {
  const hit = configCache.get(releaseId);
  if (hit) return hit;
  const r = await apiCall<{ config: GameConfig }>(env, 'GET', `/internal/configs/${encodeURIComponent(releaseId)}`);
  const config = withDefaultScoring(r.config);
  configCache.set(releaseId, config);
  return config;
}

export async function activeConfig(
  env: RealtimeEnv,
): Promise<{ releaseId: string; configHash: string; config: GameConfig }> {
  const result = await apiCall<{ releaseId: string; configHash: string; config: GameConfig }>(
    env,
    'GET',
    '/internal/configs-active',
  );
  return { ...result, config: withDefaultScoring(result.config) };
}
