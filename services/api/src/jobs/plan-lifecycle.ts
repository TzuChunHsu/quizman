/**
 * Bounded lifecycle of solo question plans (DBL-02, Owner decision 2026-12-12, docs/adr/0022-bounded-solo-plan-lifecycle.md).
 *
 * A run's full plan (game.solo_question_plan: which variant, option order, time limit, open/deadline times, nonce) is
 * needed while the run is played or can reconnect, until settlement and the analytics projection are done, and for a
 * short support window after that. Then it is deleted, not archived: the player's results live in game.solo_runs
 * (score, stars, stored settlement), game.player_stats, game.personal_bests and leaderboards, and topic analytics keep
 * their own per-question facts (analytics.topic_answers).
 *
 * A run's plan is deleted only when all of these hold:
 *  - the run is FINISHED with settlement stored (settled_at), or CANCELLED (cancel refunds and never settles);
 *  - settlement (or the cancel) is more than PLAN_RETENTION_DAYS old;
 *  - for a TOPIC run, its analytics fact row exists (built in the same transaction as its per-question facts);
 *  - no active row in ops.data_holds names the run or its player;
 *  - no player report (context_id) or support request (context_ids) has named the run in the last
 *    DISPUTE_HOLD_DAYS days.
 *
 * The job walks the plan table's run ids from a cursor in ops.job_cursors (like the exposure walk), so held runs and
 * runs whose analytics are late are simply looked at again on the next lap. Until migration 0029 is applied
 * (ops.data_holds is missing) it does nothing.
 */
import type { Sql } from '@ka/db';

const DAY = 86_400_000;
/** Settled plans are kept this long for support and ordinary debugging (Owner: at most 7 days). */
export const PLAN_RETENTION_DAYS = 7;
/** A report or support request that names a run keeps the run's plan this long. */
export const DISPUTE_HOLD_DAYS = 90;
/** Runs looked at per page, pages per tick, plan rows per DELETE, and the job's share of a tick. */
export const PLAN_PAGE_RUNS = 1000;
const PLAN_MAX_PAGES = 10;
const PLAN_DELETE_ROWS = 5000;
const PLAN_BUDGET_MS = 6000;
const CURSOR = 'purge.solo_plans';
const FIRST_UUID = '00000000-0000-0000-0000-000000000000';

export async function planLifecycleAvailable(sql: Sql): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regclass('ops.data_holds') IS NOT NULL AND to_regclass('ops.job_cursors') IS NOT NULL AS ok`;
  return !!row?.ok;
}

export interface PlanPurgeResult {
  applied: boolean;
  runsSeen: number;
  runsPurged: number;
  rowsRemoved: number;
  held: number;
  waitingForAnalytics: number;
  pages: number;
}

export async function purgeSoloPlans(
  sql: Sql,
  now: number,
  opts: {
    pageRuns?: number;
    maxPages?: number;
    budgetMs?: number;
    retentionDays?: number;
    clock?: () => number;
  } = {},
): Promise<PlanPurgeResult> {
  const out: PlanPurgeResult = {
    applied: false,
    runsSeen: 0,
    runsPurged: 0,
    rowsRemoved: 0,
    held: 0,
    waitingForAnalytics: 0,
    pages: 0,
  };
  if (!(await planLifecycleAvailable(sql))) return out;
  out.applied = true;
  const pageRuns = opts.pageRuns ?? PLAN_PAGE_RUNS;
  const clock = opts.clock ?? Date.now;
  const t0 = clock();
  const cutoff = new Date(now - (opts.retentionDays ?? PLAN_RETENTION_DAYS) * DAY);
  const disputeFrom = new Date(now - DISPUTE_HOLD_DAYS * DAY);
  const [cur] = await sql<{ position: string }[]>`SELECT position FROM ops.job_cursors WHERE name = ${CURSOR}`;
  const start = cur?.position ?? FIRST_UUID;
  let from = start;
  // at most one lap per call: after wrapping to the start of the table, stop at the position the call began from
  let wrapped = false;
  let lapDone = false;
  while (out.pages < (opts.maxPages ?? PLAN_MAX_PAGES) && clock() - t0 < (opts.budgetMs ?? PLAN_BUDGET_MS)) {
    // next pageRuns distinct runs after the cursor, by skipping through the plan's (run_id, question_index) key
    const runs = await sql<{ run_id: string }[]>`
      WITH RECURSIVE u(run_id, n) AS (
        (SELECT run_id, 1 FROM game.solo_question_plan WHERE run_id > ${from}::uuid ORDER BY run_id LIMIT 1)
        UNION ALL
        SELECT (SELECT x.run_id FROM game.solo_question_plan x WHERE x.run_id > u.run_id ORDER BY x.run_id LIMIT 1),
               n + 1
        FROM u WHERE u.run_id IS NOT NULL AND n < ${pageRuns})
      SELECT run_id::text FROM u WHERE run_id IS NOT NULL`;
    out.pages++;
    if (!runs.length) {
      from = FIRST_UUID;
      if (wrapped || start === FIRST_UUID) break;
      wrapped = true;
      continue;
    }
    let ids = runs.map((r) => r.run_id);
    if (wrapped) {
      const past = ids.findIndex((id) => id > start);
      if (past >= 0) {
        ids = ids.slice(0, past);
        lapDone = true;
      }
      if (!ids.length) break;
    }
    out.runsSeen += ids.length;
    const verdicts = await sql<{ run_id: string; verdict: 'PURGE' | 'HELD' | 'ANALYTICS' | 'KEEP' }[]>`
      SELECT r.run_id::text,
        CASE
          WHEN NOT (r.state = 'CANCELLED' OR (r.state = 'FINISHED' AND r.settled_at IS NOT NULL))
            OR COALESCE(r.settled_at, r.finished_at) IS NULL
            OR COALESCE(r.settled_at, r.finished_at) >= ${cutoff} THEN 'KEEP'
          WHEN EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                         AND ((h.subject_type = 'SOLO_RUN' AND h.subject_id = r.run_id)
                           OR (h.subject_type = 'USER' AND h.subject_id = r.user_id)))
            OR EXISTS (SELECT 1 FROM game.reports g WHERE g.context_id = r.run_id AND g.created_at > ${disputeFrom}
                         AND g.status IN ('OPEN', 'TRIAGED'))
            OR EXISTS (SELECT 1 FROM ops.support_requests s WHERE s.user_id = r.user_id
                         AND s.created_at > ${disputeFrom} AND r.run_id::text = ANY(s.context_ids)) THEN 'HELD'
          WHEN r.mode = 'TOPIC' AND NOT EXISTS (SELECT 1 FROM analytics.topic_runs f WHERE f.run_id = r.run_id)
            THEN 'ANALYTICS'
          ELSE 'PURGE'
        END AS verdict
      FROM game.solo_runs r WHERE r.run_id = ANY(${ids}::uuid[])`;
    const purge = verdicts.filter((v) => v.verdict === 'PURGE').map((v) => v.run_id);
    out.held += verdicts.filter((v) => v.verdict === 'HELD').length;
    out.waitingForAnalytics += verdicts.filter((v) => v.verdict === 'ANALYTICS').length;
    if (purge.length) {
      // short statements of at most PLAN_DELETE_ROWS rows each; an ended, settled run's plan no longer changes
      let removed = 0;
      for (;;) {
        const res = await sql`
          DELETE FROM game.solo_question_plan WHERE ctid = ANY(ARRAY(
            SELECT ctid FROM game.solo_question_plan WHERE run_id = ANY(${purge}::uuid[]) LIMIT ${PLAN_DELETE_ROWS}))`;
        removed += res.count;
        if (res.count < PLAN_DELETE_ROWS) break;
      }
      out.rowsRemoved += removed;
      out.runsPurged += purge.length;
    }
    from = ids[ids.length - 1]!;
    if (lapDone) break;
    if (runs.length < pageRuns) {
      from = FIRST_UUID;
      if (wrapped || start === FIRST_UUID) break;
      wrapped = true;
    }
  }
  await sql`
    INSERT INTO ops.job_cursors (name, position, updated_at) VALUES (${CURSOR}, ${from}, ${new Date(now)})
    ON CONFLICT (name) DO UPDATE SET position = EXCLUDED.position, updated_at = EXCLUDED.updated_at`;
  return out;
}
