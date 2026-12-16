/**
 * The daily backup job end to end against real PostgreSQL (docs/DISASTER_RECOVERY.md): snapshot + checksums, pg_dump,
 * the in-job restore test into a fresh cluster, encryption for the Owner's public key, then the Owner's side:
 * decrypt with the private key, restore into an empty database, and check that sign-in accounts, players, wallets,
 * ledger, purchases, the published question bank, the audit log and the CMS drafts all came back. Also: a changed,
 * cut or wrongly keyed backup file is refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestDeletion } from '../src/services/profiles';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type Sql } from '@ka/db';
import { migrate } from '@ka/db/tooling';
import { newId } from '../src/lib/ids';
import { credit } from '../src/services/wallet';
import { loadCandidates } from '../src/services/plans';
import { syntheticManifest } from '../src/dev/synthetic';
import { ManifestZ, manifestHash, publish } from '../src/services/releases';
import { ADMIN_URL, call, setup, token, uid, withTestMigrationLock, type Harness } from './helpers';
// @ts-expect-error plain ESM module without types (runs inside the backup container)
import * as backup from '../../backup/container/backup.mjs';
// @ts-expect-error plain ESM module without types (the Owner's restore tool)
import { restore, restoreList } from '../../../tools/backup/restore.mjs';
// @ts-expect-error plain ESM module without types (the Owner's media verification tool)
import { verifyRestoredMedia } from '../../../tools/backup/verify-media.mjs';

const PG_BIN = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin';
const withDb = (db: string) => {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${db}`;
  return u.toString();
};
// Postgres will not run as root; the job then runs its scratch cluster as this user (the container uses "node")
const owner = (() => {
  if (process.getuid?.() !== 0) return undefined;
  const id = (f: string) => Number(execFileSync('id', [f, 'postgres']).toString().trim());
  return { uid: id('-u'), gid: id('-g') };
})();

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 4096,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

let h: Harness;
let root: Sql;
const work = mkdtempSync(join(tmpdir(), 'qm-backup-test-'));
const players = [uid(), uid()];
const deletedFixtureUser = uid();
const deletedFixtureLock = uid();
const mediaVersionId = uid();
const sampleImage = Buffer.from('synthetic media fixture');
const mediaHash = createHash('sha256').update(sampleImage).digest('hex');
const objectKey = `${mediaHash}.webp`;
const originalKey = 'draft-source.png';
const derivatives = join(work, 'derivatives');
const cmsFiles = join(work, 'cms-files');

beforeAll(async () => {
  h = await setup('backup_restore');
  mkdirSync(derivatives);
  mkdirSync(cmsFiles);
  writeFileSync(join(derivatives, objectKey), sampleImage);
  writeFileSync(join(cmsFiles, originalKey), sampleImage);
  const manifest = ManifestZ.parse(syntheticManifest({ releaseId: 'r-backup-1', seq: 1 }));
  manifest.media.push({
    mediaVersionId,
    objectKey,
    sha256: mediaHash,
    mime: 'image/webp',
    width: 640,
    height: 360,
    bytes: sampleImage.length,
    alt: '測試圖片',
    rightsRef: 'test-generated',
  });
  manifest.topics[0]!.coverMediaVersionId = mediaVersionId;
  await publish(
    h.api,
    { manifest, manifestHash: await manifestHash(manifest) },
    {
      poolGate: 'warn',
      activate: { expectedActive: null },
      reuseContentBanks: true,
      actor: 'test',
    },
  );
  const metadataUpdate = {
    ...manifest,
    releaseId: 'r-backup-2',
    seq: 2,
    topics: manifest.topics.map((t) => ({ ...t, description: '更新主題' })),
  };
  await publish(
    h.api,
    { manifest: metadataUpdate, manifestHash: await manifestHash(metadataUpdate) },
    { poolGate: 'warn', activate: { expectedActive: manifest.releaseId }, actor: 'test', reuseContentBanks: true },
  );
  // what Supabase provides in a hosted project: the auth schema and the extensions schema
  await h.admin.unsafe(SUPABASE_AUTH);
  for (const [i, id] of players.entries()) {
    await h.admin`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (${id}, ${`p${i}@example.test`}, ${h.admin.json({ n: i })})`;
    await h.admin`INSERT INTO auth.identities (user_id, provider, identity_data) VALUES (${id}, 'google', ${h.admin.json({ sub: `g-${i}` })})`;
    await call(h, 'GET', '/v1/me', { token: await token(h, id) });
    await h.api.begin((tx) =>
      credit(tx, id, 'coins', 100 + i, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
    );
  }
  await h.admin`INSERT INTO economy.inventory (user_id, item_id, source)
    VALUES (${players[0]!}, 'frame_chalk', 'REWARD')`;
  // Seed an actual undelivered notice; an empty table count would not prove recovery of its evidence.
  await h.admin`INSERT INTO game.profiles (user_id,nickname,public_alias)
    VALUES(${deletedFixtureUser},'deleted fixture',${deletedFixtureUser})`;
  await h.admin`INSERT INTO game.activity_reservations (user_id,lock_id,kind,ref_id,answer_mode,state,expires_at)
    VALUES(${deletedFixtureUser},${deletedFixtureLock},'QUEUE','ranked:TEXT_ENTRY','TEXT_ENTRY','MATCHMAKING',now()+interval '10 minutes')`;
  await h.api.begin((tx) => requestDeletion(tx, deletedFixtureUser, h.clock.now()));
  // a CMS database: Directus tables and a draft question
  root = connect({ url: ADMIN_URL, max: 1 });
  for (const db of ['ka_test_backup_cms', 'ka_test_backup_game_restored', 'ka_test_backup_cms_restored'])
    await root.unsafe(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await root.unsafe('CREATE DATABASE ka_test_backup_cms');
  const cms = connect({ url: withDb('ka_test_backup_cms'), max: 1 });
  await cms.unsafe(`
    CREATE TABLE directus_roles (id uuid PRIMARY KEY, name text);
    CREATE TABLE directus_policies (id uuid PRIMARY KEY, name text, enforce_tfa boolean);
    CREATE TABLE directus_permissions (id serial PRIMARY KEY, policy uuid REFERENCES directus_policies(id), collection text, action text);
    CREATE TABLE directus_users (id uuid PRIMARY KEY, email text, role uuid REFERENCES directus_roles(id), tfa_secret text);
    CREATE TABLE directus_files (id uuid PRIMARY KEY, filename_disk text, filesize bigint);
    CREATE TABLE ka_media (id uuid PRIMARY KEY, object_key text, sha256 text, bytes int, source uuid REFERENCES directus_files);
    CREATE TABLE ka_questions (id uuid PRIMARY KEY, status text, explanation text, date_updated timestamptz);
    CREATE TABLE ka_variants (id uuid PRIMARY KEY, question uuid REFERENCES ka_questions(id), text text);
    CREATE TABLE ka_options (id uuid PRIMARY KEY, variant uuid REFERENCES ka_variants(id), text text, correct boolean);
    CREATE TABLE ka_releases (id uuid PRIMARY KEY, status text, review_hash text);
    CREATE TABLE ka_mail_campaigns (id uuid PRIMARY KEY, title text, coins int);
    CREATE TABLE ka_cms_migrations (version text PRIMARY KEY, checksum text);
    INSERT INTO directus_roles VALUES ('00000000-0000-4000-8000-000000000001', 'Owner');
    INSERT INTO directus_policies VALUES ('00000000-0000-4000-8000-000000000002', 'QuizMan Owner', true);
    INSERT INTO directus_permissions (policy, collection, action) VALUES ('00000000-0000-4000-8000-000000000002', 'ka_questions', 'read');
    INSERT INTO directus_users VALUES ('00000000-0000-4000-8000-000000000003', 'owner@example.test', '00000000-0000-4000-8000-000000000001', 'SECRET');
    INSERT INTO ka_questions VALUES ('00000000-0000-4000-8000-000000000004', 'draft', '草稿：還沒送審的題目', '2026-12-11T10:00:00Z');
    INSERT INTO ka_variants VALUES ('00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000004', '台灣最高的山？');
    INSERT INTO ka_options VALUES ('00000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-000000000005', '玉山', true);
    INSERT INTO ka_releases VALUES ('00000000-0000-4000-8000-000000000007', 'in_review', 'abc');
    INSERT INTO ka_mail_campaigns VALUES ('00000000-0000-4000-8000-000000000008', '週末活動', 50);
    INSERT INTO ka_cms_migrations VALUES ('0001', 'x'), ('0002', 'y');`);
  const file = uid();
  await cms`INSERT INTO directus_files (id, filename_disk, filesize) VALUES (${file}, ${originalKey}, ${sampleImage.length})`;
  await cms`INSERT INTO ka_media (id, object_key, sha256, bytes, source)
    VALUES (${mediaVersionId}, ${objectKey}, ${mediaHash}, ${sampleImage.length}, ${file})`;
  await cms.end();
}, 120_000);

afterAll(async () => {
  for (const db of ['ka_test_backup_cms', 'ka_test_backup_game_restored', 'ka_test_backup_cms_restored'])
    await root?.unsafe(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await root?.end();
  await h?.close();
  rmSync(work, { recursive: true, force: true });
});

const SUPABASE_AUTH = `
  CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE TABLE IF NOT EXISTS auth.schema_migrations (version text PRIMARY KEY);
  INSERT INTO auth.schema_migrations VALUES ('20240101') ON CONFLICT DO NOTHING;
  CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE IF NOT EXISTS auth.identities (id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id), provider text NOT NULL, identity_data jsonb);`;

/** The Owner's side of a disaster: decrypt, check the hash, restore with tools/backup/restore.mjs. */
async function ownerRestores(file: string, manifest: any, db: string, mode: 'supabase-data' | 'full') {
  await root.unsafe(`CREATE DATABASE ${db}`);
  const target = connect({ url: withDb(db), max: 1 });
  if (mode === 'supabase-data') {
    // a new Supabase project: Supabase's own auth schema, then the QuizMan structure from the migrations
    await target.unsafe(SUPABASE_AUTH);
    await withTestMigrationLock(() => migrate(target));
  }
  const res = await restore({ key: privateKey, input: file, manifest, url: withDb(db), mode, bin: PG_BIN });
  expect(res.differences).toEqual([]);
  return target;
}

describe('daily backup and restore', () => {
  let game: any;
  it('fails promptly when the psql executable is missing', async () => {
    const session = new backup.PsqlSession(join(work, 'missing-bin'), 'postgres://localhost/test');
    try {
      await expect(session.query('SELECT 1;')).rejects.toThrow(/psql stopped/);
    } finally {
      await session.close();
    }
  });
  it('backs up the game database with Supabase Auth, passes its own restore test and encrypts the dump', async () => {
    game = await backup.backupOne({
      target: 'game',
      url: withDb('ka_test_backup_restore'),
      bin: PG_BIN,
      publicKeyPem: publicKey,
      workdir: work,
      owner,
      tcp: process.env.TEST_BACKUP_TCP === '1' || process.platform === 'win32',
      port: 54398,
    });
    const m = game.manifest;
    expect(m.restoreTest.problems).toEqual([]);
    expect(game.ok).toBe(true);
    expect(m.restoreTest.tables).toBe(Object.keys(m.tables).length);
    for (const t of backup.TARGETS.game.required) expect(m.tables).toHaveProperty([t]);
    expect(m.tables['auth.users']).toBe(2);
    expect(m.tables['auth.identities']).toBe(2);
    expect(m.tables['ops.account_deletion_realtime_outbox']).toBe(1);
    expect(m.tables['game.profiles']).toBeGreaterThanOrEqual(2);
    expect(m.tables['economy.ledger']).toBeGreaterThanOrEqual(2);
    expect(m.tables['content.question_versions']).toBeGreaterThan(0);
    expect(m.encrypted.sha256).toBe(sha(game.file));
    // the stored file is not readable without the private key: no dump header, no player e-mail in clear
    const bytes = readFileSync(game.file);
    expect(bytes.subarray(0, 6).toString()).toBe('QMBK1\n');
    expect(bytes.includes(Buffer.from('PGDMP'))).toBe(false);
    expect(bytes.includes(Buffer.from('p0@example.test'))).toBe(false);
  }, 180_000);

  it('the Owner restores it into an empty database: accounts, players, wallets, ledger and questions are all back', async () => {
    const r = await ownerRestores(game.file, game.manifest, 'ka_test_backup_game_restored', 'supabase-data');
    try {
      for (const [t, n] of Object.entries(game.manifest.tables)) {
        const [schema, table] = t.split('.');
        const rows = await r.unsafe(`SELECT count(*)::int AS c FROM "${schema}"."${table}"`);
        expect([t, rows[0]?.c]).toEqual([t, n]);
      }
      expect(
        await r`SELECT user_id, lock_id, target_kind, target_ref, attempts
        FROM ops.account_deletion_realtime_outbox`,
      ).toEqual([
        {
          user_id: deletedFixtureUser,
          lock_id: deletedFixtureLock,
          target_kind: 'QUEUE',
          target_ref: 'TEXT_ENTRY',
          attempts: 0,
        },
      ]);
      expect(await r`SELECT deleted_at FROM game.profiles WHERE user_id=${deletedFixtureUser}`).toEqual([
        { deleted_at: new Date(h.clock.now()) },
      ]);
      const users = await r`SELECT email FROM auth.users ORDER BY email`;
      expect(users.map((u) => u.email)).toEqual(['p0@example.test', 'p1@example.test']);
      for (const [i, id] of players.entries()) {
        const [w] = await r`SELECT balance FROM economy.wallets WHERE user_id = ${id} AND currency = 'coins'`;
        expect(Number(w!.balance)).toBeGreaterThanOrEqual(100 + i);
      }
      expect(
        await r`SELECT item_id, source FROM economy.inventory WHERE user_id = ${players[0]!} AND item_id = 'frame_chalk'`,
      ).toEqual([{ item_id: 'frame_chalk', source: 'REWARD' }]);
      expect(
        await r`
        SELECT m.object_key FROM content.active_release a JOIN content.release_topics t USING (release_id)
        JOIN content.media_versions m ON m.media_version_id = t.cover_media_id`,
      ).toEqual([{ object_key: objectKey }]);
      expect(
        await r`
        SELECT a.release_id, b.owner_release_id FROM content.active_release a JOIN content.releases p USING (release_id)
        JOIN content.question_banks b ON b.owner_release_id = p.bank_owner_release_id`,
      ).toEqual([{ release_id: 'r-backup-2', owner_release_id: 'r-backup-1' }]);
      const filter = { releaseId: 'r-backup-2', answerMode: 'MULTIPLE_CHOICE' as const, locale: 'zh-TW', region: 'TW' };
      const restored = await loadCandidates(r, filter);
      expect(restored.length).toBeGreaterThan(0);
      expect(restored).toEqual(await loadCandidates(h.api, filter));
      const media = { target: 'game', url: withDb('ka_test_backup_game_restored'), derivatives, bin: PG_BIN };
      expect(await verifyRestoredMedia(media)).toMatchObject({ ok: true, derivatives: { verified: 1 } });
      try {
        writeFileSync(join(derivatives, objectKey), Buffer.alloc(sampleImage.length));
        expect(await verifyRestoredMedia(media)).toMatchObject({ ok: false, derivatives: { mismatched: 1 } });
      } finally {
        writeFileSync(join(derivatives, objectKey), sampleImage);
      }
      // the ledger still adds up to every wallet after the restore
      const bad = await r`
        SELECT w.user_id FROM economy.wallets w LEFT JOIN economy.ledger l ON l.user_id = w.user_id AND l.currency = w.currency
        GROUP BY w.user_id, w.currency, w.balance, w.debt HAVING coalesce(sum(l.delta), 0) <> w.balance - w.debt`;
      expect(bad).toEqual([]);
      // the append-only rules came back too
      await expect(r`DELETE FROM ops.audit_log`).rejects.toThrow();
    } finally {
      await r.end();
    }
  }, 120_000);

  it('backs up and restores the CMS: drafts, review state, mail drafts, roles and access versions', async () => {
    const cms = await backup.backupOne({
      target: 'cms',
      url: withDb('ka_test_backup_cms'),
      bin: PG_BIN,
      publicKeyPem: publicKey,
      workdir: work,
      owner,
      tcp: process.env.TEST_BACKUP_TCP === '1' || process.platform === 'win32',
      port: 54397,
    });
    expect(cms.manifest.restoreTest.problems).toEqual([]);
    expect(cms.ok).toBe(true);
    const r = await ownerRestores(cms.file, cms.manifest, 'ka_test_backup_cms_restored', 'full');
    try {
      const [q] = await r`SELECT status, explanation FROM ka_questions`;
      expect(q).toEqual({ status: 'draft', explanation: '草稿：還沒送審的題目' });
      const [o] = await r`SELECT text, correct FROM ka_options`;
      expect(o).toEqual({ text: '玉山', correct: true });
      expect((await r`SELECT status FROM ka_releases`)[0]!.status).toBe('in_review');
      const media = { target: 'cms', url: withDb('ka_test_backup_cms_restored'), derivatives, cmsFiles, bin: PG_BIN };
      expect(await verifyRestoredMedia(media)).toMatchObject({
        ok: true,
        derivatives: { verified: 1 },
        cmsFiles: { sizeOnly: 1 },
      });
      rmSync(join(cmsFiles, originalKey));
      expect(await verifyRestoredMedia(media)).toMatchObject({ ok: false, cmsFiles: { missing: 1 } });
      expect((await r`SELECT version FROM ka_cms_migrations ORDER BY 1`).map((x) => x.version)).toEqual([
        '0001',
        '0002',
      ]);
    } finally {
      await r.end();
    }
  }, 180_000);

  it('a changed, cut or wrongly keyed backup file is refused', async () => {
    const bytes = readFileSync(game.file);
    const changed = join(work, 'changed.qmbk');
    const flipped = Buffer.from(bytes);
    flipped.writeUInt8(flipped.readUInt8(flipped.length - 40) ^ 1, flipped.length - 40);
    writeFileSync(changed, flipped);
    await expect(backup.decryptFile(changed, join(work, 'x1'), privateKey)).rejects.toThrow();
    const cut = join(work, 'cut.qmbk');
    writeFileSync(cut, bytes.subarray(0, bytes.length - 100));
    await expect(backup.decryptFile(cut, join(work, 'x2'), privateKey)).rejects.toThrow();
    const other = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    await expect(backup.decryptFile(game.file, join(work, 'x3'), other.privateKey)).rejects.toThrow();
  }, 60_000);

  it('the restore list keeps only rows for a Supabase project, and skips the schemas every database has', () => {
    const toc = [
      ';',
      '6; 2615 2200 SCHEMA - public pg_database_owner',
      '7; 0 0 COMMENT - SCHEMA public pg_database_owner',
      '210; 1259 16390 TABLE content releases postgres',
      '3456; 0 16400 TABLE DATA auth users postgres',
      '3457; 0 16401 TABLE DATA auth schema_migrations postgres',
      '3458; 0 16402 TABLE DATA public schema_migrations postgres',
      '3459; 0 16403 TABLE DATA economy wallets postgres',
      '3460; 0 0 SEQUENCE SET game seq_x postgres',
      '3461; 0 16404 TABLE DATA storage objects supabase_storage_admin',
    ].join('\n');
    expect(restoreList(toc, 'supabase-data').trim().split('\n')).toEqual([
      '3456; 0 16400 TABLE DATA auth users postgres',
      '3459; 0 16403 TABLE DATA economy wallets postgres',
      '3460; 0 0 SEQUENCE SET game seq_x postgres',
    ]);
    const full = restoreList(toc, 'full');
    expect(full).not.toContain('SCHEMA - public');
    expect(full).toContain('TABLE content releases');
  });

  it('a restore that loses rows, changes a row or misses a required table fails the check', () => {
    const src = { 'a.t': { rows: 2, sum: '10' }, 'a.u': { rows: 1, sum: '5' } };
    expect(backup.compareSums(src, { 'a.t': { rows: 2, sum: '10' }, 'a.u': { rows: 1, sum: '5' } }, ['a.t'])).toEqual(
      [],
    );
    expect(backup.compareSums(src, { 'a.t': { rows: 1, sum: '10' }, 'a.u': { rows: 1, sum: '5' } })).toEqual([
      'a.t: 2 rows in the source, 1 restored',
    ]);
    expect(backup.compareSums(src, { 'a.t': { rows: 2, sum: '11' }, 'a.u': { rows: 1, sum: '5' } })).toEqual([
      'a.t: same row count but different content',
    ]);
    expect(backup.compareSums(src, { 'a.t': { rows: 2, sum: '10' } })).toEqual(['a.u was not restored']);
    expect(backup.compareSums(src, src, ['auth.users'])).toEqual([
      'required table auth.users is not in the source database',
    ]);
  });
});
