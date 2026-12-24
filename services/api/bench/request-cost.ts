/**
 * What one request costs, measured through the real Worker entry (src/index.ts): a fresh database client for every
 * invocation, as in production, a local JWKS server in place of Supabase Auth and the wire proxy in front of
 * PostgreSQL. LOCAL ONLY, against the database of scripts/dev-linux.sh.
 *
 *   REQUEST_COST_USERS=<uuid>,<uuid> DATABASE_URL=postgres://… pnpm --filter @ka/api bench:requests
 *
 * Columns: JWKS downloads, database connections, statements, round trips, KiB the database sent, KiB the app got and
 * CPU milliseconds of this process. `warm` repeats the request in the same isolate, which is what a player meets.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { EnvBindings } from '../src/env';
import worker from '../src/index';
import { startWireProxy } from './wire-proxy';

const target = new URL(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/knowledge_arena');
if (!['127.0.0.1', 'localhost'].includes(target.hostname))
  throw new Error('request-cost runs on a local database only');
const users = (process.env.REQUEST_COST_USERS ?? '').split(',').filter(Boolean);
if (!users.length) throw new Error('REQUEST_COST_USERS: a comma separated list of local player ids');

const PATHS = [
  '/v1/config',
  '/v1/me',
  '/v1/home?preview=1',
  '/v1/me/mail/unread-count',
  '/v1/me/missions',
  '/v1/liveops',
  '/v1/me/equipment',
  '/v1/social/me',
  '/v1/friends',
  '/v1/friends/requests',
  '/v1/friends/invitations',
  '/v1/ranked/availability',
  '/v1/me/ranked-track',
  '/v1/me/season-rewards',
  '/v1/me/level-rewards',
  '/v1/leaderboards/ranked?answerMode=MULTIPLE_CHOICE&top=100',
  '/v1/me/leaderboard-rank?board=ranked&answerMode=MULTIPLE_CHOICE&precision=bounded',
  '/v1/topics',
  '/v1/survival/categories',
  '/v1/me/stats',
  '/v1/me/achievements',
  '/v1/me/history',
  '/v1/me/ranked',
  '/v1/credits',
  '/v1/shop?includeItems=false',
  '/v1/shop/rotation',
  '/v1/shop/catalog',
  '/v1/me/wardrobe',
  '/v1/me/mail',
  '/v1/announcements',
  '/v1/referral',
  'POST /v1/social/presence {"state":"ONLINE"}',
];

async function main() {
  const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' };
  let jwks = 0;
  const auth = createServer((_req, res) => {
    jwks++;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((r) => auth.listen(0, '127.0.0.1', r));
  const issuer = 'http://127.0.0.1/auth/v1';
  const proxy = await startWireProxy({ targetHost: target.hostname, targetPort: Number(target.port) });
  const url = new URL(target);
  url.port = String(proxy.port);
  const secret = 'x'.repeat(40);
  const env = {
    ENVIRONMENT: 'development',
    DATABASE_URL: url.toString(),
    JWT_ISSUER: issuer,
    JWT_AUDIENCE: 'authenticated',
    SUPABASE_JWKS_URL: `http://127.0.0.1:${(auth.address() as AddressInfo).port}/jwks.json`,
    PUBLISH_SIGNING_SECRET: secret,
    SERVICE_SIGNING_SECRET: secret,
    TICKET_SECRET: secret,
    MEDIA_SIGNING_SECRET: secret,
    PUBLIC_API_URL: 'http://127.0.0.1:8797',
  } as EnvBindings;
  const tokens = await Promise.all(
    users.map((sub) =>
      new SignJWT({ role: 'authenticated', session_id: crypto.randomUUID() })
        .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
        .setSubject(sub)
        .setIssuer(issuer)
        .setAudience('authenticated')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(privateKey),
    ),
  );
  const trace = process.env.REQUEST_COST_TRACE;
  const send = async (spec: string, token: string) => {
    const m = /^POST (\S+) (.*)$/.exec(spec);
    const waits: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException() {} };
    const res = await worker.fetch(
      new Request(`http://api.local${m ? m[1] : spec}`, {
        method: m ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Client-Platform': 'ios' },
        body: m?.[2],
      }),
      env,
      ctx as unknown as ExecutionContext,
    );
    const bytes = (await res.arrayBuffer()).byteLength;
    await Promise.all(waits);
    return { status: res.status, bytes };
  };
  const measure = async (spec: string, token: string) => {
    proxy.reset();
    proxy.capture(!!trace && spec.includes(trace));
    const j = jwks;
    const conn = proxy.counters.connections;
    const cpu = process.cpuUsage();
    const { status, bytes } = await send(spec, token);
    const used = process.cpuUsage(cpu);
    const w = proxy.snapshot();
    if (trace && spec.includes(trace)) console.log(w.log.join('\n'));
    return {
      status,
      jwks: jwks - j,
      conn: w.connections - conn,
      stmts: w.statements,
      trips: w.roundTrips,
      dbKiB: +(w.bytesFromServer / 1024).toFixed(1),
      appKiB: +(bytes / 1024).toFixed(1),
      cpuMs: +((used.user + used.system) / 1000).toFixed(1),
    };
  };
  const rows: Record<string, Awaited<ReturnType<typeof measure>>> = {};
  for (const spec of PATHS) {
    await send(spec, tokens[0]!);
    await send(spec, tokens[1 % tokens.length]!);
    // the next player in a warm isolate: what is shared between players is already in memory
    rows[spec.slice(0, 60)] = await measure(spec, tokens[2 % tokens.length]!);
  }
  console.table(rows);
  const all = Object.values(rows);
  const sum = (k: 'jwks' | 'conn' | 'stmts' | 'trips' | 'dbKiB' | 'appKiB' | 'cpuMs') =>
    +all.reduce((n, r) => n + r[k], 0).toFixed(1);
  console.log(
    JSON.stringify({
      requests: all.length,
      jwks: sum('jwks'),
      connections: sum('conn'),
      statements: sum('stmts'),
      roundTrips: sum('trips'),
      dbKiB: sum('dbKiB'),
      appKiB: sum('appKiB'),
      cpuMs: sum('cpuMs'),
    }),
  );
  await proxy.close();
  auth.close();
}
void main().then(() => process.exit(0));
