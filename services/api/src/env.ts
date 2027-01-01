import { readLevelPlay } from './services/levelplay';
import { createCategoryBankSource, createDbCategoryBankSource } from './services/category-banks';
import type { PrivateBankBucket } from './services/cs-candidates';
/**
 * Build Deps from environment bindings (Worker env or process.env). Production refuses unsafe settings:
 * HS256 test auth, pool gate "warn", missing secrets, sandbox store environment.
 */
import { connect } from '@ka/db';
import { cryptoRng } from '@ka/game-engine';
import type { Deps, MediaStore, RealtimeClient, RedemptionKeys } from './deps';
import { hs256Verifier, jwksVerifier } from './lib/auth';
import type { EdgeLimiter } from './lib/edge-limit';
import { createTurnstile } from './services/turnstile';
import type { MailBinding } from './services/account-mail';
import { mask } from './lib/http';
import { REALTIME_DELETION_PATH, RealtimeDeletionNoticeZ, signRequest, signToken } from '@ka/shared';
import { parseOperatingMode } from './services/owner-mode';
import { createPlayApi, parseServiceAccount } from './services/google/play-api';
import { createPushVerifier } from './services/google/push-auth';
import { createExpoPush } from './services/expo-push';
import { appleRuntime } from './services/apple/runtime';
import { appleSignInConfig, createAppleSignInClient } from './services/apple/sign-in';

export interface EnvBindings {
  ENVIRONMENT?: string;
  /** Full hex commit id set by tools/deploy/deploy.mjs; /health reports it for the post-deploy smoke */
  BUILD_COMMIT?: string;
  /** SINGLE_OWNER or MULTI_APPROVER (services/owner-mode.ts); unset means MULTI_APPROVER */
  OPERATING_MODE?: string;
  DATABASE_URL?: string;
  HYPERDRIVE?: { connectionString: string };
  POOL_GATE?: string;
  REUSE_CONTENT_BANKS?: string;
  JWT_ISSUER?: string;
  JWT_AUDIENCE?: string;
  SUPABASE_JWKS_URL?: string;
  SUPABASE_JWT_SECRET?: string;
  PUBLISH_SIGNING_SECRET?: string;
  SERVICE_SIGNING_SECRET?: string;
  TICKET_SECRET?: string;
  MEDIA_SIGNING_SECRET?: string;
  PUBLIC_API_URL?: string;
  REALTIME_PUBLIC_URL?: string;
  INVITE_BASE_URL?: string;
  LEVELPLAY_APPS?: string;
  ADMOB_REWARDED_UNITS?: string;
  STORE_ENVIRONMENT?: string;
  /** Apple native purchases (ADR 0031, 0032). Bundle id and App Apple ID are vars; the APPLE_IAP_* values are secrets. */
  APPLE_BUNDLE_ID?: string;
  APPLE_APP_APPLE_ID?: string;
  APPLE_IAP_KEY_ID?: string;
  APPLE_IAP_ISSUER_ID?: string;
  APPLE_IAP_PRIVATE_KEY?: string;
  /**
   * Google Play purchases (ADR 0040). The package name and the push identity are vars; the service account key file
   * (JSON) is a secret.
   */
  ANDROID_PACKAGE_NAME?: string;
  GOOGLE_PLAY_SERVICE_ACCOUNT?: string;
  GOOGLE_PLAY_PUSH_EMAIL?: string;
  /** Sign in with Apple revocation (ADR 0035): team id is a var; the key id, private key and sealing key are secrets */
  APPLE_TEAM_ID?: string;
  APPLE_SIGNIN_KEY_ID?: string;
  APPLE_SIGNIN_PRIVATE_KEY?: string;
  APPLE_SIGNIN_TOKEN_KEY?: string;
  /** optional: only when enhanced push security is on for the project at expo.dev (ADR 0049) */
  EXPO_ACCESS_TOKEN?: string;
  REALTIME?: { fetch(req: Request): Promise<Response> };
  /** Cloudflare Email Sending (ADR 0050); without it no account mail goes out */
  EMAIL?: MailBinding;
  MEDIA_BUCKET?: R2Like;
  /** public cosmetic art (ADR 0029); commented out in wrangler.toml until the Owner creates the bucket */
  COSMETIC_BUCKET?: R2Like;
  /** optional purge-only token for the cosmetic CDN host, with its zone id */
  CF_CACHE_PURGE_TOKEN?: string;
  CF_ZONE_ID?: string;
  CATEGORY_BANK_APPROVALS?: string;
  /** Workers rate limiting bindings (ADR 0052) */
  EDGE_NETWORK_LIMIT?: EdgeLimiter;
  EDGE_PLAYER_LIMIT?: EdgeLimiter;
  /** https origin of the official website, the only page that may call /v1/web/* */
  WEB_ORIGIN?: string;
  /** secret key of the website's Turnstile widget (docs/REDEMPTION.md) */
  TURNSTILE_SECRET?: string;
  /** "1:<64 hex>,2:<64 hex>"; the highest version issues new codes (docs/REDEMPTION.md) */
  REDEMPTION_HMAC_KEYS?: string;
  CATEGORY_BANK_MANIFEST_SHA256?: string;
  CATEGORY_BANK_BUCKET?: PrivateBankBucket;
}

interface R2Like {
  get(key: string): Promise<{
    body: ReadableStream;
    httpMetadata?: { contentType?: string };
    arrayBuffer(): Promise<ArrayBuffer>;
  } | null>;
  head(key: string): Promise<unknown | null>;
  put(
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string }; onlyIf?: Headers },
  ): Promise<unknown>;
  delete?(key: string): Promise<void>;
  list?(options: { prefix?: string; cursor?: string; limit?: number }): Promise<{
    objects: { key: string }[];
    truncated: boolean;
    cursor?: string;
  }>;
}

/**
 * Keys present in the bucket, by listing one prefix per leading character of the requested keys. Cosmetic files are
 * named `<sha256>.webp`, so 16 prefixes cover them; each list call returns up to 1000 keys.
 */
export async function listExisting(bucket: Required<Pick<R2Like, 'list'>>, keys: readonly string[]) {
  const wanted = new Set(keys);
  const found = new Set<string>();
  for (const prefix of [...new Set(keys.map((k) => k.slice(0, 1)))].sort()) {
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const o of page.objects) if (wanted.has(o.key)) found.add(o.key);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  return found;
}

/** An R2 bucket as a MediaStore: conditional writes, so an existing object is never replaced. */
export function r2MediaStore(bucket: R2Like): MediaStore {
  return {
    async get(key) {
      const o = await bucket.get(key);
      return o ? { body: o.body, contentType: o.httpMetadata?.contentType ?? 'application/octet-stream' } : null;
    },
    async putIfAbsent(key, bytes, contentType, cacheControl) {
      if (await bucket.head(key)) return false;
      return (
        (await bucket.put(key, bytes, {
          httpMetadata: cacheControl ? { contentType, cacheControl } : { contentType },
          onlyIf: new Headers({ 'If-None-Match': '*' }),
        })) !== null
      );
    },
    async head(key) {
      return (await bucket.head(key)) !== null;
    },
    ...(bucket.delete ? { delete: (key: string) => bucket.delete!(key) } : {}),
    ...(bucket.list
      ? { existing: (keys: readonly string[]) => listExisting({ list: bucket.list!.bind(bucket) }, keys) }
      : {}),
  };
}

export class ConfigError extends Error {}

function required(env: EnvBindings, k: keyof EnvBindings): string {
  const v = env[k];
  if (typeof v !== 'string' || v.length === 0) throw new ConfigError(`missing ${String(k)}`);
  return v;
}

/** HMAC-signed calls to the realtime Worker's /internal routes. `send` is the service binding or, in local dev, fetch. */
export function signedRealtimeClient(
  send: (path: string, init: RequestInit) => Promise<Response>,
  secret: string,
  now: () => number,
): RealtimeClient {
  const post = async (path: string, payload: unknown, signal?: AbortSignal) => {
    const body = JSON.stringify(payload);
    const ts = now();
    return send(path, {
      method: 'POST',
      body,
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-KA-Timestamp': String(ts),
        'X-KA-Signature': await signRequest(secret, 'POST', path, body, ts),
      },
    });
  };
  return {
    async createRoom(input) {
      const res = await post(`/internal/rooms/${input.roomId}/init`, input);
      if (!res.ok) throw new Error(`realtime init failed: ${res.status}`);
    },
    async memberStatus({ roomId, userId }) {
      const res = await post(`/internal/rooms/${roomId}/member`, { userId });
      if (!res.ok) throw new Error(`realtime member check failed: ${res.status}`);
      return (await res.json()) as Awaited<ReturnType<RealtimeClient['memberStatus']>>;
    },
    async changeRoomSettings({ roomId, userId, settings }) {
      const res = await post(`/internal/rooms/${roomId}/settings`, { userId, settings });
      if (res.status === 409) return { refused: (await res.json()) as { code: string; message: string } };
      if (!res.ok) throw new Error(`realtime settings change failed: ${res.status}`);
      return (await res.json()) as { previous: unknown };
    },
    async leaveRoom({ roomId, userId, lockId }) {
      const res = await post(`/internal/rooms/${roomId}/leave`, { userId, lockId });
      if (!res.ok) throw new Error(`realtime room leave failed: ${res.status}`);
      return (await res.json()) as Awaited<ReturnType<RealtimeClient['leaveRoom']>>;
    },
    async probe(ticketSecret) {
      try {
        const token = await signToken(ticketSecret, { exp: now() + 60_000 });
        const res = await post('/internal/ping', { token }, AbortSignal.timeout(8_000));
        if (res.status === 401) return 'service_secret';
        if (!res.ok) return 'unreachable';
        const r = (await res.json()) as { ticket?: boolean; api?: boolean };
        return !r.ticket ? 'ticket_secret' : r.api ? 'ok' : 'callback';
      } catch {
        return 'unreachable';
      }
    },
    async revokeAccount(notice) {
      const payload = RealtimeDeletionNoticeZ.parse(notice);
      const res = await post(REALTIME_DELETION_PATH, payload, AbortSignal.timeout(8_000));
      if (!res.ok) throw new Error(`realtime revocation not acknowledged: ${res.status}`);
      return res.json();
    },
  };
}

export function realtimeClient(env: EnvBindings, secret: string, now: () => number): RealtimeClient {
  return signedRealtimeClient(
    (path, init) => {
      if (!env.REALTIME) throw new Error('REALTIME binding missing');
      return env.REALTIME.fetch(new Request(`https://realtime${path}`, init));
    },
    secret,
    now,
  );
}

export function depsFromEnv(env: EnvBindings, overrides: Partial<Deps> = {}): Deps {
  const environment = (env.ENVIRONMENT ?? 'development') as Deps['environment'];
  const prod = environment === 'production' || environment === 'staging';
  const url = env.HYPERDRIVE?.connectionString ?? required(env, 'DATABASE_URL');
  const now = () => Date.now();
  const issuer = required(env, 'JWT_ISSUER');
  const audience = env.JWT_AUDIENCE ?? 'authenticated';
  let auth;
  if (env.SUPABASE_JWKS_URL) auth = jwksVerifier({ jwksUrl: env.SUPABASE_JWKS_URL, issuer, audience });
  else if (!prod && env.SUPABASE_JWT_SECRET)
    auth = hs256Verifier({ secret: env.SUPABASE_JWT_SECRET, issuer, audience });
  else
    throw new ConfigError(
      prod
        ? 'production requires SUPABASE_JWKS_URL (asymmetric keys)'
        : 'missing SUPABASE_JWKS_URL or SUPABASE_JWT_SECRET',
    );
  const secrets = {
    publishSigning: required(env, 'PUBLISH_SIGNING_SECRET'),
    serviceSigning: required(env, 'SERVICE_SIGNING_SECRET'),
    ticket: required(env, 'TICKET_SECRET'),
  };
  if (prod)
    for (const [k, v] of Object.entries(secrets))
      if (v.length < 32) throw new ConfigError(`${k} too short for ${environment}`);
  const storeEnvironment = env.STORE_ENVIRONMENT === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
  if (environment === 'production' && storeEnvironment !== 'PRODUCTION')
    throw new ConfigError('production must accept PRODUCTION store events only');
  const mediaStore: MediaStore | null = env.MEDIA_BUCKET ? r2MediaStore(env.MEDIA_BUCKET) : null;
  const cosmeticStore: MediaStore | null = env.COSMETIC_BUCKET ? r2MediaStore(env.COSMETIC_BUCKET) : null;
  if (env.APPLE_APP_APPLE_ID && !/^[1-9]\d{0,14}$/.test(env.APPLE_APP_APPLE_ID.trim()))
    throw new ConfigError('invalid APPLE_APP_APPLE_ID');
  // Nothing here touches the network or the Apple library: verifiers and API clients are built on first use.
  const apple = appleRuntime(env, storeEnvironment, true);
  const playAccount = parseServiceAccount(env.GOOGLE_PLAY_SERVICE_ACCOUNT);
  if (env.GOOGLE_PLAY_SERVICE_ACCOUNT?.trim() && !playAccount)
    throw new ConfigError('GOOGLE_PLAY_SERVICE_ACCOUNT is not a service account key file');
  const sql = connect({ url, max: 5, prepare: false });
  const rng = cryptoRng();
  return {
    sql,
    now,
    rng,
    auth,
    secrets,
    environment,
    operatingMode: (() => {
      try {
        return parseOperatingMode(env.OPERATING_MODE);
      } catch (e) {
        throw new ConfigError((e as Error).message);
      }
    })(),
    poolGate: prod ? 'enforce' : env.POOL_GATE === 'enforce' ? 'enforce' : 'warn',
    reuseContentBanks: env.REUSE_CONTENT_BANKS === 'true',
    realtime: realtimeClient(env, secrets.serviceSigning, now),
    realtimePublicUrl: env.REALTIME_PUBLIC_URL ?? 'ws://127.0.0.1:8788',
    inviteBaseUrl: env.INVITE_BASE_URL ?? 'http://127.0.0.1:5173',
    storeEnvironment,
    push: prod ? createExpoPush(env.EXPO_ACCESS_TOKEN?.trim() || undefined) : null,
    appleVerifier: apple.verifier,
    appleSandboxVerifier: apple.sandboxVerifier,
    appleServerApi: apple.serverApi,
    playApi:
      playAccount && env.ANDROID_PACKAGE_NAME ? createPlayApi(env.ANDROID_PACKAGE_NAME.trim(), playAccount) : null,
    playPush:
      env.GOOGLE_PLAY_PUSH_EMAIL && env.PUBLIC_API_URL
        ? createPushVerifier({
            audience: `${env.PUBLIC_API_URL}/webhooks/google`,
            serviceAccountEmail: env.GOOGLE_PLAY_PUSH_EMAIL.trim(),
          })
        : null,
    appleSignIn: (() => {
      const cfg = appleSignInConfig(env);
      return cfg ? createAppleSignInClient(cfg) : null;
    })(),
    levelplay: readLevelPlay(env.LEVELPLAY_APPS),
    mail: env.EMAIL ?? null,
    edge:
      env.EDGE_NETWORK_LIMIT && env.EDGE_PLAYER_LIMIT
        ? { network: env.EDGE_NETWORK_LIMIT, player: env.EDGE_PLAYER_LIMIT }
        : null,
    webOrigin: env.WEB_ORIGIN ?? null,
    humanCheck:
      env.TURNSTILE_SECRET?.trim() && env.WEB_ORIGIN
        ? createTurnstile({ secret: env.TURNSTILE_SECRET.trim(), hostname: new URL(env.WEB_ORIGIN).hostname })
        : null,
    admobUnits: parseAdUnits(env.ADMOB_REWARDED_UNITS),
    media:
      env.MEDIA_SIGNING_SECRET && env.PUBLIC_API_URL
        ? { baseUrl: env.PUBLIC_API_URL, secret: env.MEDIA_SIGNING_SECRET, ttlMs: 10 * 60_000 }
        : null,
    mediaStore,
    cosmeticStore,
    cdnPurge:
      env.CF_CACHE_PURGE_TOKEN && env.CF_ZONE_ID ? { zoneId: env.CF_ZONE_ID, token: env.CF_CACHE_PURGE_TOKEN } : null,
    categoryBanks:
      createCategoryBankSource(
        env.CATEGORY_BANK_APPROVALS,
        env.CATEGORY_BANK_BUCKET,
        env.CATEGORY_BANK_MANIFEST_SHA256,
      ) ?? createDbCategoryBankSource(sql, rng),
    redemptionKeys: (() => {
      try {
        return parseRedemptionKeys(env.REDEMPTION_HMAC_KEYS);
      } catch (e) {
        throw new ConfigError((e as Error).message);
      }
    })(),
    log: (level, msg, fields) =>
      console[level === 'info' ? 'log' : level](JSON.stringify({ level, msg, ...mask(fields) })),
    ...overrides,
  };
}

/** AdMob SSV sends numeric unit suffixes. No two rewards may share a unit. */
export function parseAdUnits(raw?: string): Record<string, string[]> {
  if (!raw) return {};
  const result: Record<string, string[]> = {};
  const used = new Set<string>();
  try {
    const map = JSON.parse(raw);
    for (const [p, ids] of Object.entries(map)) {
      if (
        !['shopFreeCoins', 'shopDailyGems', 'resultCoinsDouble', 'sparksRecharge', 'reviveClassic'].includes(p) ||
        !Array.isArray(ids)
      )
        throw new Error();
      for (const id of ids) {
        if (typeof id !== 'string' || !/^\d{10}$/.test(id) || used.has(id)) throw new Error();
        used.add(id);
      }
      result[p] = ids;
    }
    return result;
  } catch {
    throw new ConfigError('invalid ADMOB_REWARDED_UNITS');
  }
}

/** REDEMPTION_HMAC_KEYS="1:<64 lowercase hex>[,2:<64 hex>…]"; unset means custom redemption is unavailable. */
export function parseRedemptionKeys(raw: string | undefined): RedemptionKeys | null {
  if (!raw?.trim()) return null;
  const keys: Record<number, string> = {};
  for (const part of raw.split(',')) {
    const m = /^\s*(\d{1,4}):([0-9a-f]{64})\s*$/.exec(part);
    if (!m) throw new Error('REDEMPTION_HMAC_KEYS must be "version:64 lowercase hex" pairs');
    const v = Number(m[1]);
    if (v < 1 || keys[v]) throw new Error('REDEMPTION_HMAC_KEYS versions must be unique and at least 1');
    keys[v] = m[2]!;
  }
  if (new Set(Object.values(keys)).size !== Object.keys(keys).length)
    throw new Error('REDEMPTION_HMAC_KEYS must not reuse a key across versions');
  return { active: Math.max(...Object.keys(keys).map(Number)), keys };
}
