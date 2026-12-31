/**
 * Disaster-recovery rehearsal for account deletion, on the real QuizMan schema.
 *
 * A player deletes their account after the nightly backup started. The Owner restores that backup into an isolated
 * database. Without a replay the restored copy would bring the player's private data back. The rehearsal uses the
 * production pieces end to end: the backup container script, the Owner restore tool, the deletion journal producer,
 * the signed journal verifier and replay, and the scheduled deletion job.
 *
 * Everything runs on disposable loopback databases. It does not delete Supabase Auth users, revoke sessions,
 * promote a restore or prove that a scheduled journal export covered every intent (an Owner decision on key
 * custody and journal storage).
 */
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, type Sql } from '@ka/db';
import { migrate } from '@ka/db/tooling';
import { processDeletions } from '../src/jobs/tasks';
import { ACCOUNT_RESTORE_MS, requestDeletion } from '../src/services/profiles';
import { credit, ensureWallets } from '../src/services/wallet';
import { ADMIN_URL, setup, uid, withTestMigrationLock, type Harness } from './helpers';
// @ts-expect-error plain ESM module without types (runs inside the backup container)
import * as backup from '../../backup/container/backup.mjs';
// @ts-expect-error plain ESM module without types (the Owner's restore tool)
import { restore } from '../../../tools/backup/restore.mjs';
// @ts-expect-error plain ESM module without types (journal producer)
import { collectDeletionJournal, signDeletionJournal } from '../../../tools/backup/deletion-journal.mjs';
// @ts-expect-error plain ESM module without types (journal verifier and isolated replay)
import { replayRestoreDeletionFixture } from '../../../tools/backup/restore-deletion-fixture.mjs';

const PG_BIN = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin';
const TARGET_DB = 'quizman_restore_fixture_dr';
const withDb = (db: string) => {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${db}`;
  return u.toString();
};
const owner = (() => {
  if (process.getuid?.() !== 0) return undefined;
  const id = (f: string) => Number(execFileSync('id', [f, 'postgres']).toString().trim());
  return { uid: id('-u'), gid: id('-g') };
})();

const SUPABASE_AUTH = `
  CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE TABLE IF NOT EXISTS auth.schema_migrations (version text PRIMARY KEY);
  INSERT INTO auth.schema_migrations VALUES ('20240101') ON CONFLICT DO NOTHING;
  CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS auth.identities (id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id), provider text NOT NULL, identity_data jsonb);`;

const rsa = generateKeyPairSync('rsa', {
  modulusLength: 3072,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const journalKeys = generateKeyPairSync('ed25519');
const work = mkdtempSync(join(tmpdir(), 'qm-dr-rehearsal-'));

let h: Harness;
let root: Sql;
let target: Sql;
const before = uid(); // deleted and cleaned up before the backup
const after = uid(); // deletes the account after the backup started
const keeper = uid(); // never deletes
let snapshotStartedAt = '';
let backupSha256 = '';
let file = '';
let manifest: { startedAt: string; encrypted: { sha256: string } };
let journal: { payload: Buffer; signature: Buffer; through: string };

async function seedPlayer(sql: Sql, userId: string, name: string) {
  await sql`INSERT INTO auth.users (id, email) VALUES (${userId}, ${`${name}@example.test`})`;
  await sql`INSERT INTO game.profiles (user_id, nickname, public_alias, showcase, settings)
    VALUES (${userId}, ${name}, ${name + '-alias'}, ARRAY['right_100'], '{"compact":true}'::jsonb)`;
  await sql`INSERT INTO game.player_long_term_exposures (user_id, segment_id, payload, bit_count)
    VALUES (${userId}, 0, '\\x01'::bytea, 1)`;
}

// Reward and financial records that a restore must bring back exactly (superuser reads, so RLS does not hide rows).
const REWARD_TABLES = [
  'economy.redeem_campaigns',
  'economy.redeem_codes',
  'economy.redeem_player_counts',
  'economy.redemptions',
  'game.mail_campaigns',
  'game.mail_campaign_spend',
  'game.mail_state',
  'economy.ledger',
  'economy.wallets',
] as const;
async function tableDigest(sql: Sql, table: (typeof REWARD_TABLES)[number]) {
  const [row] = await sql.unsafe<{ n: number; md5: string }[]>(
    `SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS md5 FROM ${table} t`,
  );
  return row!;
}

/**
 * The rows that one code redemption and one mail claim write (redemption.ts redeem, mail.ts claim), seeded directly:
 * the routes themselves are covered by redemption.db.test.ts and mail-v2.db.test.ts; this file tests that a restore
 * brings those rows back and that the deletion replay leaves them alone.
 */
async function seedRewards(sql: Sql, players: string[]) {
  const redeem = randomUUID();
  const mail = randomUUID();
  const digest = 'ab'.repeat(32);
  await sql`INSERT INTO economy.redeem_campaigns (campaign_id, code_type, purpose, title, coins, total_limit, budget_coins,
              status, code_count, redeemed_count, coins_issued, created_by, activate_request, activated_at)
            VALUES (${redeem}, 'PUBLIC', 'COMMUNITY', '還原演練', 50, 100, 1000, 'ACTIVE', 1, ${players.length},
              ${50 * players.length}, 'ops-dr', 'req-dr-redeem', now())`;
  await sql`INSERT INTO economy.redeem_codes (key_version, digest, campaign_id, batch_id, single_use)
            VALUES (1, ${digest}, ${redeem}, ${randomUUID()}, false)`;
  await sql`INSERT INTO game.mail_campaigns (campaign_id, kind, title, body, coins, audience, status, created_by,
              publish_request, published_at, budget_coins)
            VALUES (${mail}, 'EVENT_REWARD', '還原演練', '還原演練信件', 30, 'ALL_REGISTERED', 'PUBLISHED', 'ops-dr',
              'req-dr-mail', now(), 300)`;
  await sql`INSERT INTO game.mail_campaign_spend (campaign_id, coins_paid, claims)
            VALUES (${mail}, ${30 * players.length}, ${players.length})`;
  await sql.begin(async (tx) => {
    for (const userId of players) {
      const redemptionId = randomUUID();
      await tx`INSERT INTO economy.redeem_player_counts (campaign_id, user_id, uses) VALUES (${redeem}, ${userId}, 1)`;
      await tx`INSERT INTO economy.redemptions (redemption_id, campaign_id, user_id, key_version, code_digest, single_use,
                 coins, credits)
               VALUES (${redemptionId}, ${redeem}, ${userId}, 1, ${digest}, false, 50, 0)`;
      await ensureWallets(tx, userId);
      await credit(tx, userId, 'coins', 50, {
        sourceType: 'REDEEM',
        sourceId: redemptionId,
        transactionGroup: redemptionId,
      });
      await credit(tx, userId, 'coins', 30, {
        sourceType: 'MAIL_REWARD',
        sourceId: `${mail}:${userId}`,
        transactionGroup: randomUUID(),
      });
      await tx`INSERT INTO game.mail_state (campaign_id, user_id, read_at, claimed_at, claim_result)
               VALUES (${mail}, ${userId}, now(), now(),
                 ${tx.json({ mailId: mail, coins: 30, credits: { toFree: 0, toReserve: 0, pending: 0 } })})`;
    }
  });
}

beforeAll(async () => {
  h = await setup('dr_deletion_replay');
  root = connect({ url: ADMIN_URL, max: 1 });
  await root.unsafe(`DROP DATABASE IF EXISTS ${TARGET_DB} WITH (FORCE)`);
  await h.admin.unsafe(SUPABASE_AUTH);
  for (const [u, n] of [
    [before, 'gone'],
    [after, 'late'],
    [keeper, 'stays'],
  ] as const)
    await seedPlayer(h.admin, u, n);
  await seedRewards(h.admin, [after, keeper]);
  await h.api.begin((tx) => requestDeletion(tx, before, h.clock.now()));
  await processDeletions(h.admin, h.clock.now() + ACCOUNT_RESTORE_MS);
}, 120_000);

afterAll(async () => {
  await target?.end();
  await root?.unsafe(`DROP DATABASE IF EXISTS ${TARGET_DB} WITH (FORCE)`);
  await root?.end();
  await h?.close();
  rmSync(work, { recursive: true, force: true });
});

describe('restore plus signed deletion replay does not revive a deleted account', () => {
  it('backs up the source with the production backup job', async () => {
    const res = await backup.backupOne({
      target: 'game',
      url: withDb('ka_test_dr_deletion_replay'),
      bin: PG_BIN,
      publicKeyPem: rsa.publicKey,
      workdir: work,
      owner,
      tcp: process.env.TEST_BACKUP_TCP === '1' || process.platform === 'win32',
      port: 54396,
    });
    expect(res.ok).toBe(true);
    file = res.file;
    manifest = res.manifest;
    snapshotStartedAt = manifest.startedAt;
    backupSha256 = manifest.encrypted.sha256;
  }, 180_000);

  it('a deletion after the snapshot is captured by a signed journal from the source', async () => {
    // Intent times are database commit-side times (requested_at), comparable with the backup's start time.
    await h.api.begin((tx) => requestDeletion(tx, after, Date.now()));
    const through = new Date(Date.now() + 1).toISOString();
    const { payload, highWaterMark } = await collectDeletionJournal(h.admin, {
      source: 'quizman-game-rehearsal',
      backupSha256,
      from: snapshotStartedAt,
      through,
    });
    expect(highWaterMark).toBe(1);
    const doc = JSON.parse(payload.toString('utf8'));
    expect(doc.entries).toEqual([{ seq: 1, userId: after, deletedAt: expect.any(String) }]);
    // Only pseudonymous ids and times go into the journal.
    expect(payload.includes(Buffer.from('late'))).toBe(false);
    expect(payload.includes(Buffer.from('example.test'))).toBe(false);
    journal = { payload, through, signature: signDeletionJournal(payload, journalKeys.privateKey) };
  });

  it('the restored copy alone brings the late player back, which is why the replay is required', async () => {
    // The documented Owner path: a new project's auth schema, the QuizMan structure from migrations, then data.
    await root.unsafe(`CREATE DATABASE ${TARGET_DB}`);
    target = connect({ url: withDb(TARGET_DB), max: 1 });
    await target.unsafe(SUPABASE_AUTH);
    await withTestMigrationLock(() => migrate(target));
    const res = await restore({
      key: rsa.privateKey,
      input: file,
      manifest,
      url: withDb(TARGET_DB),
      mode: 'supabase-data',
      bin: PG_BIN,
    });
    expect(res.differences).toEqual([]);
    const [late] = await target<{ nickname: string; deleted_at: Date | null }[]>`
      SELECT nickname, deleted_at FROM game.profiles WHERE user_id = ${after}`;
    expect(late).toEqual({ nickname: 'late', deleted_at: null });
    const [gone] = await target<{ nickname: string }[]>`SELECT nickname FROM game.profiles WHERE user_id = ${before}`;
    expect(gone!.nickname).toBe('已刪除玩家');
    // Redemptions, mail claims, budgets, ledger and wallets come back row for row.
    for (const table of REWARD_TABLES) {
      const restored = await tableDigest(target, table);
      expect(restored, table).toEqual(await tableDigest(h.admin, table));
      expect(restored.n, table).toBeGreaterThan(0);
    }
  }, 120_000);

  it('the verified replay and the scheduled job scrub the late player in the restored copy only', async () => {
    const { payload, signature, through } = journal;
    const input = {
      payload,
      signature,
      publicKey: journalKeys.publicKey,
      expected: {
        source: 'quizman-game-rehearsal',
        backupSha256,
        snapshotStartedAt,
        requiredThrough: through,
        highWaterMark: 1,
        syntheticFixture: true,
        fixtureDatabase: TARGET_DB,
      },
    };
    const wallets = await target`SELECT * FROM economy.wallets ORDER BY 1, 2`;
    expect(await replayRestoreDeletionFixture(target, input)).toEqual({ applied: 1, alreadyApplied: 0 });
    const [late] = await target<{ nickname: string; deleted_at: Date | null }[]>`
      SELECT nickname, deleted_at FROM game.profiles WHERE user_id = ${after}`;
    expect(late!.nickname).toBe('late'); // scrubbed below, when the time to restore the account is over
    expect(late!.deleted_at).not.toBeNull();
    expect(
      await target`SELECT op FROM ops.projection_outbox WHERE entity_id = ${after} AND op = 'TOMBSTONE'`,
    ).toHaveLength(1);

    expect((await processDeletions(target, late!.deleted_at!.getTime() + ACCOUNT_RESTORE_MS - 1)).completed).toBe(0);
    expect((await processDeletions(target, late!.deleted_at!.getTime() + ACCOUNT_RESTORE_MS)).completed).toBe(1);
    expect(await target`SELECT nickname FROM game.profiles WHERE user_id = ${after}`).toEqual([
      { nickname: '已刪除玩家' },
    ]);
    expect(await target`SELECT 1 FROM game.player_long_term_exposures WHERE user_id = ${after}`).toEqual([]);
    expect(await target`SELECT status FROM ops.account_deletion_jobs WHERE user_id = ${after}`).toEqual([
      { status: 'COMPLETED' },
    ]);
    // The keeper and the financial records are untouched.
    expect(await target`SELECT nickname FROM game.profiles WHERE user_id = ${keeper}`).toEqual([{ nickname: 'stays' }]);
    expect(await target`SELECT 1 FROM game.player_long_term_exposures WHERE user_id = ${keeper}`).toHaveLength(1);
    expect(await target`SELECT * FROM economy.wallets ORDER BY 1, 2`).toEqual(wallets);
    for (const table of ['economy.redemptions', 'economy.ledger', 'game.mail_campaign_spend'] as const)
      expect(await tableDigest(target, table), table).toEqual(await tableDigest(h.admin, table));

    // Replaying the same journal writes nothing more.
    const outbox = await target`SELECT count(*)::int AS n FROM ops.projection_outbox`;
    expect(await replayRestoreDeletionFixture(target, input)).toEqual({ applied: 0, alreadyApplied: 1 });
    expect(await target`SELECT count(*)::int AS n FROM ops.projection_outbox`).toEqual(outbox);
  });

  it('refuses a journal that was tampered with, signed by another key, or aimed at another backup', async () => {
    const { payload, signature, through } = journal;
    const expected = {
      source: 'quizman-game-rehearsal',
      backupSha256,
      snapshotStartedAt,
      requiredThrough: through,
      highWaterMark: 1,
      syntheticFixture: true,
      fixtureDatabase: TARGET_DB,
    };
    const other = generateKeyPairSync('ed25519');
    const tampered = Buffer.from(payload.toString('utf8').replace('"highWaterMark":1', '"highWaterMark":1 '));
    await expect(
      replayRestoreDeletionFixture(target, {
        payload: tampered,
        signature,
        publicKey: journalKeys.publicKey,
        expected,
      }),
    ).rejects.toThrow(/unverified/);
    await expect(
      replayRestoreDeletionFixture(target, { payload, signature, publicKey: other.publicKey, expected }),
    ).rejects.toThrow(/unverified/);
    await expect(
      replayRestoreDeletionFixture(target, {
        payload,
        signature,
        publicKey: journalKeys.publicKey,
        expected: { ...expected, backupSha256: 'b'.repeat(64) },
      }),
    ).rejects.toThrow(/restore scope/);
  });

  it('the source database was never written by the rehearsal tools', async () => {
    // Only the API deletion request and the source's own job ran there; the journal producer is read-only.
    expect(await h.admin`SELECT nickname FROM game.profiles WHERE user_id = ${keeper}`).toEqual([
      { nickname: 'stays' },
    ]);
    expect(await h.admin`SELECT status FROM ops.account_deletion_jobs WHERE user_id = ${after}`).toEqual([
      { status: 'PENDING' },
    ]);
  });
});
