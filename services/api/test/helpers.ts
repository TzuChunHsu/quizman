/**
 * DB-backed test harness. Each test file gets its OWN database in the local Postgres (infra/dev/docker-compose.yml),
 * migrated from supabase/migrations, and the API connects as `quizman_api`, the login role hosted environments use
 * through Hyperdrive, which only inherits the least-privilege runtime role `ka_api`
 * (so grants, RLS and append-only triggers are exercised for real).
 */
import { loadActiveConfig } from '../src/services/config-provider';
import { settlePurchase, settleRefund } from '../src/services/store-settlement';
import { connect, type Sql } from '@ka/db';
import { migrate } from '@ka/db/tooling';
import { seededRng, type Rng } from '@ka/game-engine';
import { signRequest } from '@ka/shared';
import { SignJWT } from 'jose';
import { createApp } from '../src/app';
import type { Deps } from '../src/deps';
import { syntheticPublishBody, type SyntheticOptions } from '../src/dev/synthetic';
import { hs256Verifier } from '../src/lib/auth';
import { clearConfigCache } from '../src/services/config-provider';
import { publish } from '../src/services/releases';
/** After a test edits shared content by hand: the next request finds nothing in memory, as in a new isolate. */
export { clearSharedCaches as newIsolate } from '../src/services/shared-cache';

export const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres';
// Test-only HS256 key for the local DB harness; not a credential (allow-listed in .gitleaks.toml).
const JWT_SECRET = 'test-jwt-secret-test-jwt-secret-0123456789';
const ISSUER = 'http://test/auth/v1';
export const SECRETS = {
  publishSigning: 'publish-secret',
  serviceSigning: 'service-secret',
  ticket: 'ticket-secret',
};

export class Clock {
  constructor(public t: number) {}
  now = () => this.t;
  advance(ms: number) {
    this.t += ms;
  }
}

export interface Harness {
  admin: Sql;
  api: Sql;
  clock: Clock;
  rng: Rng;
  deps: Deps;
  app: ReturnType<typeof createApp>;
  realtimeCalls: unknown[];
  /** roomId → user ids the fake room Durable Object treats as members (for reconnect tickets). */
  realtimeMembers: Map<string, Set<string>>;
  close(): Promise<void>;
}

function withDb(url: string, db: string) {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/** Serialize cluster-wide role DDL across test databases, including backup restoration. */
export async function withTestMigrationLock<T>(work: () => Promise<T>): Promise<T> {
  const root = connect({ url: ADMIN_URL, max: 1 });
  try {
    await root.unsafe('SELECT pg_advisory_lock(7071107)');
    return await work();
  } finally {
    await root.end();
  }
}

export async function setup(name: string, opts: { start?: number; overrides?: Partial<Deps> } = {}): Promise<Harness> {
  const db = `ka_test_${name}`.replace(/[^a-z0-9_]/g, '_');
  // Roles are cluster-wide and 0001_roles creates them, so parallel test files racing through the first migration hit
  // "duplicate key … pg_authid_rolname_index" on a fresh cluster. Serialise create+migrate+ALTER ROLE with an
  // advisory lock held on the shared admin database (advisory locks are scoped to one database).
  const root = connect({ url: ADMIN_URL, max: 1 });
  await root.unsafe(`SELECT pg_advisory_lock(7071107)`);
  let admin: Sql;
  try {
    await root.unsafe(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await root.unsafe(`CREATE DATABASE ${db}`);
    admin = connect({ url: withDb(ADMIN_URL, db), max: 2 });
    await migrate(admin);
    // ka_api stays NOLOGIN as in staging (security_validation.sql checks it); older runs of this harness gave it LOGIN
    await admin.unsafe(`ALTER ROLE ka_api WITH NOLOGIN PASSWORD NULL`);
    await admin.unsafe(`ALTER ROLE quizman_api WITH PASSWORD 'quizman_api_test'`);
  } finally {
    await root.unsafe(`SELECT pg_advisory_unlock(7071107)`);
    await root.end();
  }
  return harnessFor(db, name, admin, opts);
}

/** A harness on a database another process already created with setup() (bench/load.ts worker processes). */
export async function attach(name: string, opts: { start?: number; overrides?: Partial<Deps> } = {}) {
  const db = `ka_test_${name}`.replace(/[^a-z0-9_]/g, '_');
  return harnessFor(db, name, connect({ url: withDb(ADMIN_URL, db), max: 2 }), opts);
}

function harnessFor(
  db: string,
  name: string,
  admin: Sql,
  opts: { start?: number; overrides?: Partial<Deps> },
): Harness {
  const apiUrl = new URL(withDb(ADMIN_URL, db));
  apiUrl.username = 'quizman_api';
  apiUrl.password = 'quizman_api_test';
  const api = connect({ url: apiUrl.toString(), max: 10 });
  const clock = new Clock(opts.start ?? Date.parse('2026-12-10T04:00:00.000Z'));
  const rng = seededRng(`test-${name}`);
  const realtimeCalls: unknown[] = [];
  const realtimeMembers = new Map<string, Set<string>>();
  clearConfigCache();
  const deps: Deps = {
    sql: api,
    now: clock.now,
    rng,
    auth: hs256Verifier({ secret: JWT_SECRET, issuer: ISSUER, audience: 'authenticated', now: clock.now }),
    secrets: SECRETS,
    environment: 'test',
    operatingMode: 'MULTI_APPROVER',
    poolGate: 'warn',
    realtime: {
      createRoom: async (i) => void realtimeCalls.push(i),
      memberStatus: async ({ roomId, userId }) => {
        const member = realtimeMembers.get(roomId)?.has(userId) ?? false;
        return { member, answerMode: member ? 'MULTIPLE_CHOICE' : null };
      },
      changeRoomSettings: async (i) => {
        realtimeCalls.push(i);
        return { previous: null };
      },
      leaveRoom: async ({ roomId, userId }) => {
        realtimeMembers.get(roomId)?.delete(userId);
        return { phase: 'LOBBY' };
      },
    },
    realtimePublicUrl: 'ws://rt.test',
    inviteBaseUrl: 'https://invite.test',
    storeEnvironment: 'SANDBOX',
    media: null,
    mediaStore: null,
    // Silent, except that a 500 prints its cause, so a failure that only shows up in CI can be read from the job log.
    log: (level, msg, fields) => {
      if (level === 'error' && msg === 'unhandled error') console.error('[api test] unhandled error', fields);
    },
    ...opts.overrides,
  };
  return {
    admin,
    api,
    clock,
    rng,
    deps,
    app: createApp(deps),
    realtimeCalls,
    realtimeMembers,
    async close() {
      await api.end();
      await admin.end();
    },
  };
}

export async function token(
  h: Harness,
  userId: string,
  o: {
    guest?: boolean;
    role?: string;
    expInS?: number;
    sessionId?: string | null;
    providers?: string[];
    email?: string;
  } = {},
) {
  const iat = Math.floor(h.clock.now() / 1000);
  return new SignJWT({
    role: o.role ?? 'authenticated',
    is_anonymous: o.guest ?? false,
    ...(o.email ? { email: o.email } : {}),
    ...(o.providers ? { app_metadata: { provider: o.providers[0], providers: o.providers } } : {}),
    ...(o.sessionId === null ? {} : { session_id: o.sessionId ?? userId }),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience('authenticated')
    .setIssuedAt(iat)
    .setExpirationTime(iat + (o.expInS ?? 3600))
    .sign(new TextEncoder().encode(JWT_SECRET));
}

export interface CallResult<T = any> {
  status: number;
  body: { data: T; error: { code: string; message: string; details: unknown } | null };
  headers: Headers;
}

export async function call<T = any>(
  h: Harness,
  method: string,
  path: string,
  o: { token?: string; body?: unknown; idem?: string; headers?: Record<string, string> } = {},
): Promise<CallResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(o.headers ?? {}) };
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  if (o.idem) headers['Idempotency-Key'] = o.idem;
  const res = await h.app.request(path, {
    method,
    headers,
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  return { status: res.status, body: (await res.json()) as CallResult<T>['body'], headers: res.headers };
}

export async function signedCall<T = any>(
  h: Harness,
  method: string,
  path: string,
  body: unknown,
  secret: string,
): Promise<CallResult<T>> {
  const text = body === undefined ? '' : JSON.stringify(body);
  const ts = h.clock.now();
  const sig = await signRequest(secret, method, path, text, ts);
  const res = await h.app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-KA-Timestamp': String(ts), 'X-KA-Signature': sig },
    body: method === 'GET' ? undefined : text,
  });
  return { status: res.status, body: (await res.json()) as CallResult<T>['body'], headers: res.headers };
}

/** Publish + activate a synthetic release directly through the release service (as the CMS would). */
export async function publishSynthetic(
  h: Harness,
  o: Partial<SyntheticOptions> & { releaseId: string; seq: number },
  expectedActive: string | null = null,
  reuseContentBanks = false,
) {
  const b = await syntheticPublishBody({ ...o }, { expectedActive });
  const r = await publish(h.api, b, {
    poolGate: 'warn',
    reuseContentBanks,
    activate: { expectedActive },
    actor: 'test',
    now: h.clock.now(),
  });
  clearConfigCache();
  return { ...r, manifest: b.manifest };
}

/** An avatar for 50 汪鑽 in the active release: the synthetic one has no 汪鑽 item on sale besides a title. */
export async function sellGemAvatar(h: Harness) {
  await h.admin`INSERT INTO content.release_shop_items
      (release_id, item_id, item_type, name, description, rarity, currency, price, asset_id, sort, bundle_items)
    SELECT release_id, 'avatar_gem', 'avatar', '汪鑽頭像', '', 'rare', 'gems', 50, 'avatar_gem', 3, ${[]}
    FROM content.active_release WHERE id = 1 ON CONFLICT DO NOTHING`;
}

let counter = 0;
export function uid(): string {
  counter++;
  return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`;
}
export function idemKey(prefix = 'k'): string {
  counter++;
  return `${prefix}-${counter.toString(36)}-${Date.now().toString(36)}`;
}

/** A verified store event, settled the way both store adapters do it (services/api/src/services/store-settlement.ts). */
export async function storeEvent(
  h: Harness,
  e: {
    id: string;
    type: 'PURCHASE' | 'REFUND';
    userId: string;
    productId: string;
    txId: string;
    platform?: 'app_store' | 'play_store';
  },
): Promise<{ status: string; detail?: string }> {
  const now = h.clock.now();
  const { config } = await loadActiveConfig(h.api, now);
  const ref = {
    platform: e.platform ?? 'app_store',
    txId: e.txId,
    environment: 'SANDBOX' as const,
    userId: e.userId,
    productId: e.productId,
    eventId: e.id,
  };
  return h.api.begin((tx) =>
    e.type === 'PURCHASE'
      ? settlePurchase(tx, { ...ref, purchasedAt: new Date(now) }, { now, config })
      : settleRefund(tx, ref, { now, config }),
  );
}
