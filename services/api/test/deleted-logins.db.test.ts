/**
 * Sign-in data of deleted accounts (migration 0073, ADR 0050) against real PostgreSQL. The auth schema here has the shape
 * and the rights of Supabase's: another role owns it, and the migration role may delete from it without passing that on.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forgetDeletedLogins } from '../src/jobs/tasks';
import { LOGIN_RETENTION_DAYS } from '../src/services/profiles';
import { call, publishSynthetic, setup, token, type Harness } from './helpers';

const DAY = 86_400_000;

describe.skipIf(!process.env.TEST_DATABASE_URL)('sign-in data of deleted accounts', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup('deleted_logins');
    await publishSynthetic(h, { releaseId: 'deleted-logins-release', seq: 1 });
  });
  afterAll(async () => h?.close());

  const ago = (days: number) => new Date(Date.now() - days * DAY);
  async function player(deletedDaysAgo: number | null, status = 'COMPLETED') {
    const id = randomUUID();
    const deletedAt = deletedDaysAgo === null ? null : ago(deletedDaysAgo);
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, deleted_at)
                  VALUES (${id}, 'p', ${`a${id.slice(0, 8)}`}, ${deletedAt})`;
    if (deletedAt)
      await h.admin`INSERT INTO ops.account_deletion_jobs (user_id, status, requested_at) VALUES (${id}, ${status}, ${deletedAt})`;
    await login(id);
    return id;
  }
  async function login(id: string) {
    const session = randomUUID();
    await h.admin`INSERT INTO auth.users (id, email) VALUES (${id}, ${`${id}@example.test`})`;
    await h.admin`INSERT INTO auth.identities (user_id, provider) VALUES (${id}, 'email')`;
    await h.admin`INSERT INTO auth.sessions (id, user_id) VALUES (${session}, ${id})`;
    await h.admin`INSERT INTO auth.refresh_tokens (session_id, user_id) VALUES (${session}, ${id})`;
    await h.admin`INSERT INTO auth.flow_state (user_id, provider_access_token) VALUES (${id}, 'secret')`;
    await h.admin`INSERT INTO auth.audit_log_entries (payload)
                  VALUES (${h.admin.json({ actor_id: id, actor_username: `${id}@example.test` })})`;
  }
  /** rows about one user in every auth table */
  const rows = async (id: string) =>
    (
      await h.admin<{ n: number }[]>`SELECT
        (SELECT count(*) FROM auth.users WHERE id = ${id}) + (SELECT count(*) FROM auth.identities WHERE user_id = ${id}) +
        (SELECT count(*) FROM auth.sessions WHERE user_id = ${id}) +
        (SELECT count(*) FROM auth.refresh_tokens WHERE user_id = ${id}) +
        (SELECT count(*) FROM auth.flow_state WHERE user_id = ${id}) +
        (SELECT count(*)::int FROM auth.audit_log_entries WHERE payload->>'actor_id' = ${id}) AS n`
    ).map((r) => Number(r.n))[0];

  it('does nothing in a database without Supabase Auth', async () => {
    expect(await forgetDeletedLogins(h.api)).toEqual({ deleted: 0 });
  });

  it('deletes them 14 days after the deletion, and nobody else', async () => {
    await h.admin.unsafe(`
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
      CREATE TABLE auth.identities (user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, provider text);
      CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE);
      CREATE TABLE auth.refresh_tokens (session_id uuid REFERENCES auth.sessions(id) ON DELETE CASCADE, user_id varchar);
      CREATE TABLE auth.flow_state (user_id uuid, provider_access_token text);
      CREATE TABLE auth.audit_log_entries (payload json);
      ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY;`);
    const [live, fresh, old, waiting, held] = [
      await player(null),
      await player(LOGIN_RETENTION_DAYS - 0.01),
      await player(LOGIN_RETENTION_DAYS + 0.01),
      await player(LOGIN_RETENTION_DAYS + 5, 'PENDING'),
      await player(LOGIN_RETENTION_DAYS + 5),
    ];
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by)
                  VALUES ('USER', ${held}, 'dispute', 'test')`;
    expect(await forgetDeletedLogins(h.api)).toEqual({ deleted: 1 });
    expect(await rows(old)).toBe(0);
    for (const kept of [live, fresh, waiting, held]) expect(await rows(kept)).toBe(6);
    // the tombstone stays, so ledgers keep their pseudonymous id
    expect(await h.admin`SELECT 1 FROM game.profiles WHERE user_id = ${old}`).toHaveLength(1);
    expect(await forgetDeletedLogins(h.api)).toEqual({ deleted: 0 });

    // a restored backup brings the rows back; the next run removes them again
    await login(old);
    expect(await forgetDeletedLogins(h.api)).toEqual({ deleted: 1 });
    expect(await rows(old)).toBe(0);
  });

  it('gives the game API the function and nothing else', async () => {
    await expect(h.api`SELECT email FROM auth.users`).rejects.toThrow(/permission denied/);
    await expect(h.api`DELETE FROM auth.users`).rejects.toThrow(/permission denied/);
    for (const n of [0, 1001, null])
      await expect(h.api`SELECT cleanup.forget_deleted_logins(${n}::int)`).rejects.toThrow(/limit/);
    const sql = readFileSync(
      new URL('../../../supabase/migrations/0073_deleted_account_logins.sql', import.meta.url),
      'utf8',
    );
    expect(sql).toContain(`interval '${LOGIN_RETENTION_DAYS} days'`);
  });

  it('works for a migration role that may delete from auth.users but not grant it, as on Supabase', async () => {
    await h.admin.unsafe(`
      DROP ROLE IF EXISTS ka_test_migrator;
      CREATE ROLE ka_test_migrator NOLOGIN BYPASSRLS;
      GRANT USAGE ON SCHEMA auth, game, ops TO ka_test_migrator;
      GRANT SELECT, DELETE ON ALL TABLES IN SCHEMA auth TO ka_test_migrator;
      GRANT SELECT ON game.profiles, ops.account_deletion_jobs, ops.data_holds TO ka_test_migrator;
      GRANT CREATE ON SCHEMA cleanup TO ka_test_migrator;`);
    try {
      await h.admin`ALTER FUNCTION cleanup.forget_deleted_logins(integer) OWNER TO ka_test_migrator`;
      const gone = await player(LOGIN_RETENTION_DAYS + 1);
      expect(await forgetDeletedLogins(h.api)).toEqual({ deleted: 1 });
      expect(await rows(gone)).toBe(0);
    } finally {
      await h.admin`ALTER FUNCTION cleanup.forget_deleted_logins(integer) OWNER TO CURRENT_USER`;
      await h.admin.unsafe('DROP OWNED BY ka_test_migrator; DROP ROLE ka_test_migrator;');
    }
  });

  it('keeps every sign-in when the database has not run 0073 yet', async () => {
    const gone = await player(LOGIN_RETENTION_DAYS + 1);
    await h.admin`ALTER FUNCTION cleanup.forget_deleted_logins(integer) RENAME TO forget_deleted_logins_off`;
    expect(await forgetDeletedLogins(h.api)).toEqual({ deleted: null });
    await h.admin`ALTER FUNCTION cleanup.forget_deleted_logins_off(integer) RENAME TO forget_deleted_logins`;
    expect(await rows(gone)).toBe(6);
  });

  it('tells the app from when the same sign-in method works again', async () => {
    const id = await player(3);
    const [p] = await h.admin<{ deleted_at: Date }[]>`SELECT deleted_at FROM game.profiles WHERE user_id = ${id}`;
    const res = await call(h, 'GET', '/v1/me', { token: await token(h, id) });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatchObject({
      code: 'UNAUTHORIZED',
      details: {
        reason: 'ACCOUNT_DELETED',
        until: new Date(p!.deleted_at.getTime() + LOGIN_RETENTION_DAYS * DAY).toISOString(),
      },
    });
  });
});
