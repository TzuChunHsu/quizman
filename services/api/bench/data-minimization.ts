/**
 * Local before/after measurement of the data-minimization cleanups (migration 0030, Owner 2026-12-12 §13,
 * docs/DATA_RETENTION_POLICY.md). Runs only against a local PostgreSQL database holding a COPY of load-test data at
 * migration 0030; it refuses any other host. Nothing here touches Cloudflare, Supabase or any shared database.
 *
 *   MINIMIZE_BENCH_URL=postgres://postgres@127.0.0.1:54329/<copy> pnpm --filter @ka/api bench:minimize
 *
 * The clock is set 45 days after the newest settlement, so every window of 30 days or less has passed for the whole
 * data set (activity lock events, 90 days, are not reached). Topic runs are projected first, as the analytics job
 * would, and a CMS consumer that acknowledged every projection row is registered, so the outbox rule can apply.
 * Each cleanup then runs until it removes nothing more. The script prints rows, bytes (table + indexes + TOAST, after
 * VACUUM) and WAL per table before and after. The cleanups really delete rows in that database, so use a copy.
 *
 * These are local measurements on load-test data, not production numbers.
 */
import { connect } from '@ka/db';
import { pruneLifecycle, purgeMatchPlans, purgeSoloRuns } from '../src/jobs/lifecycle';
import { buildFacts, purgeTopicAnswers } from '../src/services/analytics';

const url = process.env.MINIMIZE_BENCH_URL;
if (!url || !/@(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) {
  console.error(
    'Set MINIMIZE_BENCH_URL to a local database (127.0.0.1 or localhost) holding a copy of load-test data.',
  );
  process.exit(1);
}
const sql = connect({ url, max: 2 });
const DAY = 86_400_000;
const TABLES = [
  'game.solo_answers',
  'game.solo_question_plan',
  'game.solo_runs',
  'game.match_plans',
  'game.rooms',
  'game.stat_events',
  'game.activity_lock_events',
  'economy.entry_quotes',
  'economy.price_quotes',
  'economy.credit_exchange_quotes',
  'economy.daily_counters',
  'ops.projection_outbox',
  'analytics.topic_answers',
  'analytics.question_daily',
];

async function measure() {
  // bytes: the files on disk (VACUUM does not shrink them; freed space is reused by later writes)
  // live: the bytes of the rows themselves, which is what keeps growing or stops growing
  const out: Record<string, { rows: number; bytes: number; live: number }> = {};
  for (const t of TABLES) {
    const [s, n] = t.split('.') as [string, string];
    const [r] = await sql<{ rows: string; bytes: string; live: string }[]>`
      SELECT count(*)::text AS rows, pg_total_relation_size(${t}::regclass)::text AS bytes,
             COALESCE(sum(pg_column_size(x.*)), 0)::text AS live
      FROM ${sql(s)}.${sql(n)} x`;
    out[t] = { rows: Number(r!.rows), bytes: Number(r!.bytes), live: Number(r!.live) };
  }
  return out;
}
async function lsn() {
  const [r] = await sql<{ l: string }[]>`SELECT pg_current_wal_lsn()::text AS l`;
  return r!.l;
}
async function walSince(from: string) {
  const [r] = await sql<{ b: string }[]>`SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), ${from}::pg_lsn)::text AS b`;
  return Number(r!.b);
}
async function vacuum() {
  for (const t of TABLES) await sql.unsafe(`VACUUM ANALYZE ${t}`);
}

try {
  const [mig] = await sql<{ name: string }[]>`SELECT max(name) AS name FROM public.schema_migrations`;
  if (!mig || mig.name < '0030') throw new Error(`database is at ${mig?.name}; apply migration 0030 first`);
  const [newest] = await sql<{ t: Date | null }[]>`
    SELECT max(coalesce(settled_at, finished_at)) AS t FROM game.solo_runs WHERE state IN ('FINISHED', 'CANCELLED')`;
  if (!newest?.t) throw new Error('no finished runs to measure');
  const now = newest.t.getTime() + 45 * DAY;

  const topic = await sql<{ run_id: string }[]>`
    SELECT r.run_id FROM game.solo_runs r
    WHERE r.mode = 'TOPIC' AND r.state IN ('FINISHED', 'CANCELLED')
      AND NOT EXISTS (SELECT 1 FROM analytics.topic_runs t WHERE t.run_id = r.run_id)`;
  for (let i = 0; i < topic.length; i += 500)
    await buildFacts(
      sql,
      topic.slice(i, i + 500).map((r) => r.run_id),
    );
  await sql`
    INSERT INTO ops.projection_consumers (consumer, acked_cursor)
    SELECT 'bench', COALESCE(max(cursor), 0) FROM ops.projection_outbox
    ON CONFLICT (consumer) DO UPDATE SET acked_cursor = EXCLUDED.acked_cursor`;
  await vacuum();
  const before = await measure();

  await sql`CHECKPOINT`;
  const from = await lsn();
  const t0 = performance.now();
  const totals = { soloRuns: 0, soloPlanRows: 0, soloAnswerRows: 0, compacted: 0, matchPlans: 0, detailRows: 0 };
  for (let i = 0; i < 50; i++) {
    const r = await purgeSoloRuns(sql, now, { budgetMs: 60_000, maxPages: 100 });
    totals.soloRuns += r.runsPurged;
    totals.soloPlanRows += r.planRowsRemoved;
    totals.soloAnswerRows += r.answerRowsRemoved;
    totals.compacted += r.runsCompacted;
    if (r.runsPurged === 0) break;
  }
  for (let i = 0; i < 50; i++) {
    const r = await purgeMatchPlans(sql, now);
    totals.matchPlans += r.removed;
    if (r.removed === 0) break;
  }
  const prune: Record<string, number> = {};
  for (let i = 0; i < 50; i++) {
    const r = (await pruneLifecycle(sql, now)) as Record<string, unknown>;
    let moved = 0;
    for (const [k, v] of Object.entries(r))
      if (typeof v === 'number') {
        prune[k] = (prune[k] ?? 0) + v;
        moved += v;
      }
    if (moved === 0) break;
  }
  for (let i = 0; i < 200; i++) {
    const r = await purgeTopicAnswers(sql, now);
    if (r.removed === undefined) break;
    totals.detailRows += r.removed;
    if (r.removed === 0 && r.daysAggregated === 0) break;
  }
  const ms = Math.round(performance.now() - t0);
  const wal = await walSince(from);
  await vacuum();
  const after = await measure();

  const rows = TABLES.map((t) => ({
    table: t,
    rowsBefore: before[t]!.rows,
    rowsAfter: after[t]!.rows,
    liveKbBefore: Math.round(before[t]!.live / 1024),
    liveKbAfter: Math.round(after[t]!.live / 1024),
    fileKbBefore: Math.round(before[t]!.bytes / 1024),
    fileKbAfter: Math.round(after[t]!.bytes / 1024),
  }));
  const sum = (k: 'liveKbBefore' | 'liveKbAfter' | 'fileKbBefore' | 'fileKbAfter') =>
    rows.reduce((a, r) => a + r[k], 0);
  console.log(
    JSON.stringify(
      {
        clock: new Date(now).toISOString(),
        tables: rows,
        liveKbBefore: sum('liveKbBefore'),
        liveKbAfter: sum('liveKbAfter'),
        fileKbBefore: sum('fileKbBefore'),
        fileKbAfter: sum('fileKbAfter'),
        removed: { ...totals, ...prune },
        cleanupMs: ms,
        walBytes: wal,
      },
      null,
      2,
    ),
  );
} finally {
  await sql.end();
}
