/**
 * Migration upgrade paths (spec §16): a database stopped at an older migration, holding player data, is brought to the
 * latest schema by the runner (and by the SQL-editor bundle) and must end up identical to a fresh database, keep the
 * player's money and profile, pass every security check and serve the current API end to end.
 *
 * Start points: 0026 (last migration confirmed in production), 0030, 0031 (minimization v2), 0033 (liveops, PR #11/#12)
 * 0034, 0040 and 0055 (hosted ledger on 2026-12-17). The empty path is every other DB test file.
 */
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildBundle, listMigrations, migrate, MIGRATIONS_DIR, verifyDatabase } from '@ka/db/tooling';
import { connect, type Sql } from '@ka/db';
import { afterAll, describe, expect, it } from 'vitest';
import { resetSchemaCapsCache } from '../src/services/schema-caps';
import { resetPlanSchemaCache } from '../src/services/solo';
import { resetAnalyticsSchemaCache } from '../src/services/analytics';
import { resetRankSnapshotTableCache } from '../src/services/leaderboards';
import { resetRateLimitTableCache } from '../src/lib/ratelimit';

/** Every cached "migration applied" answer: the earlier tests ran on the latest schema, this one runs on 0026. */
function forgetSchemaChecks() {
  resetSchemaCapsCache();
  resetPlanSchemaCache();
  resetAnalyticsSchemaCache();
  resetRankSnapshotTableCache();
  resetRateLimitTableCache();
}
import { clearConfigCache, loadActiveConfig } from '../src/services/config-provider';
import { pruneSocial } from '../src/services/social';
import { referralTick } from '../src/services/referral';
import { runScheduled } from '../src/jobs/tasks';
import { syntheticManifest } from '../src/dev/synthetic';
import { ManifestZ, manifestHash, publish } from '../src/services/releases';
import { createPurchaseIntent } from '../src/services/iap-apple';
import { cosmeticVersion, shopItem } from './cosmetic-fixtures';
import {
  SECRETS,
  attach,
  call,
  idemKey,
  publishSynthetic,
  signedCall,
  token,
  withTestMigrationLock,
  type Harness,
} from './helpers';

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres';
const withDb = (url: string, db: string) => url.replace(/\/[^/]*$/, `/${db}`);
const LATEST = listMigrations().at(-1)!.name;
const REQUIRED: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).quizman
  .requiresGameMigration;

/** Create database `db` and run the migrations whose names sort at or below `upTo` (all when null). */
async function createAt(db: string, upTo: string | null, apply?: (sql: Sql) => Promise<unknown>) {
  const root = connect({ url: ADMIN_URL, max: 1 });
  const dir = mkdtempSync(join(tmpdir(), 'upgrade-'));
  for (const m of listMigrations().filter((x) => upTo === null || x.name.slice(0, 4) <= upTo))
    symlinkSync(join(MIGRATIONS_DIR, m.name), join(dir, m.name));
  await root.unsafe(`SELECT pg_advisory_lock(7071107)`);
  try {
    await root.unsafe(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await root.unsafe(`CREATE DATABASE ${db}`);
    const adm = connect({ url: withDb(ADMIN_URL, db), max: 1 });
    await (apply ? apply(adm) : migrate(adm, dir));
    return adm;
  } finally {
    await root.unsafe(`SELECT pg_advisory_unlock(7071107)`);
    await root.end();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Everything a migration defines, as sorted text: columns, constraints, indexes, policies, functions, grants. */
async function fingerprint(sql: Sql): Promise<string[]> {
  const app = `('game','economy','content','ops','analytics','cleanup','public','auth_link')`;
  const rows = await sql.unsafe<{ k: string }[]>(`
    SELECT 'col ' || table_schema || '.' || table_name || '.' || column_name || ' ' || data_type || ' ' ||
           is_nullable || ' ' || coalesce(column_default, '') AS k
      FROM information_schema.columns WHERE table_schema IN ${app}
    UNION ALL
    SELECT 'con ' || n.nspname || '.' || t.relname || ' ' || c.conname || ' ' || pg_get_constraintdef(c.oid)
      FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname IN ${app}
    UNION ALL
    SELECT 'idx ' || schemaname || ' ' || indexdef FROM pg_indexes WHERE schemaname IN ${app}
    UNION ALL
    SELECT 'pol ' || schemaname || '.' || tablename || ' ' || policyname || ' ' || permissive || ' ' || cmd || ' ' ||
           array_to_string(roles, ',') || ' ' || coalesce(qual, '') || ' ' || coalesce(with_check, '')
      FROM pg_policies WHERE schemaname IN ${app}
    UNION ALL
    SELECT 'fn ' || p.oid::regprocedure::text || ' ' || p.proowner::regrole::text || ' ' || p.prosecdef || ' ' ||
           md5(p.prosrc) || ' ' || coalesce(array_to_string(p.proconfig, ','), '')
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ${app}
    UNION ALL
    SELECT 'trg ' || c.relname || ' ' || t.tgname || ' ' || t.tgenabled::text
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT t.tgisinternal AND n.nspname IN ${app}
    UNION ALL
    SELECT 'grant ' || table_schema || '.' || table_name || ' ' || grantee || ' ' || privilege_type
      FROM information_schema.role_table_grants WHERE table_schema IN ${app}
    UNION ALL
    SELECT 'rls ' || n.nspname || '.' || c.relname || ' ' || c.relrowsecurity || ' ' || c.relforcerowsecurity ||
           ' ' || c.relpersistence::text
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname IN ${app}
  `);
  return rows.map((r) => r.k).sort();
}

const failed = (rows: { check_id: string; passed: boolean; detail: string }[]) =>
  rows.filter((r) => !r.passed).map((r) => `${r.check_id}: ${r.detail}`);

let reference: string[] = [];
const open: Sql[] = [];
const harnesses: Harness[] = [];
afterAll(async () => {
  for (const g of harnesses) await g.close();
  for (const s of open) await s.end();
});

describe('migration upgrade paths', () => {
  it('a fresh database is the reference', async () => {
    const fresh = await createAt('ka_test_upgrade_fresh', null);
    open.push(fresh);
    reference = await fingerprint(fresh);
    expect(reference.length).toBeGreaterThan(500);
    expect(failed(await verifyDatabase(fresh))).toEqual([]);
  });

  for (const start of ['0026', '0030', '0031', '0033', '0034', '0040', '0055']) {
    it(`from ${start}: data kept, schema equal to fresh, checks pass, API works`, async () => {
      const name = `upgrade_${start}`;
      const db = `ka_test_${name}`;
      const adm = await createAt(db, start);
      // a player and their money from before the upgrade (tables unchanged in shape since 0004)
      const old = randomUUID();
      await adm`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${old}, 'old', ${`o${start}`})`;
      await adm`INSERT INTO economy.wallets (user_id, currency, balance) VALUES (${old}, 'coins', 777), (${old}, 'gems', 55)`;

      const done = await withTestMigrationLock(async () => {
        const applied = await migrate(adm);
        await adm.unsafe(`ALTER ROLE ka_api WITH NOLOGIN PASSWORD NULL`);
        await adm.unsafe(`ALTER ROLE quizman_api WITH PASSWORD 'quizman_api_test'`);
        return applied;
      });
      expect(done.at(-1)).toBe(LATEST);
      expect(done.every((m) => m.slice(0, 4) > start)).toBe(true);
      open.push(adm);

      expect(await fingerprint(adm)).toEqual(reference);
      expect(failed(await verifyDatabase(adm))).toEqual([]);
      const [w] = await adm<{ coins: string; gems: string }[]>`
        SELECT sum(balance) FILTER (WHERE currency = 'coins')::text AS coins,
               sum(balance) FILTER (WHERE currency = 'gems')::text AS gems
        FROM economy.wallets WHERE user_id = ${old}`;
      expect(w).toEqual({ coins: '777', gems: '55' });

      // the current API on the upgraded database
      resetSchemaCapsCache();
      clearConfigCache();
      const g = await attach(name, { start: Date.now() });
      harnesses.push(g);
      await publishSynthetic(g, { releaseId: `r-up-${start}`, seq: 1 });
      const me = await call(g, 'GET', '/v1/me', { token: await token(g, old) });
      expect(me.status, JSON.stringify(me.body.error)).toBe(200);
      expect(me.body.data.wallet).toMatchObject({ coins: 777, gems: 55 });
      const tok = await token(g, randomUUID());
      const q = await call(g, 'POST', '/v1/solo/entry-quotes', {
        token: tok,
        body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
      });
      expect(q.status, JSON.stringify(q.body.error)).toBe(201);
      const r = await call(g, 'POST', '/v1/solo/runs', {
        token: tok,
        body: { quoteId: q.body.data.quoteId },
        idem: idemKey('up'),
      });
      expect(r.status, JSON.stringify(r.body.error)).toBe(201);
      const run = r.body.data.run;
      const n = await call(g, 'POST', `/v1/solo/runs/${run.runId}/next`, {
        token: tok,
        body: { expectedRevision: run.revision },
      });
      expect(n.status, JSON.stringify(n.body.error)).toBe(200);
      const fin = await call(g, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
        token: tok,
        body: { expectedRevision: n.body.data.run.revision },
        idem: idemKey('upf'),
      });
      expect(fin.status, JSON.stringify(fin.body.error)).toBe(200);
    });
  }

  // Merging main deploys the Workers before anyone pastes the migrations (OWNER_SETUP_REQUIRED.md A8), so the new
  // API must keep the core loop working on the production starting point until they are applied.
  it.each(['0026', '0040'])(
    'the current API on %s before migrations: profile, wallet and a solo run work',
    async (start) => {
      const name = `api_before_${start}`;
      const adm = await createAt(`ka_test_${name}`, start);
      await withTestMigrationLock(async () => {
        await adm.unsafe(`ALTER ROLE ka_api WITH NOLOGIN PASSWORD NULL`);
        await adm.unsafe(`ALTER ROLE quizman_api WITH PASSWORD 'quizman_api_test'`);
      });
      open.push(adm);
      const old = randomUUID();
      await adm`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${old}, 'old', 'obefore')`;
      await adm`INSERT INTO economy.wallets (user_id, currency, balance) VALUES (${old}, 'coins', 321), (${old}, 'gems', 12)`;

      forgetSchemaChecks();
      clearConfigCache();
      const g = await attach(name, { start: Date.now() });
      harnesses.push(g);
      await publishSynthetic(g, { releaseId: `r-before-${start}`, seq: 1 }, null, true);
      const me = await call(g, 'GET', '/v1/me', { token: await token(g, old) });
      expect(me.status, JSON.stringify(me.body.error)).toBe(200);
      expect(me.body.data.wallet).toMatchObject({ coins: 321, gems: 12 });
      const shop = await call(g, 'GET', '/v1/shop/catalog', { token: await token(g, old) });
      expect(shop.status, JSON.stringify(shop.body.error)).toBe(200);
      expect(shop.body.data).toMatchObject({ items: expect.any(Array), types: expect.any(Array) });
      const tok = await token(g, randomUUID());
      const q = await call(g, 'POST', '/v1/solo/entry-quotes', {
        token: tok,
        body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
      });
      expect(q.status, JSON.stringify(q.body.error)).toBe(201);
      const r = await call(g, 'POST', '/v1/solo/runs', {
        token: tok,
        body: { quoteId: q.body.data.quoteId },
        idem: idemKey('before'),
      });
      expect(r.status, JSON.stringify(r.body.error)).toBe(201);
      const run = r.body.data.run;
      const n = await call(g, 'POST', `/v1/solo/runs/${run.runId}/next`, {
        token: tok,
        body: { expectedRevision: run.revision },
      });
      expect(n.status, JSON.stringify(n.body.error)).toBe(200);
      const fin = await call(g, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
        token: tok,
        body: { expectedRevision: n.body.data.run.revision },
        idem: idemKey('beforef'),
      });
      expect(fin.status, JSON.stringify(fin.body.error)).toBe(200);
    },
  );

  // The player surfaces and scheduled jobs added after 0040 (announcements, mail, redemption, survival history,
  // activity) must answer without a server error on the hosted floor until 0041-0051 are applied: each reads its table
  // through a schema check and falls back, so a deploy before the migrations does not break the app or the cron tick.
  // The start point is the migration this Worker declares it requires (package.json quizman.requiresGameMigration),
  // which tools/deploy/guard.mjs checks against supabase/hosted-ledger.json before every deploy: raising the
  // requirement moves this test with it, so the declared floor is always the one the API was proven on.
  it('the current API on its declared migration floor: new player surfaces and the scheduler degrade without errors', async () => {
    expect(listMigrations().map((m) => m.name.slice(0, 4))).toContain(REQUIRED);
    const name = `api_before_${REQUIRED}_surfaces`;
    const adm = await createAt(`ka_test_${name}`, REQUIRED);
    await withTestMigrationLock(async () => {
      await adm.unsafe(`ALTER ROLE ka_api WITH NOLOGIN PASSWORD NULL`);
      await adm.unsafe(`ALTER ROLE quizman_api WITH PASSWORD 'quizman_api_test'`);
    });
    open.push(adm);
    const player = randomUUID();
    await adm`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${player}, 'p', 'psurface')`;

    forgetSchemaChecks();
    clearConfigCache();
    const g = await attach(name, { start: Date.parse('2026-12-17T06:00:00Z') });
    harnesses.push(g);
    await publishSynthetic(g, { releaseId: 'r-before-surfaces', seq: 1 }, null, true);
    const tok = await token(g, player);
    const reads: [string, string, Record<string, unknown>?][] = [
      ['GET', '/v1/config'],
      ['GET', '/v1/me'],
      ['GET', '/v1/announcements'],
      ['GET', '/v1/me/mail'],
      ['GET', '/v1/me/mail/unread-count'],
      ['GET', '/v1/me/mail/history'],
      ['GET', '/v1/me/equipment'],
      ['GET', '/v1/topics'],
      ['GET', '/v1/survival/categories'],
    ];
    for (const [method, path] of reads) {
      const res = await call(g, method as 'GET', path, { token: tok });
      expect(res.status, `${path} ${JSON.stringify(res.body.error)}`).toBe(200);
    }
    // writes on tables that do not exist yet answer a client error, never a 500
    const read = await call(g, 'PUT', '/v1/announcements/r-before-surfaces/none/read', { token: tok });
    expect(read.status, JSON.stringify(read.body.error)).toBeLessThan(500);
    // redemption is behind flags.customRedeem (off): a 403, not a database error
    const history = await call(g, 'GET', '/v1/me/redeem/history', { token: tok });
    expect(history.status, JSON.stringify(history.body.error)).toBeLessThan(500);
    const redeem = await call(g, 'POST', '/v1/me/redeem', {
      token: tok,
      body: { code: 'NOTAREALCODE1' },
      idem: idemKey('redeem-before'),
    });
    expect(redeem.status, JSON.stringify(redeem.body.error)).toBeLessThan(500);
    // the operator dashboards answer on the floor, with the sources that are missing marked NO_DATA (never a 500)
    const dash = await signedCall(g, 'GET', '/internal/analytics/dashboards', undefined, SECRETS.publishSigning);
    expect(dash.status, JSON.stringify(dash.body.error)).toBe(200);
    const kpis = Object.fromEntries(
      (dash.body.data.kpis as { id: string; status: string }[]).map((k) => [k.id, k.status]),
    );
    expect(kpis['economy.unavailable']).toBe('NO_DATA');
    expect(kpis['gameplay.survival_7d']).toBe('NO_DATA');
    expect(kpis['players.registered']).toBe('EXACT');
    expect(dash.body.data.economy).toEqual([]);

    // one scheduler tick on a minute where every step is due, including analytics and the activity job
    const errors: string[] = [];
    const res = await runScheduled(g.api, Date.parse('2026-12-17T06:00:00Z'), (level, message, fields) => {
      if (level === 'error') errors.push(`${message} ${JSON.stringify(fields ?? {})}`);
    });
    expect(errors).toEqual([]);
    expect(Object.entries(res).filter(([, v]) => (v as { error?: boolean })?.error)).toEqual([]);
  });

  // The V8 additions (汪鑽 grants, the stored operating mode) need 0053. On a V7 database (0052) the same code keeps the
  // deploy's single-owner default and refuses the new writes with FEATURE_UNAVAILABLE instead of a database error.
  it('the V8 code on a 0052 database: deploy default mode, gem grants refused cleanly, plain mail still works', async () => {
    const name = 'v8_on_0052';
    const adm = await createAt(`ka_test_${name}`, '0052');
    open.push(adm);
    const owner = randomUUID();
    await adm`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER')`;
    forgetSchemaChecks();
    clearConfigCache();
    const g = await attach(name, { start: Date.now(), overrides: { operatingMode: 'SINGLE_OWNER' } });
    harnesses.push(g);
    await publishSynthetic(g, { releaseId: 'r-v8-on-0052', seq: 1 }, null, true);
    const signed = (method: 'GET' | 'POST', path: string, body?: unknown) =>
      signedCall(g, method, path, body, SECRETS.publishSigning);
    const mode = await signed('GET', `/internal/admin/mode?staffId=${owner}`);
    expect(mode.status, JSON.stringify(mode.body.error)).toBe(200);
    expect(mode.body.data).toMatchObject({ mode: 'SINGLE_OWNER', source: 'DEPLOY', role: 'OWNER' });
    const reauth = { method: 'TOTP', at: new Date().toISOString() };
    const sw = await signed('POST', '/internal/admin/mode', {
      owner,
      mode: 'MULTI_APPROVER',
      reason: '切換營運模式測試',
      reauth,
    });
    expect(sw.body.error?.code).toBe('FEATURE_UNAVAILABLE');
    const mail = { editedBy: owner, kind: 'EVENT_REWARD', title: '禮物', body: '送你', audience: 'ALL_REGISTERED' };
    const gems = await signed('POST', '/internal/mail/drafts', { ...mail, campaignId: randomUUID(), gems: 5 });
    expect(gems.body.error?.code).toBe('FEATURE_UNAVAILABLE');
    const coins = await signed('POST', '/internal/mail/drafts', { ...mail, campaignId: randomUUID(), coins: 5 });
    expect(coins.status, JSON.stringify(coins.body.error)).toBe(200);
  });

  // ASSET-04/05: the cosmetic code on a 0055 database (no 0056) still publishes plain releases and serves the shop, and
  // refuses a release that carries cosmetic art with a clear message instead of a database error.
  it('the cosmetic asset code on a 0055 database: plain shop works, art releases refused cleanly', async () => {
    const name = 'asset_on_0055';
    const adm = await createAt(`ka_test_${name}`, '0055');
    open.push(adm);
    forgetSchemaChecks();
    clearConfigCache();
    const g = await attach(name, { start: Date.now() });
    harnesses.push(g);
    await publishSynthetic(g, { releaseId: 'r-asset-on-0055', seq: 1, shop: true }, null, true);
    const player = randomUUID();
    const shop = await call(g, 'GET', '/v1/shop', { token: await token(g, player) });
    expect(shop.status, JSON.stringify(shop.body.error)).toBe(200);
    expect(shop.body.data.items.length).toBeGreaterThan(0);

    const v = cosmeticVersion('avatar', 'avatar-on-0055');
    const manifest = ManifestZ.parse({
      ...(syntheticManifest({ releaseId: 'r-asset-on-0055-art', seq: 2, seed: 'r-asset-on-0055' }) as Record<
        string,
        unknown
      >),
      cosmeticAssets: [v],
      shopItems: [shopItem('av-0055', 'avatar', 'avatar-on-0055', { assetVersionId: v.assetVersionId })],
    });
    const err = await publish(
      g.api,
      { manifest, manifestHash: await manifestHash(manifest) },
      { poolGate: 'warn', reuseContentBanks: true, activate: { expectedActive: 'r-asset-on-0055' }, actor: 'test' },
    ).then(
      () => null,
      (e: { code?: string; details?: { errors?: string[] } }) => e,
    );
    expect(err?.code).toBe('VALIDATION_FAILED');
    expect(err?.details?.errors).toEqual(['cosmetic art needs database migration 0056']);
  });

  // IAP-02 (ADR 0031): on a 0056 database (no 0057) the native purchase path refuses with a clear message, and
  // RevenueCat settlement, which never reads the new tables, still grants.
  it('the native purchase code on a 0056 database: intents refused cleanly, RevenueCat still grants', async () => {
    const name = 'iap_on_0056';
    const adm = await createAt(`ka_test_${name}`, '0056');
    open.push(adm);
    forgetSchemaChecks();
    clearConfigCache();
    const g = await attach(name, { start: Date.now() });
    harnesses.push(g);
    await publishSynthetic(g, { releaseId: 'r-iap-on-0056', seq: 1 }, null, true);
    const player = randomUUID();
    await call(g, 'GET', '/v1/me', { token: await token(g, player) });
    const err = await g.api
      .begin((tx) =>
        createPurchaseIntent(tx, {
          userId: player,
          platform: 'app_store',
          productId: 'gems_60',
          environment: 'SANDBOX',
          releaseId: 'r-iap-on-0056',
          now: Date.now(),
        }),
      )
      .then(
        () => null,
        (e: { code?: string; message?: string }) => e,
      );
    expect(err?.code).toBe('FEATURE_UNAVAILABLE');
    expect(err?.message).toBe('native purchases need database migration 0057');
    const rc = await g.app.request('/webhooks/revenuecat', {
      method: 'POST',
      headers: { Authorization: 'Bearer rc-test', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: {
          id: 'ev-iap-on-0056',
          type: 'NON_RENEWING_PURCHASE',
          app_user_id: player,
          product_id: 'gems_60',
          transaction_id: 'tx-iap-on-0056',
          environment: 'SANDBOX',
          store: 'APP_STORE',
          purchased_at_ms: Date.now(),
        },
      }),
    });
    expect(rc.status).toBe(200);
    const [credits] = await adm<{ delta: string }[]>`
      SELECT sum(delta)::text AS delta FROM economy.ledger
      WHERE user_id = ${player} AND source_type = 'IAP' AND source_id = 'app_store:SANDBOX:tx-iap-on-0056'`;
    expect(Number(credits?.delta)).toBe(60);
  });

  // SOC-01..09: the friends and referral code on a 0058 database (no 0059) with both flags on answers
  // FEATURE_UNAVAILABLE, blocking still works, and the scheduler's social step skips
  it('the friends and referral code on a 0058 database: refused cleanly, blocks and the scheduler still work', async () => {
    const name = 'social_on_0058';
    const adm = await createAt(`ka_test_${name}`, '0058');
    open.push(adm);
    forgetSchemaChecks();
    clearConfigCache();
    const g = await attach(name, { start: Date.now() });
    harnesses.push(g);
    await publishSynthetic(
      g,
      { releaseId: 'r-social-on-0058', seq: 1, config: { flags: { friends: true, referrals: true } } },
      null,
      true,
    );
    const a = randomUUID();
    const b = randomUUID();
    const tok = await token(g, a);
    expect((await call(g, 'GET', '/v1/me', { token: tok })).status).toBe(200);
    await call(g, 'GET', '/v1/me', { token: await token(g, b) });
    for (const path of ['/v1/social/me', '/v1/friends', '/v1/referral']) {
      const r = await call(g, 'GET', path, { token: tok });
      expect(r.body.error?.code, path).toBe('FEATURE_UNAVAILABLE');
      expect(r.body.error?.details).toMatchObject({ reason: 'MIGRATION_PENDING' });
    }
    expect((await call(g, 'POST', '/v1/blocks', { token: tok, body: { userId: b } })).status).toBe(200);
    const { config } = await loadActiveConfig(g.api, Date.now(), { fresh: true });
    expect(await pruneSocial(g.api, config, Date.now())).toEqual({ skipped: 'migration' });
    expect(await referralTick(g.api, config, Date.now())).toEqual({ skipped: 'migration' });
  });

  it('the SQL-editor bundle on a 0026 database gives the same schema and skips what was applied', async () => {
    const adm = await createAt('ka_test_upgrade_bundle', '0026');
    open.push(adm);
    const before = await adm<{ name: string; applied_at: Date }[]>`
      SELECT name, applied_at FROM public.schema_migrations ORDER BY name`;
    await withTestMigrationLock(() => adm.unsafe(buildBundle()));
    const after = await adm<{ name: string; applied_at: Date }[]>`
      SELECT name, applied_at FROM public.schema_migrations ORDER BY name`;
    expect(after.map((r) => r.name)).toEqual(listMigrations().map((m) => m.name));
    // earlier rows untouched
    expect(after.slice(0, before.length)).toEqual(before);
    expect(await fingerprint(adm)).toEqual(reference);
    expect(failed(await verifyDatabase(adm))).toEqual([]);
    // a second run of the bundle changes nothing
    await withTestMigrationLock(() => adm.unsafe(buildBundle()));
    expect(await fingerprint(adm)).toEqual(reference);
  });
});
