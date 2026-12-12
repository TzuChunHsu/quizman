/**
 * Ops projection feed to the CMS (ops.projection_outbox, DBL-06, docs/DATA_RETENTION_POLICY.md).
 *
 * The CMS pulls rows after its own cursor (GET /internal/ops/projection) and, once a pull has stored them, reports the
 * cursor it reached (ackProjection). Rows at or below every consumer's acknowledged cursor are deleted 14 days later
 * (jobs/lifecycle.ts pruneOutbox); rows nobody acknowledged are never deleted.
 *
 * Because old rows are deleted, the CMS cannot rebuild its projection by reading from cursor 0. A resync
 * (requestResync, then runResyncs on the scheduler) writes a fresh UPSERT or TOMBSTONE row for every entity of a kind
 * from the source tables, with the same payload the live writers use, so a CMS whose projection was lost or restored
 * from an old backup is brought back to the current state by its normal pull.
 */
import type { AnySql, Sql } from '@ka/db';
import { ApiError } from '@ka/shared';

export const RESYNC_ENTITIES = ['player', 'match', 'purchase', 'report'] as const;
export type ResyncEntity = (typeof RESYNC_ENTITIES)[number];
const RESYNC_PAGE = 2000;
const RESYNC_MAX_PAGES = 5;
const CONSUMER = /^[a-z][a-z0-9_-]{1,31}$/;

/** A consumer reports the cursor up to which its pull stored everything. Stored as reported (it may go back). */
export async function ackProjection(sql: AnySql, consumer: string, cursor: number, now: number) {
  if (!CONSUMER.test(consumer)) throw new ApiError('VALIDATION_FAILED', 'invalid consumer name');
  // a cursor past the newest row ever written would let rows written later be deleted before the consumer saw them
  const [top] = await sql<{ last: string }[]>`
    SELECT COALESCE(pg_sequence_last_value(pg_get_serial_sequence('ops.projection_outbox', 'cursor')::regclass), 0)::text AS last`;
  if (cursor > Number(top?.last ?? 0))
    throw new ApiError('VALIDATION_FAILED', 'cursor is past the newest projection row');
  await sql`
    INSERT INTO ops.projection_consumers (consumer, acked_cursor, acked_at) VALUES (${consumer}, ${cursor}, ${new Date(now)})
    ON CONFLICT (consumer) DO UPDATE SET acked_cursor = EXCLUDED.acked_cursor, acked_at = EXCLUDED.acked_at`;
  return { consumer, ackedCursor: cursor };
}

/** Starts a resync of one kind of entity; a resync of that kind that is still running is returned instead. */
export async function requestResync(sql: AnySql, entity: ResyncEntity, requestedBy: string) {
  const [row] = await sql<{ resync_id: string; created: boolean }[]>`
    WITH ins AS (
      INSERT INTO ops.projection_resyncs (entity, requested_by) VALUES (${entity}, ${requestedBy})
      ON CONFLICT DO NOTHING RETURNING resync_id::text, true AS created)
    SELECT * FROM ins
    UNION ALL
    SELECT resync_id::text, false FROM ops.projection_resyncs WHERE entity = ${entity} AND finished_at IS NULL
    LIMIT 1`;
  return { resyncId: row!.resync_id, entity, started: row!.created };
}

/** One page of fresh projection rows for `entity`, keyed after `after`. Payloads match the live writers. */
function emitPage(tx: AnySql, entity: ResyncEntity, after: string, limit: number) {
  switch (entity) {
    case 'player': // written on a nickname change (profiles.ts) and as a tombstone on deletion
      return tx<{ key: string }[]>`
        INSERT INTO ops.projection_outbox (entity, entity_id, op, payload)
        SELECT 'player', p.user_id::text, CASE WHEN p.deleted_at IS NULL THEN 'UPSERT' ELSE 'TOMBSTONE' END,
               CASE WHEN p.deleted_at IS NULL THEN jsonb_build_object('nickname', p.nickname) ELSE '{}'::jsonb END
        FROM game.profiles p
        WHERE p.user_id::text COLLATE "C" > ${after} AND (p.deleted_at IS NOT NULL OR p.nickname_changed_at IS NOT NULL)
        ORDER BY p.user_id::text COLLATE "C" LIMIT ${limit}
        RETURNING entity_id AS key`;
    case 'match': // settlement.ts
      return tx<{ key: string }[]>`
        INSERT INTO ops.projection_outbox (entity, entity_id, op, payload)
        SELECT 'match', m.match_id::text, 'UPSERT',
               jsonb_build_object('kind', m.kind, 'answerMode', m.answer_mode, 'status', m.status,
                                  'players', (SELECT count(*)::int FROM game.match_players x WHERE x.match_id = m.match_id))
        FROM game.matches m WHERE m.match_id::text COLLATE "C" > ${after} ORDER BY m.match_id::text COLLATE "C" LIMIT ${limit}
        RETURNING entity_id AS key`;
    case 'purchase': // iap.ts
      return tx<{ key: string }[]>`
        INSERT INTO ops.projection_outbox (entity, entity_id, op, payload)
        SELECT 'purchase', t.store_transaction_id, 'UPSERT',
               jsonb_build_object('userId', t.user_id, 'productId', t.product_id, 'gems', t.gems, 'platform', t.platform)
        FROM economy.store_transactions t WHERE t.store_transaction_id COLLATE "C" > ${after}
        ORDER BY t.store_transaction_id COLLATE "C" LIMIT ${limit}
        RETURNING entity_id AS key`;
    case 'report': // routes/player.ts
      return tx<{ key: string }[]>`
        INSERT INTO ops.projection_outbox (entity, entity_id, op, payload)
        SELECT 'report', g.report_id::text, 'UPSERT', jsonb_build_object('targetType', g.target_type, 'reason', g.reason)
        FROM game.reports g WHERE g.report_id::text COLLATE "C" > ${after} ORDER BY g.report_id::text COLLATE "C" LIMIT ${limit}
        RETURNING entity_id AS key`;
  }
}

/** Scheduler step: advances every open resync by a few pages. */
export async function runResyncs(sql: Sql, now: number, opts: { page?: number; maxPages?: number } = {}) {
  const [ok] = await sql<{ ok: boolean }[]>`SELECT to_regclass('ops.projection_resyncs') IS NOT NULL AS ok`;
  if (!ok?.ok) return { applied: false, emitted: 0 };
  const page = opts.page ?? RESYNC_PAGE;
  let emitted = 0;
  const open = await sql<{ resync_id: string; entity: ResyncEntity }[]>`
    SELECT resync_id::text, entity FROM ops.projection_resyncs WHERE finished_at IS NULL ORDER BY requested_at`;
  for (const r of open) {
    for (let i = 0; i < (opts.maxPages ?? RESYNC_MAX_PAGES); i++) {
      const done = await sql.begin(async (tx) => {
        const [cur] = await tx<{ after_key: string; finished: boolean }[]>`
          SELECT after_key, finished_at IS NOT NULL AS finished FROM ops.projection_resyncs
          WHERE resync_id = ${r.resync_id} FOR UPDATE SKIP LOCKED`;
        if (!cur || cur.finished) return true;
        // keys compare in byte order (COLLATE "C" above), as in JavaScript
        const rows = await emitPage(tx, r.entity, cur.after_key, page);
        emitted += rows.length;
        const last = rows.reduce((m, x) => (x.key > m ? x.key : m), cur.after_key);
        const finished = rows.length < page;
        await tx`
          UPDATE ops.projection_resyncs SET after_key = ${last}, emitted = emitted + ${rows.length},
            finished_at = ${finished ? new Date(now) : null}
          WHERE resync_id = ${r.resync_id}`;
        return finished;
      });
      if (done) break;
    }
  }
  return { applied: true, open: open.length, emitted };
}
