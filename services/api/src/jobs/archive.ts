/**
 * Archive of solo answer details (Owner decision 2026-12-11, docs/DATA_RETENTION_POLICY.md). 180 days after a solo
 * run ends, its rows in game.solo_answers are written to private R2 as one gzipped NDJSON object per batch of runs,
 * read back, checked byte for byte (SHA-256) and row for row against the live rows, and only then removed from
 * PostgreSQL, in the same transaction as the row-for-row check. Nothing else is removed: solo_runs (scores, stars,
 * results), personal bests, achievements, topic progress, ledgers, purchases, refunds, audit and analytics facts stay.
 *
 * ops.archive_batches records every batch (the runtime role can never delete a record). A batch that fails 5 times is
 * marked FAILED and archiving stops until a person looks at it; nothing is removed for a batch that is not verified.
 * restoreArchiveObject() puts a batch's rows back (docs/DATA_RETENTION_POLICY.md has the steps).
 */
import type { AnySql, Sql } from '@ka/db';
import { newId } from '../lib/ids';

/** Days after a run ends before its answer details leave PostgreSQL. */
export const ANSWER_ARCHIVE_DAYS = 180;
/** Every archive object lives under this prefix; the public media route refuses it (routes/public.ts). */
export const ARCHIVE_PREFIX = 'archive/';
export const ARCHIVE_BATCH_RUNS = 200;
export const ARCHIVE_MAX_ATTEMPTS = 5;
const ARCHIVE_MAX_BATCHES = 5;
const ARCHIVE_BUDGET_MS = 8000;
const FORMAT = 'quizman-archive';
const TABLE = 'game.solo_answers';
const DAY = 86_400_000;

/** Private object storage for archives (R2 in production, in-memory in tests). */
export interface ArchiveStore {
  put(key: string, body: Uint8Array, meta: Record<string, string>): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
}

export interface ArchiveHeader {
  format: typeof FORMAT;
  version: 1;
  table: typeof TABLE;
  batchId: string;
  rowCount: number;
  runIds: string[];
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function pipe(bytes: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
  const stream = source.pipeThrough(t);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
const gzip = (b: Uint8Array) => pipe(b, new CompressionStream('gzip'));
const gunzip = (b: Uint8Array) => pipe(b, new DecompressionStream('gzip'));

/**
 * Parse and check an archive object. `expectedSha256` is the content hash recorded in ops.archive_batches. Throws
 * unless the hash matches, the header is ours and the row count is right. Returns the rows as JSON text.
 */
export async function readArchiveObject(object: Uint8Array, expectedSha256: string) {
  const content = await gunzip(object);
  const sha = await sha256Hex(content);
  if (sha !== expectedSha256) throw new Error(`archive hash mismatch: ${sha} <> ${expectedSha256}`);
  const lines = new TextDecoder().decode(content).split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const header = JSON.parse(lines.shift() ?? 'null') as ArchiveHeader | null;
  if (!header || header.format !== FORMAT || header.version !== 1 || header.table !== TABLE)
    throw new Error('not a solo_answers archive (v1)');
  if (lines.length !== header.rowCount)
    throw new Error(`archive row count mismatch: ${lines.length} <> ${header.rowCount}`);
  for (const l of lines) JSON.parse(l);
  return { header, rows: lines, sha256: sha };
}

/**
 * Put an archived batch's rows back into game.solo_answers (rows already there are left as they are). Returns how
 * many rows were inserted. Use with the batch's content_sha256 from ops.archive_batches.
 */
export async function restoreArchiveObject(sql: AnySql, object: Uint8Array, expectedSha256: string) {
  const { header, rows } = await readArchiveObject(object, expectedSha256);
  if (!rows.length) return { batchId: header.batchId, inserted: 0, rows: 0 };
  const res = await sql`
    INSERT INTO game.solo_answers
    SELECT * FROM jsonb_populate_recordset(NULL::game.solo_answers, ${`[${rows.join(',')}]`}::text::jsonb)
    ON CONFLICT DO NOTHING`;
  return { batchId: header.batchId, inserted: res.count, rows: rows.length };
}

async function tableExists(sql: Sql, name: string) {
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass(${name}) IS NOT NULL AS ok`;
  return !!row?.ok;
}

interface BatchRow {
  batch_id: string;
  run_ids: string[];
  first_finished_at: string;
  attempts: number;
}

/** Choose the next runs to archive, oldest ended first, after the newest batch so far. */
async function nextBatch(sql: Sql, cutoff: Date): Promise<BatchRow | null> {
  const [cur] = await sql<{ last_finished_at: string; last_run_id: string }[]>`
    SELECT last_finished_at::text, last_run_id::text FROM ops.archive_batches WHERE kind = 'solo_answers'
    ORDER BY last_finished_at DESC, last_run_id DESC LIMIT 1`;
  const runs = await sql<{ run_id: string; finished_at: string }[]>`
    SELECT run_id::text, finished_at::text FROM game.solo_runs
    WHERE state IN ('FINISHED', 'CANCELLED') AND finished_at < ${cutoff}
      ${cur ? sql`AND (finished_at, run_id) > (${cur.last_finished_at}::text::timestamptz, ${cur.last_run_id}::uuid)` : sql``}
    ORDER BY finished_at, run_id LIMIT ${ARCHIVE_BATCH_RUNS}`;
  if (!runs.length) return null;
  const batchId = newId();
  const first = runs[0]!;
  const last = runs[runs.length - 1]!;
  await sql`
    INSERT INTO ops.archive_batches (batch_id, kind, run_ids, first_finished_at, last_finished_at, last_run_id)
    VALUES (${batchId}, 'solo_answers', ${runs.map((r) => r.run_id)}::uuid[], ${first.finished_at}::text::timestamptz,
            ${last.finished_at}::text::timestamptz, ${last.run_id}::uuid)`;
  return { batch_id: batchId, run_ids: runs.map((r) => r.run_id), first_finished_at: first.finished_at, attempts: 0 };
}

/** Archive one batch: write, read back, compare, remove. Throws on any mismatch; nothing is removed then. */
async function processBatch(sql: Sql, store: ArchiveStore, b: BatchRow, now: number) {
  const ids = b.run_ids;
  const lines = (
    await sql<{ line: string }[]>`
      SELECT row_to_json(a)::text AS line FROM game.solo_answers a
      WHERE a.run_id = ANY(${ids}::uuid[]) ORDER BY a.run_id, a.question_index`
  ).map((r) => r.line);
  if (!lines.length) {
    // runs with no answer rows (cancelled before the first answer): nothing to store or remove
    await sql`
      UPDATE ops.archive_batches SET status = 'PURGED', row_count = 0, verified_at = ${new Date(now)},
        purged_at = ${new Date(now)}, last_error = NULL
      WHERE batch_id = ${b.batch_id} AND status = 'PENDING'`;
    return 0;
  }
  const header: ArchiveHeader = {
    format: FORMAT,
    version: 1,
    table: TABLE,
    batchId: b.batch_id,
    rowCount: lines.length,
    runIds: ids,
  };
  const content = new TextEncoder().encode(`${JSON.stringify(header)}\n${lines.join('\n')}\n`);
  const sha = await sha256Hex(content);
  const object = await gzip(content);
  const month = b.first_finished_at.slice(0, 7).replace('-', '/');
  const key = `${ARCHIVE_PREFIX}solo_answers/v1/${month}/${b.batch_id}.ndjson.gz`;
  await sql`UPDATE ops.archive_batches SET object_key = ${key}, row_count = ${lines.length}, content_sha256 = ${sha},
              object_bytes = ${object.length} WHERE batch_id = ${b.batch_id}`;
  await store.put(key, object, { sha256: sha, rows: String(lines.length), batch: b.batch_id });

  // read back what storage holds now, not what we sent
  const stored = await store.get(key);
  if (!stored) throw new Error('archive object missing after write');
  const back = await readArchiveObject(stored, sha);
  if (back.header.batchId !== b.batch_id) throw new Error('archive object belongs to another batch');
  const json = `[${back.rows.join(',')}]`;

  return sql.begin(async (tx) => {
    // hold the rows so nothing changes them between the comparison and the delete
    const [live] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM (
        SELECT 1 FROM game.solo_answers WHERE run_id = ANY(${ids}::uuid[]) FOR UPDATE) x`;
    const [diff] = await tx<{ missing: number; extra: number }[]>`
      WITH arch AS (SELECT * FROM jsonb_populate_recordset(NULL::game.solo_answers, ${json}::text::jsonb)),
           cur AS (SELECT * FROM game.solo_answers WHERE run_id = ANY(${ids}::uuid[]))
      SELECT (SELECT count(*) FROM (SELECT * FROM cur EXCEPT ALL SELECT * FROM arch) m)::int AS missing,
             (SELECT count(*) FROM (SELECT * FROM arch EXCEPT ALL SELECT * FROM cur) e)::int AS extra`;
    if (live!.n !== back.rows.length || diff!.missing !== 0 || diff!.extra !== 0)
      throw new Error(
        `archive does not match live rows: live ${live!.n}, archived ${back.rows.length}, missing ${diff!.missing}, extra ${diff!.extra}`,
      );
    const del = await tx`DELETE FROM game.solo_answers WHERE run_id = ANY(${ids}::uuid[])`;
    if (del.count !== back.rows.length) throw new Error(`deleted ${del.count} rows, expected ${back.rows.length}`);
    await tx`
      UPDATE ops.archive_batches SET status = 'PURGED', verified_at = ${new Date(now)}, purged_at = ${new Date(now)},
        last_error = NULL
      WHERE batch_id = ${b.batch_id} AND status = 'PENDING'`;
    return del.count;
  });
}

/**
 * Scheduler step. Skips when migration 0028 is missing, when no archive storage is bound, or while a FAILED batch
 * waits for a person. Resumes an unfinished batch before starting a new one.
 */
export async function archiveSoloAnswers(
  sql: Sql,
  store: ArchiveStore | null | undefined,
  now: number,
  log: (l: 'info' | 'warn' | 'error', m: string, f?: Record<string, unknown>) => void = () => {},
  opts: { maxBatches?: number; budgetMs?: number; clock?: () => number } = {},
) {
  if (!(await tableExists(sql, 'ops.archive_batches'))) return { skipped: 'migration' as const };
  if (!store) return { skipped: 'no_store' as const };
  const [failed] = await sql<{ batch_id: string }[]>`
    SELECT batch_id::text FROM ops.archive_batches WHERE kind = 'solo_answers' AND status = 'FAILED' LIMIT 1`;
  if (failed) {
    log('warn', 'answer archive paused: a batch failed verification', { batchId: failed.batch_id });
    return { skipped: 'failed_batch' as const, batchId: failed.batch_id };
  }
  const cutoff = new Date(now - ANSWER_ARCHIVE_DAYS * DAY);
  const clock = opts.clock ?? Date.now;
  const t0 = clock();
  let batches = 0;
  let rows = 0;
  let errors = 0;
  while (batches < (opts.maxBatches ?? ARCHIVE_MAX_BATCHES) && clock() - t0 < (opts.budgetMs ?? ARCHIVE_BUDGET_MS)) {
    const [open] = await sql<BatchRow[]>`
      SELECT batch_id::text, run_ids::text[] AS run_ids, first_finished_at::text, attempts FROM ops.archive_batches
      WHERE kind = 'solo_answers' AND status = 'PENDING' ORDER BY created_at LIMIT 1`;
    const b = open ?? (await nextBatch(sql, cutoff));
    if (!b) break;
    batches++;
    try {
      rows += await processBatch(sql, store, b, now);
    } catch (e) {
      errors++;
      const message = (e as Error).message.slice(0, 500);
      const attempts = b.attempts + 1;
      const status = attempts >= ARCHIVE_MAX_ATTEMPTS ? 'FAILED' : 'PENDING';
      await sql`UPDATE ops.archive_batches SET attempts = ${attempts}, last_error = ${message}, status = ${status}
                WHERE batch_id = ${b.batch_id} AND status = 'PENDING'`;
      log(status === 'FAILED' ? 'error' : 'warn', 'answer archive batch failed', {
        batchId: b.batch_id,
        attempts,
        message,
      });
      break;
    }
  }
  return { batches, rows, errors };
}
