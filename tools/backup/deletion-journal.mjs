import { sign } from 'node:crypto';

/**
 * Producer side of the restore deletion journal verified by restore-deletion-fixture.mjs.
 *
 * Reads account deletion intents from the game database (read-only, one REPEATABLE READ snapshot) for the window
 * [from, through] and returns the canonical journal document that the restore replay accepts. Signing is a separate
 * step so the key can stay with the operator who holds custody of it. Nothing here writes to any database, deletes
 * anything, or touches Supabase Auth. The journal carries only pseudonymous user ids and times: never email
 * addresses, nicknames or tokens.
 *
 * Coverage caveat: a journal built from the same database that a disaster destroyed cannot be produced after the
 * fact. Journals must be exported on a schedule to storage that is independent of the database and retained for as
 * long as any selectable backup; that schedule and key custody are Owner decisions.
 */

const MAX_ENTRIES = 10_000;
const DIGEST = /^[0-9a-f]{64}$/;

function utc(value, name) {
  const ms = Date.parse(value);
  if (typeof value !== 'string' || !Number.isFinite(ms) || new Date(ms).toISOString() !== value)
    throw new Error(`${name} must be a canonical UTC timestamp`);
  return ms;
}

/**
 * @param {import('postgres').Sql} sql read-only connection to the source game database
 * @param {{ source: string, backupSha256: string, from: string, through: string }} scope
 * @returns {Promise<{ payload: Buffer, highWaterMark: number }>}
 */
export async function collectDeletionJournal(sql, scope) {
  const { source, backupSha256, from, through } = scope ?? {};
  if (typeof source !== 'string' || !source) throw new Error('source is required');
  if (!DIGEST.test(backupSha256 ?? '')) throw new Error('backupSha256 must be a lowercase SHA-256 digest');
  if (utc(from, 'from') > utc(through, 'through')) throw new Error('from must not be after through');
  const rows = await sql.begin('ISOLATION LEVEL REPEATABLE READ READ ONLY', async (tx) => {
    await tx`SET LOCAL statement_timeout = '30s'`;
    return tx`
      SELECT user_id::text AS user_id, requested_at
      FROM ops.account_deletion_jobs
      WHERE requested_at >= ${from}::timestamptz AND requested_at <= ${through}::timestamptz
      ORDER BY requested_at, user_id
      LIMIT ${MAX_ENTRIES + 1}`;
  });
  if (rows.length > MAX_ENTRIES) throw new Error('deletion window is too large; split it into shorter windows');
  // Truncating to milliseconds can move a time below `from`; the verifier requires every entry inside the window.
  const floor = utc(from, 'from');
  const entries = rows.map((r, i) => ({
    seq: i + 1,
    userId: r.user_id,
    deletedAt: new Date(Math.max(floor, r.requested_at.getTime())).toISOString(),
  }));
  const document = { version: 1, source, backupSha256, from, through, highWaterMark: entries.length, entries };
  return { payload: Buffer.from(JSON.stringify(document)), highWaterMark: entries.length };
}

/** Ed25519 signature over the exact payload bytes. */
export function signDeletionJournal(payload, privateKey) {
  if (!Buffer.isBuffer(payload)) throw new Error('payload must be a Buffer');
  if (privateKey?.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519')
    throw new Error('an Ed25519 private key is required');
  return sign(null, payload, privateKey);
}
