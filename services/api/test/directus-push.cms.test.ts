/**
 * 推播通知 on a real Directus (ADR 0049): a disposable Directus 12 with the ka-publish hook and the real Game API. The Owner
 * edits, switches on, tests and stops notifications the way they do it in the CMS, and the API sends accordingly.
 * Skipped unless DIRECTUS_LOCAL_CLI points at a local `directus` CLI, as in directus-liveops.cms.test.ts.
 * Set KA_CMS_PUSH_HOLD to a number of seconds to keep the CMS running afterwards for a look at the pages.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect } from '@ka/db';
import { runPush } from '../src/services/push';
import type { PushMessage, PushSender } from '../src/services/expo-push';
import { ADMIN_URL, call as game, publishSynthetic, SECRETS, setup, token, uid, type Harness } from './helpers';

const cli = process.env.DIRECTUS_LOCAL_CLI;
const CMS_PORT = 8059;
const cms = `http://127.0.0.1:${CMS_PORT}`;
const CMS_DB = 'ka_cms_push_e2e';
const repo = resolve(import.meta.dirname, '../../..');

let h: Harness;
let api: Server;
let directus: ChildProcess | undefined;
let temporary = '';
const adminEmail = 'fixture-admin@example.com';
const password = randomBytes(18).toString('hex');

type Res = { status: number; body: any };
async function call(path: string, o: { method?: string; body?: unknown; bearer?: string } = {}): Promise<Res> {
  const r = await fetch(cms + path, {
    method: o.method ?? 'GET',
    headers: {
      ...(o.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(o.bearer ? { Authorization: `Bearer ${o.bearer}` } : {}),
    },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}
async function until<T>(what: string, fn: () => Promise<T | undefined | null | false>, ms = 120_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => undefined);
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(1000);
  }
}
const login = async (email: string, pw: string, otp?: string) => {
  const r = await call('/auth/login', { method: 'POST', body: { email, password: pw, ...(otp ? { otp } : {}) } });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.data.access_token as string;
};

type Role = { id: string; name: string };
async function makeUser(roleName: string, roles: Role[]) {
  const email = `fixture-${roleName.toLowerCase()}@example.com`;
  const role = roles.find((r) => r.name === roleName)!.id;
  const made = await call('/users', {
    method: 'POST',
    bearer: adminToken,
    body: { email, password, role, status: 'active' },
  });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  let token = await login(email, password);
  // the Owner policy enforces two-factor sign-in: enrol, then sign in again with a code
  if (roleName === 'Owner') {
    const otplib = createRequire(join(dirname(resolve(cli!)), 'package.json'))('otplib');
    const gen = await call('/users/me/tfa/generate', { method: 'POST', bearer: token, body: { password } });
    expect(gen.status, JSON.stringify(gen.body)).toBe(200);
    const secret = gen.body.data.secret as string;
    const enable = await call('/users/me/tfa/enable', {
      method: 'POST',
      bearer: token,
      body: { secret, otp: otplib.authenticator.generate(secret) },
    });
    expect(enable.status, JSON.stringify(enable.body)).toBe(204);
    token = await login(email, password, otplib.authenticator.generate(secret));
  }
  return { email, id: made.body.data.id as string, token };
}
let adminToken = '';

const sent: PushMessage[] = [];
const push: PushSender = {
  send: async (m) => (sent.push(...m), m.map((_, i) => ({ id: `t${i}` }))),
  receipts: async () => new Map(),
};

describe.skipIf(!cli)('real Directus: push notifications', () => {
  let owner = '';
  const staffId = randomUUID();
  const rows = async () =>
    (await call('/items/ka_push_notifications?sort=-priority&limit=-1', { bearer: owner })).body.data as Record<
      string,
      any
    >[];
  const rule = async (id: string) =>
    (await h.admin<Record<string, any>[]>`SELECT * FROM game.push_rules WHERE push_id = ${id}`)[0];
  const patch = (path: string, body: unknown) => call(`/items/${path}`, { method: 'PATCH', bearer: owner, body });

  beforeAll(async () => {
    h = await setup('cms_push', { overrides: { now: () => Date.now(), push } });
    await publishSynthetic(h, { releaseId: 'cms-push-1', seq: 1 });
    await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES (${staffId}, 'OWNER', true)`;
    api = createServer(async (req, res) => {
      const parts: Buffer[] = [];
      for await (const p of req) parts.push(p as Buffer);
      const r = await h.app.request(req.url!, {
        method: req.method,
        headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(parts),
      });
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json' });
      res.end(Buffer.from(await r.arrayBuffer()));
    });
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));

    const root = connect({ url: ADMIN_URL, max: 1 });
    await root.unsafe(`DROP DATABASE IF EXISTS ${CMS_DB} WITH (FORCE)`);
    await root.unsafe(`CREATE DATABASE ${CMS_DB}`);
    await root.end();
    const pg = new URL(ADMIN_URL);

    temporary = await mkdtemp(join(tmpdir(), 'qa-cms-push-'));
    await mkdir(join(temporary, 'extensions'));
    await writeFile(join(temporary, 'package.json'), JSON.stringify({ name: 'cms-push-fixture', private: true }));
    const hook = join(temporary, 'extensions', 'ka-publish');
    await cp(join(repo, 'infra/directus/extensions/ka-publish'), hook, { recursive: true });
    await cp(join(repo, 'infra/directus/schema'), join(hook, 'schema'), { recursive: true });
    // the Core licence takes 25 tables, so only the ones the hook's start-up needs beside the two under test
    const keep = ['ka_push_notifications', 'ka_push_settings', 'ka_config', 'ka_config_fields', 'ka_announcements'];
    keep.push('ka_cms_migrations', 'ka_cms_access_reports');
    const collections = JSON.parse(await readFile(join(hook, 'schema', 'collections.json'), 'utf8'));
    await writeFile(
      join(hook, 'schema', 'collections.json'),
      JSON.stringify(
        collections
          .filter((c: { collection: string }) => keep.includes(c.collection))
          .map((c: { fields?: { schema?: { foreign_key_table?: string } }[] }) => ({
            ...c,
            fields: c.fields?.filter((f) => !f.schema?.foreign_key_table || keep.includes(f.schema.foreign_key_table)),
          })),
      ),
    );
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: temporary,
      HOST: '127.0.0.1',
      PORT: String(CMS_PORT),
      PUBLIC_URL: cms,
      SECRET: randomBytes(32).toString('hex'),
      DB_CLIENT: 'pg',
      DB_HOST: pg.hostname,
      DB_PORT: pg.port,
      DB_DATABASE: CMS_DB,
      DB_USER: decodeURIComponent(pg.username),
      DB_PASSWORD: decodeURIComponent(pg.password),
      ADMIN_EMAIL: adminEmail,
      ADMIN_PASSWORD: password,
      PROJECT_OWNER: adminEmail,
      EXTENSIONS_PATH: join(temporary, 'extensions'),
      TELEMETRY: 'false',
      WEBSOCKETS_ENABLED: 'false',
      PM2_NO_INTERACTION: 'true',
      PM2_INTERACTOR_RPC_PORT: 'tcp://127.0.0.1:1',
      LOG_LEVEL: 'warn',
      KA_API_URL: `http://127.0.0.1:${(api.address() as { port: number }).port}`,
      KA_PUBLISH_SIGNING_SECRET: SECRETS.publishSigning,
    };
    await promisify(execFile)(process.execPath, [resolve(cli!), 'bootstrap'], {
      cwd: temporary,
      env,
      timeout: 180_000,
    });
    directus = spawn(process.execPath, [resolve(cli!), 'start'], {
      cwd: temporary,
      env,
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    await until('Directus to answer', async () => (await fetch(`${cms}/server/ping`)).ok);
    const admin = await login(adminEmail, password);
    adminToken = admin;
    // the hook's start-up setup: tables, then access, then the editor rows
    await until('the editor rows', async () => {
      const r = await call('/items/ka_config_fields?aggregate[count]=key', { bearer: admin });
      return Number(r.body?.data?.[0]?.count?.key ?? 0) > 200;
    });
  }, 400_000);

  afterAll(async () => {
    directus?.kill('SIGTERM');
    await sleep(1500);
    api?.close();
    await h?.close();
    const root = connect({ url: ADMIN_URL, max: 1 });
    await root.unsafe(`DROP DATABASE IF EXISTS ${CMS_DB} WITH (FORCE)`).catch(() => undefined);
    await root.end();
    if (temporary) await rm(temporary, { recursive: true, force: true });
  });

  it('starts with three notifications and everything switched off', async () => {
    const roles = (await call('/roles?fields=id,name&limit=-1', { bearer: adminToken })).body.data as Role[];
    const user = await makeUser('Owner', roles);
    owner = user.token;
    // not linked to a staff id yet: nothing can be changed
    const first = (await rows())[0]!;
    expect((await patch(`ka_push_notifications/${first.id}`, { title: '改一下' })).status).toBe(403);
    const link = await call(`/users/${user.id}`, {
      method: 'PATCH',
      bearer: adminToken,
      body: { ka_staff_id: staffId },
    });
    expect(link.status, JSON.stringify(link.body)).toBe(200);

    expect((await rows()).map((r) => r.kind)).toEqual(['FRIEND_INVITE', 'SEASON_END', 'DAILY']);
    expect((await call('/items/ka_push_settings/push', { bearer: owner })).body.data).toMatchObject({
      enabled: false,
      daily_cap: 1,
      quiet_from: '22:00:00',
    });
    expect(await h.admin`SELECT 1 FROM game.push_rules`).toHaveLength(0);
  });

  it('the main switch sends every notification along and turns the system on', async () => {
    const r = await patch('ka_push_settings/push', { enabled: true, daily_cap: 2 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [s] = await h.admin`SELECT enabled, daily_cap, quiet_from, quiet_to FROM game.push_settings`;
    expect(s).toEqual({ enabled: true, daily_cap: 2, quiet_from: 1320, quiet_to: 540 });
    expect(await h.admin`SELECT 1 FROM game.push_rules WHERE enabled`).toHaveLength(3);
    const daily = await until('the status line', async () =>
      (await rows()).find((x) => x.kind === 'DAILY' && x.api_state === '啟用中'),
    );
    expect(daily.api_next).toMatch(/19:30/);
    expect(daily.api_report).toMatch(/^送出 0・打開 0（—）/);
  });

  it('a change is live at once, and a refused one is not saved and says why', async () => {
    const daily = (await rows()).find((x) => x.kind === 'DAILY')!;
    expect(
      (
        await patch(`ka_push_notifications/${daily.id}`, {
          title: '{name}，來一場？',
          send_time: '12:15',
          weekdays: ['6', '7'],
        })
      ).status,
    ).toBe(200);
    expect(await rule(daily.id)).toMatchObject({
      title: '{name}，來一場？',
      send_minute: 735,
      weekdays: [6, 7],
      enabled: true,
    });
    const quiet = await patch(`ka_push_notifications/${daily.id}`, { send_time: '23:00' });
    expect(quiet.status).toBe(400);
    expect(quiet.body.errors[0].message).toContain('勿擾時段');
    const word = await patch(`ka_push_notifications/${daily.id}`, { body: '{friend} 在等你' });
    expect(word.body.errors[0].message).toContain('{friend}');
    expect((await rows()).find((x) => x.id === daily.id)).toMatchObject({ send_time: '12:15:00' });
    expect(await rule(daily.id)).toMatchObject({ send_minute: 735 });
    await patch(`ka_push_notifications/${daily.id}`, { enabled: false });
    expect(await rule(daily.id)).toMatchObject({ enabled: false });
  });

  it('a new one-time notification goes out, a test goes to one phone, and both can be followed', async () => {
    const id = uid();
    const t = await token(h, id);
    await game(h, 'GET', '/v1/me', { token: t });
    await game(h, 'PUT', '/v1/me/push/device', {
      token: t,
      body: { token: 'ExponentPushToken[cms-phone-1]', platform: 'ios' },
    });
    await h.admin`INSERT INTO game.friend_codes (user_id, code) VALUES (${id}, 'ABCD2345')`;
    const made = await call('/items/ka_push_notifications', {
      method: 'POST',
      bearer: owner,
      body: {
        kind: 'CUSTOM',
        enabled: true,
        title: '新年快樂',
        body: '{name}，新主題上線了',
        screen: 'TOPICS',
        send_at: new Date(Date.UTC(2099, 0, 1, 4)).toISOString(),
        test_code: 'abcd-2345',
      },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const pushId = made.body.data.id as string;
    expect((await patch(`ka_push_notifications/${pushId}`, { api_report: '送出 999' })).status).toBe(400);
    const row = await until('the test result', async () =>
      (await rows()).find((x) => x.id === pushId && /已寄到/.test(x.api_test ?? '')),
    );
    expect(row.test_code).toBeNull();
    expect(row.api_report ?? '').not.toContain('999');
    expect(sent.map((m) => m.title)).toEqual(['新年快樂']);

    expect(await runPush(h.api, push, Date.UTC(2099, 0, 1, 4, 1))).toMatchObject({ sent: 1 });
    expect((await call(`/items/ka_push_notifications/${pushId}`, { method: 'DELETE', bearer: owner })).status).toBe(
      204,
    );
    expect(await rule(pushId)).toBeUndefined();
  });

  it('keeps the built-in ones, and one switch stops everything', async () => {
    const [first] = await rows();
    const kept = await call(`/items/ka_push_notifications/${first!.id}`, { method: 'DELETE', bearer: owner });
    expect(kept.status).toBe(400);
    expect(kept.body.errors[0].message).toContain('不能刪除');
    expect((await patch('ka_push_settings/push', { enabled: false })).status).toBe(200);
    expect((await h.admin`SELECT enabled FROM game.push_settings`)[0]).toEqual({ enabled: false });
    await until('the status line', async () => (await rows()).every((x) => x.api_state !== '啟用中'));
    if (process.env.KA_CMS_PUSH_HOLD) {
      await patch('ka_push_settings/push', { enabled: true });
      await writeFile(join(tmpdir(), 'ka-cms-push.json'), JSON.stringify({ cms, adminEmail, password }));
      await sleep(Number(process.env.KA_CMS_PUSH_HOLD) * 1000);
    }
  }, 900_000);
});
