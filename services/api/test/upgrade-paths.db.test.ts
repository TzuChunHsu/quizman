/**
 * Migration upgrade paths (spec §16): a database stopped at an older migration, holding player data, is brought to the
 * latest schema by the runner (and by the SQL-editor bundle) and must end up identical to a fresh database, keep the
 * player's money and profile, pass every security check and serve the current API end to end.
 *
 * Start points: 0026 (last migration confirmed in production), 0030, 0031 (minimization v2), 0033 (liveops, PR #11/#12)
 * 0034, 0040 and 0055 (hosted ledger on 2026-12-17). The empty path is every other DB test file.
 */
import { runPush } from '../src/services/push';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildBundle, listMigrations, migrate, MIGRATIONS_DIR, verifyDatabase } from '@ka/db/tooling';
import { connect, type Sql } from '@ka/db';
import { afterAll, describe, expect, it } from 'vitest';
import { resetSchemaCapsCache } from '../src/services/schema-caps';
import { ACCOUNT_RESTORE_MS } from '../src/services/profiles';

import { processDeletions, rolloverSeason } from '../src/jobs/tasks';
import { clearConfigCache } from '../src/services/config-provider';

import { attach, call, idemKey, publishSynthetic, token, withTestMigrationLock, type Harness } from './helpers';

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
    expect(REQUIRED <= LATEST.slice(0, 4)).toBe(true);
    const fresh = await createAt('ka_test_upgrade_fresh', null);
    open.push(fresh);
    reference = await fingerprint(fresh);
    expect(reference.length).toBeGreaterThan(500);
    expect(failed(await verifyDatabase(fresh))).toEqual([]);
  });

  it('stops on existing ticket history or legacy receipts instead of deleting evidence', async () => {
    const db = await createAt('ka_test_upgrade_club', '0070');
    open.push(db);
    await db`INSERT INTO economy.ad_sessions(session_id,user_id,placement,method,provider,day_key,expires_at)
      VALUES(gen_random_uuid(),gen_random_uuid(),'shopFreeCoins','TICKET','ticket','fixture',now())`;
    await expect(migrate(db)).rejects.toMatchObject({ code: '23514' });
    expect(await db`SELECT session_id FROM economy.ad_sessions`).toHaveLength(1);
    expect(await db`SELECT name FROM public.schema_migrations WHERE name LIKE '0071%'`).toHaveLength(0);
    const inbox = await createAt('ka_test_upgrade_inbox', '0071');
    open.push(inbox);
    await inbox`INSERT INTO economy.store_event_inbox(provider,event_id,environment,event_type,payload_redacted)
      VALUES ('fixture','test','SANDBOX','test','{}')`;
    await expect(migrate(inbox)).rejects.toThrow('Legacy receipt inbox is not empty');
    expect(await inbox`SELECT event_id FROM economy.store_event_inbox`).toHaveLength(1);
    expect(await inbox`SELECT name FROM public.schema_migrations WHERE name LIKE '0072%'`).toHaveLength(0);
  });

  it('0075 keeps a table that still holds something to look at, and drops all three once nothing does', async () => {
    const db = await createAt('ka_test_upgrade_retire', '0074');
    open.push(db);
    const left = async () =>
      (
        await db<{ t: string }[]>`
          SELECT t FROM unnest(ARRAY['game.rating_history', 'ops.support_requests', 'ops.archive_batches']) AS t
          WHERE to_regclass(t) IS NOT NULL`
      ).length;
    const user = randomUUID();
    await db`INSERT INTO ops.support_requests (user_id, category, message) VALUES (${user}, 'PAYMENT', 'x')`;
    await expect(migrate(db)).rejects.toThrow(/still open/);
    await db`UPDATE ops.support_requests SET status = 'CLOSED'`;

    await db`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'old', 'old')`;
    const [match, season] = [randomUUID(), randomUUID()];
    await db`INSERT INTO game.matches (match_id, kind, answer_mode, ruleset_hash, status, question_count, ended_at,
                                       summary_hash, settled_at)
             VALUES (${match}, 'RANKED', 'MULTIPLE_CHOICE', 'r', 'COMPLETED', 10, now(), 's', now())`;
    await db`INSERT INTO game.seasons (season_id, name, starts_at, ends_at, status, ruleset_hash)
             VALUES (${season}, 'old', now() - interval '2 days', now() - interval '1 day', 'FINALIZED', 'r')`;
    await db`INSERT INTO game.rating_history (match_id, user_id, season_id, answer_mode, before, after, delta, outcome)
             VALUES (${match}, ${user}, ${season}, 'MULTIPLE_CHOICE', 1000, 1016, 16, 'WIN')`;
    await expect(migrate(db)).rejects.toThrow(/no equal change on match_players/);
    expect(await left()).toBe(3);
    await db`DELETE FROM game.rating_history`;

    expect((await withTestMigrationLock(() => migrate(db))).at(-1)).toBe(LATEST);
    expect(await left()).toBe(0);
    expect(failed(await verifyDatabase(db))).toEqual([]);
  });

  for (const start of ['0026', '0030', '0031', '0033', '0034', '0040', '0055', '0070']) {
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

  it('the current API runs on the declared migration, before the newer ones are applied', async () => {
    const adm = await createAt('ka_test_upgrade_floor', REQUIRED);
    open.push(adm);
    await withTestMigrationLock(async () => {
      await adm.unsafe(`ALTER ROLE ka_api WITH NOLOGIN PASSWORD NULL`);
      await adm.unsafe(`ALTER ROLE quizman_api WITH PASSWORD 'quizman_api_test'`);
    });
    resetSchemaCapsCache();
    clearConfigCache();
    const g = await attach('upgrade_floor', { start: Date.now() });
    harnesses.push(g);
    const { levelPlayReady } = await import('../src/services/levelplay');
    expect(await levelPlayReady(g.api)).toBe(false);
    await publishSynthetic(g, { releaseId: 'r-up-floor', seq: 1, config: { flags: { customRedeem: true } } });
    await rolloverSeason(g.api, g.clock.now());
    const [user, rival] = [randomUUID(), randomUUID()];
    const tok = await token(g, user);
    expect((await call(g, 'GET', '/v1/me', { token: tok })).status).toBe(200);
    for (const path of ['/v1/me/season-rewards', '/v1/me/level-rewards', `/v1/shop/catalog`]) {
      const r = await call(g, 'GET', path, { token: tok });
      expect(r.status, `${path} ${JSON.stringify(r.body.error)}`).toBe(200);
    }
    // push notifications (0074): off, refused politely, and the scheduled step does nothing
    expect((await call(g, 'GET', '/v1/liveops', { token: tok })).body.data.push).toBe(false);
    const device = { token: 'ExponentPushToken[floor-phone]', platform: 'ios' };
    const refused = await call(g, 'PUT', '/v1/me/push/device', { token: tok, body: device });
    expect(refused.body.error?.code).toBe('FEATURE_UNAVAILABLE');
    expect(await runPush(g.api, { send: async () => [], receipts: async () => new Map() }, g.clock.now())).toEqual({
      skipped: 'migration 0074',
    });
    // website redemption (0076): closed, and the mailbox reads and claims as before
    g.deps.redemptionKeys = { active: 1, keys: { 1: 'a1'.repeat(32) } };
    g.deps.humanCheck = { verify: async () => true };
    expect((await call(g, 'GET', '/v1/me/mail', { token: tok })).body.data.items).toEqual([]);
    expect((await call(g, 'GET', '/v1/me/mail/unread-count', { token: tok })).status).toBe(200);
    expect((await call(g, 'GET', '/v1/me/mail/history', { token: tok })).status).toBe(200);
    const closed = await call(g, 'POST', '/v1/web/redeem', {
      token: tok,
      idem: idemKey('web'),
      body: { code: 'FLOORCODE1' },
      headers: { 'X-Turnstile-Token': 'x' },
    });
    expect(closed.body.error?.code).toBe('FEATURE_UNAVAILABLE');
    // a season still ends, and an account is still deleted, without the season rewards table
    await adm`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${rival}, 'rival', 'rival')`;
    const [season] = await adm<{ season_id: string; ends_at: Date }[]>`
      SELECT season_id, ends_at FROM game.seasons WHERE status = 'ACTIVE'`;
    await adm`INSERT INTO game.ratings (season_id, answer_mode, user_id, rating, games)
      VALUES (${season!.season_id}, 'MULTIPLE_CHOICE', ${rival}, 1500, 30)`;
    expect((await rolloverSeason(g.api, season!.ends_at.getTime() + 60_000)).action).toBe('rolled');
    await adm`UPDATE game.profiles SET deleted_at = ${new Date(g.clock.now() - ACCOUNT_RESTORE_MS)} WHERE user_id = ${rival}`;
    await adm`INSERT INTO ops.account_deletion_jobs (user_id, status, requested_at) VALUES (${rival}, 'PENDING', now())`;
    expect(await processDeletions(g.api, g.clock.now())).toEqual({ completed: 1 });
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
