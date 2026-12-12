/**
 * Local before/after measurements for the solo question plan lifecycle (DBL-02, migration 0029, docs/adr/0022).
 * Runs only against a local PostgreSQL database that already holds load-test data at migration 0029; it refuses any
 * other host. Nothing here touches Cloudflare, Supabase or any shared database.
 *
 *   PLAN_BENCH_URL=postgres://postgres:postgres@127.0.0.1:54329/<db> pnpm --filter @ka/api bench:plans
 *
 * It measures, on that database's own plan rows:
 *   1. bytes per plan row and WAL per insert for the old layout (question_id, difficulty, category and nonce copied
 *      into every row) and the new one (those columns left null), using two scratch copies of the table;
 *   2. one full purge pass with purgeSoloRuns(): rows removed, time, WAL, and the table size before and after
 *      VACUUM. The clock is set 8 days after the newest settlement so every settled run is past the 7-day window.
 * The scratch tables are dropped at the end. The purge really deletes plan rows in that database, so use a copy.
 */
import { connect } from '@ka/db';
import { purgeSoloRuns } from '../src/jobs/lifecycle';
import { buildFacts } from '../src/services/analytics';

const url = process.env.PLAN_BENCH_URL;
if (!url || !/@(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) {
  console.error('Set PLAN_BENCH_URL to a local database (127.0.0.1 or localhost) that holds a copy of load-test data.');
  process.exit(1);
}
const sql = connect({ url, max: 2 });
const DAY = 86_400_000;

async function lsn(): Promise<string> {
  const [r] = await sql<{ l: string }[]>`SELECT pg_current_wal_lsn()::text AS l`;
  return r!.l;
}
async function walSince(from: string): Promise<number> {
  const [r] = await sql<{ b: string }[]>`SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), ${from}::pg_lsn)::bigint AS b`;
  return Number(r!.b);
}
async function size(rel: string) {
  const [r] = await sql<{ heap: string; idx: string; total: string; n: string; avg: string | null }[]>`
    SELECT pg_relation_size(${rel}::regclass) AS heap, pg_indexes_size(${rel}::regclass) AS idx,
           pg_total_relation_size(${rel}::regclass) AS total,
           (SELECT count(*) FROM ${sql(rel.split('.')[0]!)}.${sql(rel.split('.')[1]!)}) AS n,
           (SELECT round(avg(pg_column_size(x.*))) FROM ${sql(rel.split('.')[0]!)}.${sql(rel.split('.')[1]!)} x) AS avg`;
  return {
    heap: Number(r!.heap),
    idx: Number(r!.idx),
    total: Number(r!.total),
    rows: Number(r!.n),
    avgRow: Number(r!.avg ?? 0),
  };
}

const out: Record<string, unknown> = {};
try {
  const [mig] = await sql<{ name: string }[]>`SELECT max(name) AS name FROM public.schema_migrations`;
  if (!mig?.name.startsWith('0029')) throw new Error(`database is at ${mig?.name}; apply migration 0029 first`);

  // 1. Layout: the same rows, written twice into scratch copies of the table.
  for (const layout of ['old', 'new'] as const) {
    const t = `bench_plan_${layout}`;
    await sql`DROP TABLE IF EXISTS game.${sql(t)}`;
    await sql`CREATE TABLE game.${sql(t)} (LIKE game.solo_question_plan INCLUDING DEFAULTS INCLUDING INDEXES)`;
    await sql`CHECKPOINT`;
    const from = await lsn();
    const t0 = performance.now();
    if (layout === 'old') {
      await sql`
        INSERT INTO game.${sql(t)} (run_id, question_index, variant_id, question_id, fact_family_id, difficulty, category,
                                    option_order, limit_ms, opened_at, deadline_at, nonce, fallback_reason)
        SELECT q.run_id, q.question_index, q.variant_id, qv.question_id, qv.fact_family_id, v.difficulty,
               qv.primary_category, q.option_order, q.limit_ms, q.opened_at, q.deadline_at,
               CASE WHEN q.opened_at IS NOT NULL THEN gen_random_uuid()::text END, q.fallback_reason
        FROM game.solo_question_plan q
        JOIN content.answer_variants v ON v.variant_id = q.variant_id
        JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id`;
    } else {
      await sql`
        INSERT INTO game.${sql(t)} (run_id, question_index, variant_id, fact_family_id, option_order, limit_ms,
                                    opened_at, deadline_at, fallback_reason)
        SELECT q.run_id, q.question_index, q.variant_id, qv.fact_family_id, q.option_order, q.limit_ms, q.opened_at,
               q.deadline_at, q.fallback_reason
        FROM game.solo_question_plan q
        JOIN content.answer_variants v ON v.variant_id = q.variant_id
        JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id`;
    }
    const ms = performance.now() - t0;
    const wal = await walSince(from);
    await sql`VACUUM ANALYZE game.${sql(t)}`;
    const s = await size(`game.${t}`);
    out[`layout_${layout}`] = {
      rows: s.rows,
      avgRowBytes: s.avgRow,
      heapBytes: s.heap,
      indexBytes: s.idx,
      totalBytesPerRow: Math.round(s.total / s.rows),
      insertWalBytes: wal,
      insertWalBytesPerRow: Math.round(wal / s.rows),
      insertMs: Math.round(ms),
    };
    await sql`DROP TABLE game.${sql(t)}`;
  }

  // 2. One full purge pass.
  const [newest] = await sql<{ t: Date | null }[]>`
    SELECT max(coalesce(settled_at, finished_at)) AS t FROM game.solo_runs WHERE state IN ('FINISHED', 'CANCELLED')`;
  if (!newest?.t) throw new Error('no finished runs to measure');
  const now = newest.t.getTime() + 8 * DAY;
  // TOPIC runs keep their plan until the analytics projection has their facts; project them first, as the job would.
  const topic = await sql<{ run_id: string }[]>`
    SELECT r.run_id FROM game.solo_runs r
    WHERE r.mode = 'TOPIC' AND r.state IN ('FINISHED', 'CANCELLED')
      AND NOT EXISTS (SELECT 1 FROM analytics.topic_runs t WHERE t.run_id = r.run_id)`;
  if (topic.length)
    await buildFacts(
      sql,
      topic.map((r) => r.run_id),
    );
  await sql`VACUUM ANALYZE game.solo_question_plan`;
  const before = await size('game.solo_question_plan');
  await sql`CHECKPOINT`;
  const from = await lsn();
  const t0 = performance.now();
  const passes = [];
  for (let i = 0; i < 20; i++) {
    const r = await purgeSoloRuns(sql, now, { budgetMs: 60_000, maxPages: 100 });
    passes.push(r);
    if (r.runsSeen === 0 || (r.planRowsRemoved === 0 && i > 0)) break;
  }
  const purgeMs = performance.now() - t0;
  const purgeWal = await walSince(from);
  await sql`VACUUM ANALYZE game.solo_question_plan`;
  const after = await size('game.solo_question_plan');
  const [left] = await sql<{ active: string; recent: string }[]>`
    SELECT count(*) FILTER (WHERE r.state NOT IN ('FINISHED', 'CANCELLED')) AS active,
           count(*) FILTER (WHERE r.state IN ('FINISHED', 'CANCELLED')) AS recent
    FROM (SELECT DISTINCT run_id FROM game.solo_question_plan) p JOIN game.solo_runs r USING (run_id)`;
  out.purge = {
    clock: new Date(now).toISOString(),
    topicRunsProjectedFirst: topic.length,
    before,
    after,
    rowsRemoved: passes.reduce((a, r) => a + r.planRowsRemoved, 0),
    runsPurged: passes.reduce((a, r) => a + r.runsPurged, 0),
    calls: passes.length,
    ms: Math.round(purgeMs),
    walBytes: purgeWal,
    walBytesPerRowRemoved: Math.round(
      purgeWal /
        Math.max(
          1,
          passes.reduce((a, r) => a + r.planRowsRemoved, 0),
        ),
    ),
    runsLeft: { unfinished: Number(left!.active), finishedButKept: Number(left!.recent) },
    passes,
  };
  console.log(JSON.stringify(out, null, 2));
} finally {
  await sql.end();
}
