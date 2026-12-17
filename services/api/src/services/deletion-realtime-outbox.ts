import type { Sql, TxSql } from '@ka/db';
import { RealtimeDeletionAckZ } from '@ka/shared';
import type { RealtimeAccountRevocation } from '../deps';
import type { LockRow } from './activity-lock';

const ROOM_REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RealtimeDeletionTarget = { kind: 'ROOM' | 'QUEUE'; ref: string };

function targetsFor(lock: LockRow): RealtimeDeletionTarget[] {
  // A friend-room match keeps its original room UUID in ref_id even after match_id is assigned.
  if (ROOM_REF.test(lock.ref_id)) return [{ kind: 'ROOM', ref: lock.ref_id.toLowerCase() }];
  if (!lock.answer_mode || lock.ref_id !== `ranked:${lock.answer_mode}`) return [];
  const queue: RealtimeDeletionTarget = { kind: 'QUEUE', ref: lock.answer_mode };
  // The handoff can legally keep both sockets alive under the same lock for a short period.
  return lock.match_id ? [queue, { kind: 'ROOM', ref: lock.match_id }] : [queue];
}

/** The caller holds this reservation row until its tombstone/cancellation transaction commits. */
export async function recordRealtimeDeletion(tx: TxSql, lock: LockRow | undefined, now: number) {
  if (!lock) return;
  const targets = targetsFor(lock);
  if (!targets.length) return;
  // Rollout compatibility; a code-first rollout must never turn account deletion into an SQL error.
  const [schema] = await tx<{ available: boolean }[]>`
    SELECT to_regclass('ops.account_deletion_realtime_outbox') IS NOT NULL AS available`;
  if (!schema?.available) return;
  const at = new Date(now);
  for (const target of targets) {
    await tx`
      INSERT INTO ops.account_deletion_realtime_outbox (user_id, lock_id, target_kind, target_ref, queued_at, retry_at)
      VALUES (${lock.user_id}, ${lock.lock_id}, ${target.kind}, ${target.ref}, ${at}, ${at})
      ON CONFLICT (user_id, target_kind, target_ref) DO NOTHING`;
  }
}

const MAX_ATTEMPTS = 12;
const MAX_BATCH = 20;

/**
 * Claim before sending, without holding a database lock over the call. Only an explicit, exact acknowledgement
 * removes the saved notice. Ambiguous/failed notices stay visible; after the retry budget they need reconciliation.
 * The signed service adapter bounds transport duration; tests inject a hermetic sender.
 */
export async function deliverRealtimeDeletions(
  sql: Sql,
  now: number,
  send: (notice: RealtimeAccountRevocation) => Promise<unknown>,
  opts: { userId?: string; limit?: number } = {},
) {
  const [schema] = await sql<{ available: boolean }[]>`
    SELECT to_regclass('ops.account_deletion_realtime_outbox') IS NOT NULL AS available`;
  if (!schema?.available) return { claimed: 0, acknowledged: 0 };
  const at = new Date(now);
  const limit = opts.limit ?? MAX_BATCH;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) throw new RangeError('invalid deletion batch size');
  const subject = opts.userId ? sql`AND user_id = ${opts.userId}::uuid` : sql``;
  const notices = await sql<(RealtimeAccountRevocation & { attempts: number })[]>`
    WITH claimable AS (
      SELECT user_id, target_kind, target_ref FROM ops.account_deletion_realtime_outbox
      WHERE retry_at <= ${at} AND attempts < ${MAX_ATTEMPTS} ${subject}
      ORDER BY retry_at, user_id, target_kind, target_ref LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    UPDATE ops.account_deletion_realtime_outbox AS outbox
    SET attempts = outbox.attempts + 1,
      retry_at = ${at}::timestamptz + LEAST(900, 60 * (1 << LEAST(outbox.attempts, 4))) * interval '1 second'
    FROM claimable
    WHERE (outbox.user_id, outbox.target_kind, outbox.target_ref) =
          (claimable.user_id, claimable.target_kind, claimable.target_ref)
    RETURNING outbox.user_id AS "userId", outbox.lock_id AS "lockId",
              outbox.target_kind AS kind, outbox.target_ref AS ref, outbox.attempts`;
  const results = await Promise.all(
    notices.map(async ({ attempts, ...notice }) => {
      let response: unknown;
      try {
        response = await send(notice);
      } catch {
        return 0;
      }
      const checked = RealtimeDeletionAckZ.safeParse(response);
      if (!checked.success) return 0;
      const ack = checked.data;
      if (
        ack.userId !== notice.userId ||
        ack.lockId !== notice.lockId ||
        ack.kind !== notice.kind ||
        ack.ref !== notice.ref
      )
        return 0;
      const deleted = await sql`
        DELETE FROM ops.account_deletion_realtime_outbox WHERE user_id = ${notice.userId} AND lock_id = ${notice.lockId}
          AND target_kind = ${notice.kind} AND target_ref = ${notice.ref} AND attempts = ${attempts}`;
      return deleted.count;
    }),
  );
  return { claimed: notices.length, acknowledged: results.reduce((sum, count) => sum + count, 0) };
}
