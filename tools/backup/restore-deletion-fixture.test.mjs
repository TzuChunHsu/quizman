import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { replayRestoreDeletionFixture, validateRestoreDeletionJournal } from './restore-deletion-fixture.mjs';

const keys = generateKeyPairSync('ed25519');
const userId = '00000000-0000-4000-8000-000000000001';
const missingId = '00000000-0000-4000-8000-000000000002';
const from = '2026-12-15T12:00:00.000Z';
const through = '2026-12-16T12:00:00.000Z';
const deletedAt = '2026-12-15T13:00:00.000Z';
const source = 'synthetic';
const backupSha256 = 'a'.repeat(64);
const fixtureDatabase = 'quizman_restore_fixture';
function input({ document = {}, checkpoint = {} } = {}) {
  const payload = Buffer.from(
    JSON.stringify({
      version: 1,
      source,
      backupSha256,
      from,
      through,
      highWaterMark: 1,
      entries: [{ seq: 1, userId, deletedAt }],
      ...document,
    }),
  );
  return {
    payload,
    signature: sign(null, payload, keys.privateKey),
    publicKey: keys.publicKey,
    expected: {
      source,
      backupSha256,
      snapshotStartedAt: from,
      requiredThrough: through,
      highWaterMark: 1,
      syntheticFixture: true,
      fixtureDatabase,
      ...checkpoint,
    },
  };
}

test('offline journal validation refuses an unsigned, tampered, wrong-target, or incomplete snapshot', () => {
  const signed = input();
  assert.deepEqual(validateRestoreDeletionJournal(signed), { distinctUsers: 1 });
  assert.throws(() => validateRestoreDeletionJournal({ ...signed, signature: undefined }), /unverified/);
  const edited = Buffer.from(signed.payload);
  edited[0] = 32;
  assert.throws(() => validateRestoreDeletionJournal({ ...signed, payload: edited }), /unverified/);
  for (const checkpoint of [{ source: 'other' }, { backupSha256: 'b'.repeat(64) }, { highWaterMark: 2 }])
    assert.throws(() => validateRestoreDeletionJournal(input({ checkpoint })), /scope or high-water mark/);
  for (const entry of [
    { seq: 2, userId, deletedAt },
    { seq: 1, userId, deletedAt: '2026-12-01T04:00:00.000Z' },
  ])
    assert.throws(() => validateRestoreDeletionJournal(input({ document: { entries: [entry] } })), /noncontiguous/);
});

const url = process.env.TEST_RESTORE_FIXTURE_URL;
test(
  'fixture applies atomically, refuses partial replay, and does not rewrite financial rows',
  { skip: !url },
  async () => {
    const target = new URL(url);
    assert.ok(['127.0.0.1', '[::1]'].includes(target.hostname) && target.pathname === '/' + fixtureDatabase);
    const { default: postgres } = await import('../../packages/db/node_modules/postgres/src/index.js');
    const sql = postgres(url);
    try {
      await sql`CREATE SCHEMA game`;
      await sql`CREATE SCHEMA ops`;
      await sql`CREATE SCHEMA economy`;
      await sql`
      CREATE TABLE game.profiles (user_id uuid PRIMARY KEY, deleted_at timestamptz, created_at timestamptz,
        nickname text, public_alias text, settings jsonb, showcase text[])`;
      await sql`
      CREATE TABLE ops.account_deletion_jobs (user_id uuid PRIMARY KEY, requested_at timestamptz, status text,
        completed_at timestamptz)`;
      await sql`CREATE TABLE ops.projection_outbox (entity text, entity_id text, op text)`;
      await sql`CREATE TABLE economy.ledger (user_id uuid, coins int)`;
      await sql`INSERT INTO economy.ledger VALUES (${userId}, 100)`;
      await sql`INSERT INTO game.profiles VALUES (${userId}, null, ${from}, 'nick', 'public', '{"x": true}', ARRAY['award'])`;
      const journal = input();
      await assert.rejects(
        replayRestoreDeletionFixture(sql, {
          ...journal,
          expected: { ...journal.expected, fixtureDatabase: 'quizman_restore_fixture_other' },
        }),
        /not the approved loopback fixture/,
      );
      const broken = input({
        document: {
          highWaterMark: 2,
          entries: [
            { seq: 1, userId, deletedAt },
            { seq: 2, userId: missingId, deletedAt },
          ],
        },
        checkpoint: { highWaterMark: 2 },
      });
      await assert.rejects(replayRestoreDeletionFixture(sql, broken), /absent from the fixture/);
      assert.equal((await sql`SELECT deleted_at FROM game.profiles`)[0].deleted_at, null);
      assert.deepEqual(await replayRestoreDeletionFixture(sql, journal), { applied: 1, alreadyApplied: 0 });
      assert.deepEqual(await replayRestoreDeletionFixture(sql, journal), { applied: 0, alreadyApplied: 1 });
      const [profile] = await sql`SELECT deleted_at, public_alias, settings, showcase FROM game.profiles`;
      assert.equal(profile.deleted_at.toISOString(), deletedAt);
      // like a deletion in the app: the personal data goes when the time to restore the account is over
      assert.equal(profile.public_alias, 'public');
      assert.deepEqual(profile.settings, { x: true });
      assert.deepEqual(profile.showcase, ['award']);
      assert.deepEqual([...(await sql`SELECT status FROM ops.account_deletion_jobs`)], [{ status: 'PENDING' }]);
      assert.deepEqual(
        [...(await sql`SELECT entity, entity_id, op FROM ops.projection_outbox`)],
        [{ entity: 'player', entity_id: userId, op: 'TOMBSTONE' }],
      );
      assert.deepEqual([...(await sql`SELECT coins FROM economy.ledger`)], [{ coins: 100 }]);
    } finally {
      await sql.end();
    }
  },
);
