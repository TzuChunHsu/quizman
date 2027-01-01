/**
 * Real Directus rehearsal for the LiveOps work (takeover spec §7): a disposable Directus 12 runtime (DIRECTUS_LOCAL_CLI)
 * with the ka-publish hook, its own empty CMS database, and the real Game API (this package's app) on an isolated
 * PostgreSQL database. It checks, against the real runtime:
 *   - the hook creates every collection, the 「活躍玩家」 dashboard and the roles and policies from schema/access,
 *   - the active-player projection arrives through the signed API with its exact/estimated labels,
 *   - the typed config editor: GameOps edits a key it may change, out-of-range and reasonless saves are refused,
 *     a high-risk group is refused by the row rule on ka_config, the Owner's invalid combination is refused by the
 *     API's config check, and "use default" removes the override,
 *   - LiveOps drafts: GameOps saves a redemption campaign (the typed code becomes a keyed digest and appears in no
 *     CMS or Game table) and a budgeted reward mail as API drafts; refused drafts are not saved; the Owner's
 *     announcement gets its field checks and audience line; nothing is published or paid,
 *   - least privilege: Support reads neither projection nor editor and cannot create campaigns; nobody can create
 *     editor rows.
 *   - the Core licence path: Directus without a licence refuses custom permission rules, so the hook installs the
 *     plain rows and enforces the declared rules itself (src/guard.js). Every check above runs through that path.
 * Core also caps active collections at 25 and seats at 3, so the fixture leaves out the collections this
 * test does not use, and suspends GameOps before Support gets the third seat.
 * Skipped unless DIRECTUS_LOCAL_CLI points at a local `directus` CLI (npm i directus@12.7.0 in a scratch folder).
 * Never touches a hosted database: both databases are created and dropped on the local test cluster.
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
import { runActivityJob } from '../src/services/activity';
import { ADMIN_URL, publishSynthetic, SECRETS, setup, type Harness } from './helpers';

const cli = process.env.DIRECTUS_LOCAL_CLI;
const CMS_PORT = 8058;
const cms = `http://127.0.0.1:${CMS_PORT}`;
const CMS_DB = 'ka_cms_liveops_e2e';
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

describe.skipIf(!cli)('real Directus: LiveOps dashboard, typed config editor and least privilege', () => {
  let admin = '';
  const users: Record<string, { email: string; id: string; token: string }> = {};
  let roles: Role[] = [];

  beforeAll(async () => {
    h = await setup('cms_liveops', {
      overrides: { now: () => Date.now(), redemptionKeys: { active: 1, keys: { 1: 'c3'.repeat(32) } } },
    });
    // the Game side: one registered player and one guest played today
    const release = (await publishSynthetic(h, { releaseId: 'cms-liveops-1', seq: 1 })).manifest.releaseId;
    for (const guest of [false, true]) {
      const user = randomUUID();
      await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest)
                    VALUES (${user}, 'p', ${`a${user.slice(0, 8)}`}, ${guest})`;
      await h.admin`
        INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, release_id, config_hash, ruleset, state,
                                    engine_state, started_at)
        VALUES (${randomUUID()}, ${user}, 'CLASSIC', 'MULTIPLE_CHOICE', ${release}, 't', 't', 'CANCELLED', '{}'::jsonb,
                now() - interval '1 minute')`;
    }
    await runActivityJob(h.deps.sql, Date.now());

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

    temporary = await mkdtemp(join(tmpdir(), 'qa-cms-liveops-'));
    await mkdir(join(temporary, 'extensions'));
    await writeFile(join(temporary, 'package.json'), JSON.stringify({ name: 'cms-liveops-fixture', private: true }));
    const hook = join(temporary, 'extensions', 'ka-publish');
    await cp(join(repo, 'infra/directus/extensions/ka-publish'), hook, { recursive: true });
    await cp(join(repo, 'infra/directus/schema'), join(hook, 'schema'), { recursive: true });
    const unused = ['ops_players', 'ops_matches', 'ops_purchases', 'ops_reports'];
    unused.push('ana_topic_stats', 'ana_topic_trend', 'ana_question_stats', 'ana_liveops');
    // V8 additions this test does not exercise (dashboards.db.test.ts and v8-mode.db.test.ts cover them)
    unused.push('ops_operating_mode_changes', 'ana_kpi', 'ana_economy_daily');
    // ASSET additions (cosmetic-assets.test.js and cosmetic-job-queue.db.test.ts cover them)
    unused.push('ka_cosmetic_assets', 'ana_cosmetic_usage');
    // IAP self-test log (iap-selftest.test.js covers the hook's result mapping)
    unused.push('ops_iap_selftests');
    // native purchase overview (iap-overview.test.js and iap-operations.db.test.ts cover the rows and the API)
    unused.push('ops_iap_transactions', 'ops_iap_notifications', 'ops_iap_testers');
    // referral campaigns (referral.test.js and referral.db.test.ts cover the hook and the API)
    unused.push('ka_referral_campaigns');
    // push notifications (push.test.js, push.db.test.ts and directus-push.cms.test.ts)
    unused.push('ka_push_notifications', 'ka_push_settings');
    // operations-ready catalogs (setup.test.js, achievements and missions hook tests and operations-ready.db.test.ts)
    unused.push('ka_achievements', 'ka_missions');
    // question revisions (question-editor.test.js and infra/directus/scripts/e2e-question-editor.mjs cover them)
    unused.push('ka_question_revisions');
    // store products and question reports (store-products.test.js, question-reports.db.test.ts and e2e-bank-import.mjs)
    unused.push('ka_store_products', 'ops_question_reports', 'ops_player_reports');
    // Category Survival drafts stay in on purpose: they are the 26th collection, one over the Core limit. The hook
    // skips the table the licence has no room for and still applies every other table and all access versions
    // (2026-12-19: one refused table used to stop the whole setup on the live CMS).
    const collections = JSON.parse(await readFile(join(hook, 'schema', 'collections.json'), 'utf8'));
    await writeFile(
      join(hook, 'schema', 'collections.json'),
      JSON.stringify(
        collections
          .filter((c: { collection: string }) => !unused.includes(c.collection))
          // and the links into them (ka_shop_items.asset_version), which would point at a missing collection
          .map((c: { fields?: { schema?: { foreign_key_table?: string } }[] }) => ({
            ...c,
            fields: c.fields?.filter((f) => !unused.includes(f.schema?.foreign_key_table ?? '')),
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
    admin = await login(adminEmail, password);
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

  it('the hook created the collections, the dashboard and the roles', async () => {
    for (const c of ['ana_activity', 'ka_config_fields', 'ka_config', 'ka_mail_campaigns'])
      expect((await call(`/collections/${c}`, { bearer: admin })).status, c).toBe(200);
    const boards = await call('/dashboards?fields=name,panels.name&limit=-1', { bearer: admin });
    const board = boards.body.data.find((d: { name: string }) => d.name === '活躍玩家');
    expect(board.panels.map((p: { name: string }) => p.name)).toEqual(
      expect.arrayContaining(['今日活躍（DAU）', '近 30 天活躍（MAU）', '數字是否精確']),
    );
    const rewards = boards.body.data.find((d: { name: string }) => d.name === '獎勵活動');
    expect(rewards.panels.map((p: { name: string }) => p.name)).toEqual(
      expect.arrayContaining(['進行中的兌換碼活動', '已發送的獎勵信件']),
    );
    // the collection over the licence limit was skipped, not created, and did not stop the rest
    expect((await call('/collections/ka_survival_drafts', { bearer: admin })).status).not.toBe(200);
    roles = (await call('/roles?fields=id,name&limit=-1', { bearer: admin })).body.data;
    for (const name of ['Owner', 'GameOps', 'Support'])
      expect(roles.some((r: { name: string }) => r.name === name)).toBe(true);

    const report = await call('/items/ka_cms_access_reports?sort=-id&limit=1&fields=summary', { bearer: admin });
    expect(report.body.data[0].summary).toContain('由 ka-publish 在每次存取時檢查');
    // the Core path: no installed managed permission carries a custom rule
    const perms = (
      await call('/permissions?limit=-1&fields=fields,permissions,validation,policy.name', { bearer: admin })
    ).body.data as {
      fields: string[] | null;
      permissions: object | null;
      validation: object | null;
      policy: { name: string } | null;
    }[];
    const managedRows = perms.filter((p) => p.policy?.name?.startsWith('QuizMan '));
    expect(managedRows.length).toBeGreaterThan(100);
    for (const p of managedRows) {
      expect(p.fields ?? ['*']).toContain('*');
      expect(Object.keys(p.permissions ?? {})).toEqual([]);
      expect(Object.keys(p.validation ?? {})).toEqual([]);
    }
    for (const role of ['Owner', 'GameOps']) users[role] = await makeUser(role, roles);
  });

  it('the active-player projection arrives with exact and estimated labels', async () => {
    const latest = await until('the activity sync', async () => {
      const r = await call('/items/ana_activity/LATEST', { bearer: users.GameOps!.token });
      return r.status === 200 ? r.body.data : null;
    });
    expect(latest).toMatchObject({
      dau: 2,
      dau_guests: 1,
      dau_registered: 1,
      dau_status: '精確',
      mau_status: '估計（下限）',
    });
    expect((await call('/items/ana_activity/LATEST', { bearer: users.Owner!.token })).status).toBe(200);
  });

  it('GameOps edits a key it may change; bounds and the reason are enforced', async () => {
    const t = users.GameOps!.token;
    const key = 'classic.questionsPerLevel';
    const row = (await call(`/items/ka_config_fields/${key}`, { bearer: t })).body.data;
    expect(row).toMatchObject({ kind: 'integer', use_default: true, current_text: '（使用預設）' });
    const before = row.value_integer as number;

    const noReason = await call(`/items/ka_config_fields/${key}`, {
      method: 'PATCH',
      bearer: t,
      body: { value_integer: 4 },
    });
    expect(noReason.status).toBe(400);
    expect(JSON.stringify(noReason.body)).toContain('修改原因');
    const tooBig = await call(`/items/ka_config_fields/${key}`, {
      method: 'PATCH',
      bearer: t,
      body: { value_integer: 11, change_reason: 'e2e' },
    });
    expect(tooBig.status).toBe(400);
    expect(JSON.stringify(tooBig.body)).toContain('不能大於');

    // questionsPerLevel must equal every stage quota, so the API's whole-config check refuses a lone change
    const invalid = await call(`/items/ka_config_fields/${key}`, {
      method: 'PATCH',
      bearer: t,
      body: { value_integer: before === 5 ? 6 : 5, change_reason: 'e2e' },
    });
    expect(invalid.status).toBe(400);
    expect(JSON.stringify(invalid.body)).toContain('設定值不正確');

    const lives = 'classic.initialLives';
    const ok = await call(`/items/ka_config_fields/${lives}`, {
      method: 'PATCH',
      bearer: t,
      body: { value_integer: 2, change_reason: 'e2e: fewer lives' },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const cfg = (await call('/items/ka_config/classic', { bearer: admin })).body.data;
    expect(cfg.overrides).toEqual({ initialLives: 2 });
    expect(cfg.change_reason).toContain('classic.initialLives');
    const back = (await call(`/items/ka_config_fields/${lives}`, { bearer: t })).body.data;
    expect(back).toMatchObject({ value_integer: 2, current_text: '2', use_default: false });

    const reset = await call(`/items/ka_config_fields/${lives}`, {
      method: 'PATCH',
      bearer: t,
      body: { use_default: true, change_reason: 'e2e: back to default' },
    });
    expect(reset.status).toBe(200);
    expect((await call('/items/ka_config/classic', { bearer: admin })).body.data.overrides).toEqual({});
  });

  it('a high-risk group is refused for GameOps by the row rule and allowed for the Owner', async () => {
    const key = 'flags.rankedText';
    const refused = await call(`/items/ka_config_fields/${key}`, {
      method: 'PATCH',
      bearer: users.GameOps!.token,
      body: { value_boolean: false, change_reason: 'e2e' },
    });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('你的角色不能修改');
    const owner = await call(`/items/ka_config_fields/${key}`, {
      method: 'PATCH',
      bearer: users.Owner!.token,
      body: { value_boolean: false, change_reason: 'e2e: owner' },
    });
    expect(owner.status, JSON.stringify(owner.body)).toBe(200);
    expect((await call('/items/ka_config/flags', { bearer: admin })).body.data.overrides).toEqual({
      rankedText: false,
    });
  });

  it('設定總覽: one save of several settings keeps every rule of the one-by-one editor', async () => {
    const page = (role: string) => call('/quizman/settings', { bearer: users[role]!.token });
    const save = (role: string, changes: unknown) =>
      call('/quizman/settings', { method: 'POST', bearer: users[role]!.token, body: { changes } });
    const before = (await page('GameOps')).body.data;
    expect(before.fields.length).toBeGreaterThan(400);
    // flags.rankedText was saved by the Owner above and is not published
    const flag = (rows: { key: string }[]) => rows.find((f) => f.key === 'flags.rankedText');
    expect(flag(before.fields)).toMatchObject({ value: false, live: true, changed: true, unpublished: true });
    expect(before.live.releaseId).toBe('cms-liveops-1');

    // the role rule holds (guard.js or Directus), and nothing of a refused save stays
    const mixed = await save('GameOps', [
      { key: 'classic.initialLives', value: 2 },
      { key: 'flags.rankedText', value: true },
    ]);
    expect(mixed.status, JSON.stringify(mixed.body)).toBe(403);
    expect(mixed.body.errors[0].message).toContain('你的角色不能修改');
    expect((await call('/items/ka_config/classic', { bearer: admin })).body.data.overrides).toEqual({});

    // two settings that are only right together
    const alone = await save('GameOps', [{ key: 'user.nicknameMin', value: 18 }]);
    expect(alone.status).toBe(400);
    const both = [
      { key: 'user.nicknameMin', value: 18 },
      { key: 'user.nicknameMax', value: 20 },
    ];
    expect((await save('GameOps', both)).status).toBe(200);
    const row = (await call('/items/ka_config/user', { bearer: admin })).body.data;
    expect(row.overrides).toEqual({ nicknameMin: 18, nicknameMax: 20 });
    expect(row.change_reason).toContain('設定總覽');

    const owner = await save('Owner', [
      { key: 'flags.rankedText', reset: true },
      { key: 'user.nicknameMin', reset: true },
      { key: 'user.nicknameMax', reset: true },
    ]);
    expect(owner.status, JSON.stringify(owner.body)).toBe(200);
    expect((await call('/items/ka_config/flags', { bearer: admin })).body.data.overrides).toEqual({});
    expect((await call('/quizman/settings')).status).toBe(401);
  });

  it('LiveOps drafts: a redemption campaign, a reward mail and an announcement save through the real hook', async () => {
    const opsStaff = randomUUID();
    await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${opsStaff}, 'OPS')`;
    const link = await call(`/users/${users.GameOps!.id}`, {
      method: 'PATCH',
      bearer: admin,
      body: { ka_staff_id: opsStaff },
    });
    expect(link.status, JSON.stringify(link.body)).toBe(200);
    const t = users.GameOps!.token;

    // Redemption: the draft reaches the API before Directus writes the row; the typed code is kept as a keyed digest.
    const code = 'LIVEOPSREHEARSAL7';
    const made = await call('/items/ka_redeem_campaigns', {
      method: 'POST',
      bearer: t,
      body: {
        code_type: 'PUBLIC',
        purpose: 'COMMUNITY',
        title: '社群兌換演練',
        coins: 50,
        total_limit: 100,
        per_player_limit: 1,
        budget_coins: 5000,
        public_code: code,
      },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const redeemId = made.body.data.id as string;
    expect(
      await h.admin`SELECT status, created_by FROM economy.redeem_campaigns WHERE campaign_id = ${redeemId}`,
    ).toEqual([{ status: 'DRAFT', created_by: opsStaff }]);
    expect(await h.admin`SELECT single_use FROM economy.redeem_codes WHERE campaign_id = ${redeemId}`).toEqual([
      { single_use: false },
    ]);
    await until('the redemption status on the CMS row', async () => {
      const r = await call(`/items/ka_redeem_campaigns/${redeemId}?fields=api_status`, { bearer: t });
      return r.body?.data?.api_status === 'DRAFT';
    });
    // the usage and abuse line the 「獎勵活動」 dashboard lists
    const report = await call(`/items/ka_redeem_campaigns/${redeemId}?fields=api_report`, { bearer: t });
    expect(report.body.data.api_report).toBe(
      '已兌換 0 次（0 人）／上限 100・最近一小時 0 次・已發 0 金幣／0 靈感・金幣預算剩 5000',
    );
    const forged = await call(`/items/ka_redeem_campaigns/${redeemId}`, {
      method: 'PATCH',
      bearer: t,
      body: { api_report: '偽造' },
    });
    expect(forged.status).toBeGreaterThanOrEqual(400);
    // A draft the API refuses is not saved, and the message does not repeat the code.
    const refused = await call('/items/ka_redeem_campaigns', {
      method: 'POST',
      bearer: t,
      body: { code_type: 'PUBLIC', purpose: 'COMMUNITY', title: '沒有獎勵', public_code: 'NOREWARD123' },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(refused.body)).toContain('兌換碼活動沒有存檔');
    expect(JSON.stringify(refused.body)).not.toContain('NOREWARD123');
    expect(
      (await call('/items/ka_redeem_campaigns?filter[title][_eq]=沒有獎勵&fields=id', { bearer: t })).body.data,
    ).toEqual([]);
    // Support may not create campaigns: checked in the least-privilege test once Support has a seat.

    // Reward mail: saved as an API draft with its budget; a budget below one attachment is refused before saving.
    const mail = await call('/items/ka_mail_campaigns', {
      method: 'POST',
      bearer: t,
      body: {
        kind: 'EVENT_REWARD',
        title: '活動獎勵演練',
        body: '感謝參加活動',
        coins: 30,
        audience: 'ALL_REGISTERED',
        budget_coins: 300,
      },
    });
    expect(mail.status, JSON.stringify(mail.body)).toBe(200);
    const mailId = mail.body.data.id as string;
    await until('the mail draft in the Game API', async () => {
      const [m] =
        await h.admin`SELECT status, coins, budget_coins FROM game.mail_campaigns WHERE campaign_id = ${mailId}`;
      return m && m.status === 'DRAFT' && m.coins === 30 && Number(m.budget_coins) === 300;
    });
    const tooSmall = await call('/items/ka_mail_campaigns', {
      method: 'POST',
      bearer: t,
      body: {
        kind: 'EVENT_REWARD',
        title: '預算不足',
        body: '預算不足',
        coins: 30,
        audience: 'ALL_REGISTERED',
        budget_coins: 10,
      },
    });
    expect(tooSmall.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(tooSmall.body)).toContain('信件無法儲存');
    // Nothing is published and nobody is paid: publishing is only the approved admin action.
    expect(await h.admin`SELECT count(*)::int AS n FROM game.mail_state WHERE campaign_id = ${mailId}`).toEqual([
      { n: 0 },
    ]);

    // Announcement (Owner): field checks run at save time and the audience line is written for the reviewer.
    const o = users.Owner!.token;
    const badAnnouncement = await call('/items/ka_announcements', {
      method: 'POST',
      bearer: o,
      body: { title: '緊急維護', body: '今晚維護', status: 'draft', urgent: true },
    });
    expect(badAnnouncement.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(badAnnouncement.body)).toContain('緊急公告必須設定結束時間');
    const announcement = await call('/items/ka_announcements', {
      method: 'POST',
      bearer: o,
      body: {
        title: '新題庫上線',
        body: '本週新增題目',
        status: 'draft',
        category: 'UPDATE',
        audience: 'REGISTERED',
        platforms: ['android'],
        min_app_version: '1.4.0',
      },
    });
    expect(announcement.status, JSON.stringify(announcement.body)).toBe(200);
    const saved = await call(`/items/ka_announcements/${announcement.body.data.id}?fields=audience_summary`, {
      bearer: o,
    });
    expect(saved.body.data.audience_summary).toBe('已綁定帳號的玩家・Android・App 1.4.0 以上');
    // GameOps has no announcement permissions.
    expect((await call('/items/ka_announcements', { bearer: t })).status).toBe(403);

    // The typed code never reached the CMS database (rows, revisions, activity) or any Game table.
    const scan = async (url: string) => {
      const db = connect({ url, max: 1 });
      try {
        const tables = await db<{ s: string; t: string }[]>`
          SELECT table_schema AS s, table_name AS t FROM information_schema.tables
          WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`;
        const hits: string[] = [];
        for (const { s, t: table } of tables) {
          const [r] = await db.unsafe<{ n: number }[]>(
            `SELECT count(*)::int AS n FROM "${s}"."${table}" x WHERE strpos(upper(x::text), $1) > 0`,
            [code],
          );
          if (r!.n > 0) hits.push(`${s}.${table}`);
        }
        return hits;
      } finally {
        await db.end();
      }
    };
    const cmsUrl = new URL(ADMIN_URL);
    cmsUrl.pathname = `/${CMS_DB}`;
    expect(await scan(cmsUrl.toString())).toEqual([]);
    const gameUrl = new URL(ADMIN_URL);
    gameUrl.pathname = '/ka_test_cms_liveops';
    expect(await scan(gameUrl.toString())).toEqual([]);
  });

  it('least privilege: nobody creates editor rows or edits their metadata; Support sees neither page', async () => {
    const create = await call('/items/ka_config_fields', {
      method: 'POST',
      bearer: users.Owner!.token,
      body: { key: 'made.up', group: 'flags' },
    });
    expect([400, 403]).toContain(create.status);
    const meta = await call('/items/ka_config_fields/classic.initialLives', {
      method: 'PATCH',
      bearer: users.GameOps!.token,
      body: { range_text: 'anything', change_reason: 'x' },
    });
    expect([400, 403]).toContain(meta.status);
    // GameOps may not stamp a release as published or approve its own campaign result
    const stamp = await call('/items/ka_releases', {
      method: 'POST',
      bearer: users.GameOps!.token,
      body: { release_id: 'e2e-1', status: 'published' },
    });
    expect([400, 403]).toContain(stamp.status);
    // Core gives three seats: suspend GameOps so Support can sign in
    expect(
      (await call(`/users/${users.GameOps!.id}`, { method: 'PATCH', bearer: admin, body: { status: 'suspended' } }))
        .status,
    ).toBe(200);
    users.Support = await makeUser('Support', roles);
    const support = users.Support.token;
    expect((await call('/items/ka_config_fields?limit=1', { bearer: support })).status).toBe(403);
    expect((await call('/items/ana_activity', { bearer: support })).status).toBe(403);
    expect((await call('/items/ka_config', { bearer: support })).status).toBe(403);
    expect((await call('/quizman/settings', { bearer: support })).status).toBe(403);
    const supportRedeem = await call('/items/ka_redeem_campaigns', {
      method: 'POST',
      bearer: support,
      body: { code_type: 'PUBLIC', purpose: 'COMMUNITY', title: '客服不可建立', coins: 1, budget_coins: 1 },
    });
    expect(supportRedeem.status).toBe(403);
    // Support may file only the requests on its list, and only its own profile
    const ask = await call('/items/ops_admin_requests', {
      method: 'POST',
      bearer: support,
      body: { action: 'wallet_set', target_id: 'x', reason: 'e2e', params: {} },
    });
    expect(ask.status).toBe(400);
    expect(JSON.stringify(ask.body)).toContain('不在你的角色允許的範圍內');
    const other = await call(`/users/${users.Owner!.id}`, {
      method: 'PATCH',
      bearer: support,
      body: { first_name: 'x' },
    });
    expect([400, 403]).toContain(other.status);
    const self = await call('/users/me', { method: 'PATCH', bearer: support, body: { first_name: 'Support' } });
    expect(self.status, JSON.stringify(self.body)).toBe(200);
    const promote = await call('/users/me', { method: 'PATCH', bearer: support, body: { role: roles[0]!.id } });
    expect([400, 403]).toContain(promote.status);
    const me = (await call('/users/me?fields=*', { bearer: support })).body.data;
    expect(me.token ?? null).toBeNull();
  });
});
