import { verify } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const MAX_JOURNAL_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const fixtureDb = /^quizman_restore_fixture(?:_[a-z0-9]+)?$/;

function timestamp(value) {
  if (typeof value !== 'string') throw new Error('invalid UTC timestamp');
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) throw new Error('invalid UTC timestamp');
  return ms;
}

function strictKeys(value, keys) {
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join(',') !== keys.sort().join(','))
    throw new Error('unexpected journal fields');
}

function parseVerified({ payload, signature, publicKey, expected }) {
  if (
    !Buffer.isBuffer(payload) ||
    payload.length > MAX_JOURNAL_BYTES ||
    !Buffer.isBuffer(signature) ||
    signature.length !== 64 ||
    publicKey?.type !== 'public' ||
    publicKey.asymmetricKeyType !== 'ed25519' ||
    !verify(null, payload, publicKey, signature)
  )
    throw new Error('missing or unverified deletion journal');
  const j = JSON.parse(payload.toString('utf8'));
  strictKeys(j, ['version', 'source', 'backupSha256', 'from', 'through', 'highWaterMark', 'entries']);
  if (
    j.version !== 1 ||
    typeof j.source !== 'string' ||
    !j.source ||
    j.source !== expected.source ||
    !DIGEST.test(j.backupSha256) ||
    j.backupSha256 !== expected.backupSha256 ||
    j.from !== expected.snapshotStartedAt ||
    j.through !== expected.requiredThrough ||
    j.highWaterMark !== expected.highWaterMark ||
    !Array.isArray(j.entries) ||
    j.entries.length !== j.highWaterMark ||
    j.entries.length > MAX_ENTRIES
  )
    throw new Error('deletion journal does not match approved restore scope or high-water mark');
  const from = timestamp(j.from);
  const through = timestamp(j.through);
  if (from > through) throw new Error('deletion journal chronology is invalid');
  let previous = from;
  const byUser = new Map();
  for (const [index, e] of j.entries.entries()) {
    strictKeys(e, ['seq', 'userId', 'deletedAt']);
    const time = timestamp(e.deletedAt);
    if (e.seq !== index + 1 || !UUID.test(e.userId) || time < previous || time > through)
      throw new Error('invalid or noncontiguous deletion journal entry');
    previous = time;
    if (!byUser.has(e.userId)) byUser.set(e.userId, e.deletedAt);
  }
  return byUser;
}

/** Offline validation has no database, cloud, or Auth side effects. The key and independent checkpoint are trusted inputs. */
export function validateRestoreDeletionJournal(input) {
  return { distinctUsers: parseVerified(input).size };
}

/**
 * Apply only to an explicitly isolated loopback fixture, never to a live restore. The caller must load a synthetic
 * fixture with a matching database name and trusted checkpoint. Auth deletion, job drain and promotion are not done here.
 */
export async function replayRestoreDeletionFixture(sql, input) {
  const expected = input.expected;
  if (!expected || expected.syntheticFixture !== true || !fixtureDb.test(expected.fixtureDatabase))
    throw new Error('explicit synthetic restore fixture is required');
  const byUser = parseVerified(input);
  return sql.begin(async (tx) => {
    await tx`SET LOCAL lock_timeout = '2s'`;
    await tx`SET LOCAL statement_timeout = '5s'`;
    const [target] = await tx`
      SELECT current_database() AS name,
             coalesce(inet_server_addr() <<= inet '127.0.0.0/8'
               OR inet_server_addr() = inet '::1', false) AS loopback`;
    if (target?.name !== expected.fixtureDatabase || !target.loopback)
      throw new Error('restore target is not the approved loopback fixture');
    const users = [...byUser.keys()].sort();
    let applied = 0;
    for (const userId of users) {
      const deletedAt = byUser.get(userId);
      const [profile] = await tx`
        SELECT deleted_at, created_at FROM game.profiles WHERE user_id = ${userId} FOR UPDATE`;
      if (!profile || profile.created_at.getTime() > Date.parse(deletedAt))
        throw new Error('journal user is absent from the fixture or predates the fixture identity');
      const [job] = await tx`
        SELECT status FROM ops.account_deletion_jobs WHERE user_id = ${userId}`;
      if (profile.deleted_at && profile.deleted_at.getTime() <= Date.parse(deletedAt) && job) continue;
      await tx`
        UPDATE game.profiles
        SET deleted_at = least(deleted_at, ${deletedAt}::timestamptz),
            nickname = '已刪除玩家', public_alias = 'deleted', settings = '{}'::jsonb, showcase = '{}'
        WHERE user_id = ${userId}`;
      await tx`
        INSERT INTO ops.account_deletion_jobs (user_id, requested_at, status)
        VALUES (${userId}, ${deletedAt}::timestamptz, 'PENDING')
        ON CONFLICT (user_id) DO UPDATE
        SET requested_at = least(ops.account_deletion_jobs.requested_at, EXCLUDED.requested_at),
            status = 'PENDING', completed_at = null`;
      await tx`
        INSERT INTO ops.projection_outbox (entity, entity_id, op)
        VALUES ('player', ${userId}, 'TOMBSTONE')`;
      applied++;
    }
    return { applied, alreadyApplied: byUser.size - applied };
  });
}
