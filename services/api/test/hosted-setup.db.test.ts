/**
 * Hosted database setup (Supabase quizman-staging): the paste-ready migration bundle, the security validation
 * queries and the login role the API uses through Hyperdrive. Runs against throwaway local databases.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { connect, type Sql } from '@ka/db';
import { buildBundle, listMigrations, migrate, verifyDatabase } from '@ka/db/tooling';
import { ADMIN_URL, withTestMigrationLock } from './helpers';

function withDb(url: string, db: string, user?: { name: string; password: string }) {
  const u = new URL(url);
  u.pathname = `/${db}`;
  if (user) {
    u.username = user.name;
    u.password = user.password;
  }
  return u.toString();
}

/** Same serialisation as helpers.setup(): roles are cluster-wide, so creation races between parallel test files. */
async function freshDb(name: string, prepare: (sql: Sql) => Promise<unknown>): Promise<Sql> {
  const root = connect({ url: ADMIN_URL, max: 1 });
  await root.unsafe(`SELECT pg_advisory_lock(7071107)`);
  try {
    await root.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await root.unsafe(`CREATE DATABASE ${name}`);
    // max: 1 because the bundle runs its own BEGIN … COMMIT, as the SQL editor does.
    const sql = connect({ url: withDb(ADMIN_URL, name), max: 1 });
    await prepare(sql);
    return sql;
  } finally {
    await root.unsafe(`SELECT pg_advisory_unlock(7071107)`);
    await root.end();
  }
}

const failed = (rows: { check_id: string; passed: boolean; detail: string }[]) =>
  rows.filter((r) => !r.passed).map((r) => `${r.check_id}: ${r.detail}`);

describe('paste-ready migration bundle (Supabase SQL editor)', () => {
  let db: Sql;
  beforeAll(async () => {
    db = await freshDb('ka_test_bundle', (sql) => sql.unsafe(buildBundle()));
  });
  afterAll(async () => db?.end());

  it('applies every migration with the runner checksums, so the CLI runner sees nothing left to do', async () => {
    const rows = await db<
      { name: string; checksum: string }[]
    >`SELECT name, checksum FROM public.schema_migrations ORDER BY name`;
    expect(rows).toEqual(listMigrations().map((m) => ({ name: m.name, checksum: m.checksum })));
    expect(await migrate(db)).toEqual([]);
  });

  it('is a no-op when run again', async () => {
    const before = await db<{ n: number }[]>`SELECT count(*)::int AS n FROM public.schema_migrations`;
    await db.unsafe(buildBundle());
    const after = await db<{ n: number }[]>`SELECT count(*)::int AS n FROM public.schema_migrations`;
    expect(after).toEqual(before);
  });

  it('passes every security check', async () => {
    const rows = await verifyDatabase(db);
    expect(rows.length).toBeGreaterThanOrEqual(20);
    expect(failed(rows)).toEqual([]);
  });

  it('stops everything when an applied migration was modified', async () => {
    const tampered = buildBundle().replace(
      /-- 0002_content\.sql\n([\s\S]*?)ELSIF prev <> '([0-9a-f]+)'/,
      (m, body, sum) => m.replace(`ELSIF prev <> '${sum}'`, `ELSIF prev <> '${'0'.repeat(64)}'`),
    );
    expect(tampered).not.toEqual(buildBundle());
    await expect(db.unsafe(tampered)).rejects.toThrow(/0002_content\.sql was modified after being applied/);
  });
});

describe('security validation', () => {
  let db: Sql;
  beforeAll(async () => {
    db = await freshDb('ka_test_secval', (sql) => migrate(sql));
  });
  afterAll(async () => db?.end());

  it('passes on a database migrated by the runner', async () => {
    expect(failed(await verifyDatabase(db))).toEqual([]);
  });

  it('catches a client grant, a policy opened to everyone and a missing forced RLS', async () => {
    await db`GRANT SELECT ON game.profiles TO authenticated`;
    await db`CREATE POLICY open_read ON economy.wallets FOR SELECT TO PUBLIC USING (true)`;
    await db`ALTER TABLE game.rooms NO FORCE ROW LEVEL SECURITY`;
    await db`GRANT USAGE ON SCHEMA ops TO anon`;
    try {
      const bad = failed(await verifyDatabase(db)).join('\n');
      expect(bad).toMatch(/tables\.no_client_grants: .*game\.profiles → authenticated/);
      expect(bad).toMatch(/policies\.server_roles_only: .*economy\.wallets\/open_read/);
      expect(bad).toMatch(/tables\.rls_forced: .*game\.rooms/);
      expect(bad).toMatch(/schemas\.no_client_usage: .*anon on ops/);
    } finally {
      await db`REVOKE SELECT ON game.profiles FROM authenticated`;
      await db`DROP POLICY open_read ON economy.wallets`;
      await db`ALTER TABLE game.rooms FORCE ROW LEVEL SECURITY`;
      await db`REVOKE USAGE ON SCHEMA ops FROM anon`;
    }
    expect(failed(await verifyDatabase(db))).toEqual([]);
  });

  it('catches a critical table made UNLOGGED and a runtime grant to delete archive records', async () => {
    await db`ALTER TABLE ops.idempotency_keys SET UNLOGGED`;
    await db`GRANT DELETE ON ops.archive_batches TO ka_api`;
    try {
      const bad = failed(await verifyDatabase(db)).join('\n');
      expect(bad).toMatch(/tables\.unlogged_only_flood_limits: not crash-safe: ops\.idempotency_keys/);
      expect(bad).toMatch(/tables\.critical_logged: .*ops\.idempotency_keys/);
      expect(bad).toMatch(/archive_batches\.no_delete: ka_api DELETE=true/);
    } finally {
      await db`ALTER TABLE ops.idempotency_keys SET LOGGED`;
      await db`REVOKE DELETE ON ops.archive_batches FROM ka_api`;
    }
    expect(failed(await verifyDatabase(db))).toEqual([]);
    const [eph] = await db<{ p: string }[]>`
      SELECT relpersistence AS p FROM pg_class WHERE oid = 'ops.rate_limits_ephemeral'::regclass`;
    expect(eph!.p).toBe('u');
  });

  it('allows only the hosted migrator admin-only grant, not runtime membership or SET ROLE', async () => {
    const query = readFileSync(new URL('../../../supabase/checks/security_validation.sql', import.meta.url), 'utf8');
    await withTestMigrationLock(() =>
      db.begin(async (tx) => {
        const check = async () => {
          const rows = await tx.unsafe<{ check_id: string; passed: boolean; detail: string }[]>(query);
          return failed(rows);
        };
        await tx`GRANT ka_cleanup TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE`;
        expect(await check()).toEqual([]);
        await tx`GRANT ka_cleanup TO postgres WITH SET TRUE`;
        expect((await check()).join(' ')).toContain('cleanup.role_locked');
        await tx`REVOKE ka_cleanup FROM postgres`;
        await tx`GRANT ka_cleanup TO ka_api WITH ADMIN TRUE, INHERIT FALSE, SET FALSE`;
        expect((await check()).join(' ')).toContain('cleanup.role_locked');
        await tx`REVOKE ka_cleanup FROM ka_api`;
      }),
    );
    expect(failed(await verifyDatabase(db))).toEqual([]);
  });

  it('fails the search_path check when a game-schema function resolves names through the caller', async () => {
    const query = readFileSync(new URL('../../../supabase/checks/security_validation.sql', import.meta.url), 'utf8');
    await withTestMigrationLock(() =>
      db.begin(async (tx) => {
        const check = async () =>
          failed(await tx.unsafe<{ check_id: string; passed: boolean; detail: string }[]>(query));
        expect(await check()).toEqual([]);
        await tx`ALTER FUNCTION ops.touch_updated_at() RESET search_path`;
        expect((await check()).join(' ')).toContain('functions.fixed_search_path');
        await tx`ALTER FUNCTION ops.touch_updated_at() SET search_path = ''`;
        expect(await check()).toEqual([]);
      }),
    );
  });

  it('reports a migration the database has not applied yet', async () => {
    await db`DELETE FROM public.schema_migrations WHERE name = '0022_hosted_login_roles.sql'`;
    try {
      const bad = failed(await verifyDatabase(db)).join('\n');
      expect(bad).toMatch(/migrations\.match_repo: missing: 0022_hosted_login_roles\.sql/);
    } finally {
      const m = listMigrations().find((x) => x.name === '0022_hosted_login_roles.sql')!;
      await db`INSERT INTO public.schema_migrations (name, checksum) VALUES (${m.name}, ${m.checksum})`;
    }
  });
});

describe('quizman_api login role (what Hyperdrive connects as)', () => {
  let db: Sql;
  let api: Sql;
  beforeAll(async () => {
    db = await freshDb('ka_test_loginrole', async (sql) => {
      await migrate(sql);
      // the Owner does this in the SQL editor with a generated value; a fixed one is fine for a local test cluster.
      // Roles are cluster-wide and other test files connect as quizman_api in parallel, so use the harness password.
      await sql.unsafe(`ALTER ROLE quizman_api WITH PASSWORD 'quizman_api_test'`);
    });
    api = connect({
      url: withDb(ADMIN_URL, 'ka_test_loginrole', { name: 'quizman_api', password: 'quizman_api_test' }),
      max: 2,
    });
  });
  afterAll(async () => {
    await api?.end();
    await db?.end();
  });

  it('has the runtime privileges through ka_api and its session limits', async () => {
    await api`SELECT count(*) FROM game.profiles`;
    await api`SELECT count(*) FROM economy.wallets`;
    const [t] = await api<{ statement_timeout: string }[]>`SHOW statement_timeout`;
    expect(t!.statement_timeout).toBe('15s');
    const [i] = await api<{ idle_in_transaction_session_timeout: string }[]>`SHOW idle_in_transaction_session_timeout`;
    expect(i!.idle_in_transaction_session_timeout).toBe('20s');
  });

  it('cannot change ledgers, create objects, read the migration ledger or touch staff', async () => {
    await expect(api`UPDATE economy.ledger SET delta = delta + 1`).rejects.toThrow(/permission denied/);
    await expect(api`DELETE FROM ops.audit_log`).rejects.toThrow(/permission denied/);
    await expect(api`CREATE TABLE game.x (id int)`).rejects.toThrow(/permission denied/);
    await expect(api`CREATE TABLE public.x (id int)`).rejects.toThrow(/permission denied/);
    await expect(api`SELECT * FROM public.schema_migrations`).rejects.toThrow(/permission denied/);
    await expect(api`INSERT INTO ops.staff (user_id, role) VALUES (gen_random_uuid(), 'OWNER')`).rejects.toThrow(
      /permission denied/,
    );
    await expect(api`SET ROLE postgres`).rejects.toThrow(/permission denied/);
  });
});
