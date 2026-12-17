/**
 * Data lifecycle (Owner decisions 2026-12-12, DBL-02..DBL-07; docs/DATA_RETENTION_POLICY.md,
 * docs/adr/0022-bounded-solo-plan-lifecycle.md). Data with no lasting value is deleted once its purpose is done. It is
 * not archived.
 *
 * Solo runs (purgeSoloRuns): a run's question plan (game.solo_question_plan) and its answer detail (game.solo_answers)
 * are deleted together when all of these hold:
 *  - the run is FINISHED with settlement stored (settled_at), or CANCELLED with its entry refunded. Settlement saves
 *    the score, rewards, achievements and milestones, personal bests (which leaderboards read) and player statistics
 *    in one transaction, so settled_at means all of them are done;
 *  - settlement (or the cancel) is more than RUN_DETAIL_RETENTION_DAYS old;
 *  - for a TOPIC run, its analytics facts exist (analytics.topic_runs and analytics.topic_answers are written in one
 *    transaction; the per-question daily aggregate is built from topic_answers, which stays 30 days);
 *  - nothing disputes it: no active hold on the run or its player (ops.data_holds), no OPEN or TRIAGED report that
 *    names it, and no support request that names it and is not RESOLVED, CLOSED or REJECTED. An open dispute protects
 *    the run for as long as it is open, however old it is.
 * Results stay: game.solo_runs (score, stars, settlement, the final engine counters), player_stats, personal_bests,
 * topic_progress, rewards, ledgers, analytics.topic_runs and the aggregates.
 *
 * Match plans (purgeMatchPlans): deleted 7 days after settlement, or 14 days after the plan was made if the match never
 * settled (no settlement can arrive that late: the room retries for minutes), unless a hold, open report or open
 * support request names the match or a hold names one of its players.
 *
 * Races: a purge transaction takes the exclusive purge lock, locks the runs it will delete (SKIP LOCKED, so a run that
 * is being settled or played is skipped) and re-checks every condition after both locks are held. Reports, support
 * requests and holds take the same lock in shared mode when they are written (migration 0030 triggers), so one filed
 * while the purge decides is always seen by the re-check.
 *
 * Everything else with a fixed end is pruned by pruneLifecycle(). The database enforces those ends too: the runtime
 * role may delete only rows that reached them (RESTRICTIVE policies in migration 0030).
 *
 * Every job is bounded (rows per statement, statements per tick, a time budget) so a backlog drains over several ticks
 * and never becomes one long transaction. Nothing runs until migration 0030 is applied.
 */
import type { AnySql, Sql } from '@ka/db';
import { loadActiveConfig } from '../services/config-provider';
import {
  cleanupRoleAvailable,
  deletedSupplyCleanupAvailable,
  minimizationV2Available,
  retentionV3Available,
  supportRequestsKnownPresent,
  supportRequestsPresent,
} from '../services/schema-caps';

const DAY = 86_400_000;
/** Settled solo detail (plan and answers) is kept this long for support and debugging (Owner: 7 days). */
export const RUN_DETAIL_RETENTION_DAYS = 7;
/** @deprecated name used by DBL-02; the plan and the answers now share one retention. */
export const PLAN_RETENTION_DAYS = RUN_DETAIL_RETENTION_DAYS;
export const MATCH_PLAN_RETENTION_DAYS = 7;
export const UNSETTLED_MATCH_PLAN_DAYS = 14;
/** @deprecated LEGACY_RETENTION.closedRoomDays; Retention V3 uses 7. */
export const CLOSED_ROOM_RETENTION_DAYS = 30;
/** Unused quotes are deleted this long after they expire (P0-11: 24 hours; 7 days before migration 0031). */
export const QUOTE_RETENTION_HOURS = 24;
/** @deprecated DBL-05's 7-day value, still used until migration 0031 is applied. */
export const QUOTE_RETENTION_DAYS = 7;
export const STAT_EVENT_RETENTION_DAYS = 30;
export const ACTIVITY_EVENT_RETENTION_DAYS = 90;
export const OUTBOX_ACKED_RETENTION_DAYS = 14;
/** Rewarded-ad sessions (economy.ad_sessions, 0033) are deleted after 90 days through the 0034 cleanup function. */
export const AD_SESSION_RETENTION_DAYS = 90;
/** Support request statuses that end a dispute; any other status (OPEN by default) keeps protecting. */
export const CLOSED_SUPPORT_STATUSES = ['RESOLVED', 'CLOSED', 'REJECTED'];
export const OPEN_REPORT_STATUSES = ['OPEN', 'TRIAGED'];

/**
 * History and detail windows. LEGACY is what runs today (P0-04 and DBL-*). V3 is the Owner's 2026-12-12 approval
 * (issue #15, DBL-15): solo history 14 days, ranked 14 days and friend rooms 7 days with one 20-match limit shared by
 * ranked and friend rooms, closed rooms 7 days, topic answer detail 14 days, exposure rows at most 30 days.
 *
 * Visible history and deletion use the same rule, in this order: a row is kept for a player only if it is among
 * their newest `keep` rows (counted over rows of every age and, for matches, of both kinds) AND it is inside its own
 * age window. Deletion additionally needs the 7-day settlement floor, no detail, no hold or open case, and (for a
 * match) that no participant keeps it.
 */
export interface RetentionPolicy {
  version: 'LEGACY' | 'V3';
  keep: number;
  soloMaxDays: number;
  rankedMaxDays: number;
  roomMaxDays: number;
  closedRoomDays: number;
  analyticsDetailDays: number;
  exposureMaxDays: number;
}
export const LEGACY_RETENTION: RetentionPolicy = {
  version: 'LEGACY',
  keep: 20,
  soloMaxDays: 30,
  rankedMaxDays: 30,
  roomMaxDays: 30,
  closedRoomDays: 30,
  analyticsDetailDays: 30,
  exposureMaxDays: 90,
};
export const RETENTION_V3: RetentionPolicy = {
  version: 'V3',
  keep: 20,
  soloMaxDays: 14,
  rankedMaxDays: 14,
  roomMaxDays: 7,
  closedRoomDays: 7,
  analyticsDetailDays: 14,
  exposureMaxDays: 30,
};

/**
 * The policy in force: V3 only when the active release sets flags.retentionV3 (a runtime kill switch can turn it off)
 * AND migration 0038 is applied; otherwise LEGACY. Any failure to read either falls back to LEGACY, the longer windows.
 */
export async function activeRetention(sql: AnySql, now: number): Promise<RetentionPolicy> {
  try {
    const { config } = await loadActiveConfig(sql, now);
    if (!config.flags.retentionV3) return LEGACY_RETENTION;
    return (await retentionV3Available(sql)) ? RETENTION_V3 : LEGACY_RETENTION;
  } catch {
    return LEGACY_RETENTION;
  }
}

/** SQL over game.matches aliased `m`: the oldest ended_at a match of its kind may have to stay in history. */
export function matchSince(sql: AnySql, p: RetentionPolicy, now: number, alias = 'm') {
  const ranked = new Date(now - p.rankedMaxDays * DAY);
  const room = new Date(now - p.roomMaxDays * DAY);
  if (p.rankedMaxDays === p.roomMaxDays) return sql`${ranked}::timestamptz`;
  return sql`(CASE WHEN ${sql(alias)}.kind = 'ROOM' THEN ${room}::timestamptz ELSE ${ranked}::timestamptz END)`;
}

/** Runs looked at per page, pages per tick, runs per delete transaction, and the job's share of a tick. */
export const RUN_PAGE = 1000;
const RUN_MAX_PAGES = 10;
const RUN_TX_CHUNK = 100;
const RUN_BUDGET_MS = 6000;
const PRUNE_ROWS = 5000;
const PRUNE_MAX_BATCHES = 10;
const CURSOR = 'purge.solo_plans';
const FIRST_UUID = '00000000-0000-0000-0000-000000000000';

/** Lock key shared with the dispute triggers of migration 0030. */
const purgeLock = (sql: AnySql) => sql`hashtextextended('ka.lifecycle.purge', 0)`;
type Frag = ReturnType<AnySql>;

export async function lifecycleAvailable(sql: AnySql): Promise<boolean> {
  // every purge starts here: refresh whether the old ticket table still exists before building dispute checks
  await supportRequestsPresent(sql);
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regclass('ops.projection_consumers') IS NOT NULL AND to_regclass('ops.data_holds') IS NOT NULL
      AND to_regclass('ops.job_cursors') IS NOT NULL AS ok`;
  return !!row?.ok;
}

/** SQL: something open disputes `subject` (a run or match id), or a hold names it or one of `users`. */
function disputed(sql: AnySql, kind: 'SOLO_RUN' | 'MATCH', subject: Frag, users: Frag) {
  return sql`(
    EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
              AND ((h.subject_type = ${kind} AND h.subject_id = ${subject})
                OR (h.subject_type = 'USER' AND h.subject_id = ANY(${users}))))
    OR EXISTS (SELECT 1 FROM game.reports g WHERE g.context_id = ${subject}
                 AND g.status = ANY(${OPEN_REPORT_STATUSES}::text[]))
    ${
      supportRequestsKnownPresent()
        ? sql`OR EXISTS (SELECT 1 FROM ops.support_requests s WHERE s.context_ids @> ARRAY[${subject}::text]
                 AND s.status <> ALL(${CLOSED_SUPPORT_STATUSES}::text[]))`
        : sql``
    })`;
}

/**
 * SQL over game.solo_runs aliased r: a topic run is in the analytics, because its fact exists or, from migration 0032,
 * its Taipei day is before the detail horizon (counted into the per-player rows and counters, its facts deleted).
 */
function topicCounted(sql: AnySql) {
  return sql`(r.mode <> 'TOPIC' OR EXISTS (SELECT 1 FROM analytics.topic_runs f WHERE f.run_id = r.run_id)
    OR (to_regclass('analytics.topic_player_daily') IS NOT NULL
        AND (r.started_at AT TIME ZONE 'Asia/Taipei')::date < COALESCE(
          (SELECT (j.last_result->>'horizon')::date FROM analytics.job_state j WHERE j.name = 'topic_answers_detail'),
          DATE '1970-01-01')))`;
}

/** SQL over game.solo_runs aliased r: the run's detail may be deleted now. */
function runPurgeable(sql: AnySql, cutoff: Date) {
  return sql`
    (r.state = 'CANCELLED' OR (r.state = 'FINISHED' AND r.settled_at IS NOT NULL))
    AND COALESCE(r.settled_at, r.finished_at) < ${cutoff}
    AND NOT EXISTS (SELECT 1 FROM economy.entry_spends s WHERE s.run_id = r.run_id AND r.state = 'CANCELLED'
                      AND s.refunded_at IS NULL AND s.free_spent + s.reserve_spent > 0)
    AND NOT ${disputed(sql, 'SOLO_RUN', sql`r.run_id`, sql`ARRAY[r.user_id]`)}
    AND ${topicCounted(sql)}`;
}

const isLockTimeout = (e: unknown) => (e as { code?: string })?.code === '55P03';

export interface RunPurgeResult {
  applied: boolean;
  runsSeen: number;
  runsPurged: number;
  planRowsRemoved: number;
  answerRowsRemoved: number;
  /** ended classic runs whose in-play engine state was dropped */
  runsCompacted: number;
  /** kept past the window by a hold, an open report or an open support request */
  held: number;
  waitingForAnalytics: number;
  waitingForRefund: number;
  /** skipped because the run was locked (being played or settled) or the purge lock timed out */
  busy: number;
  pages: number;
}

/** Classic engine-state keys only needed while a run is being played (services/api/src/services/solo.ts runDto and
 * settle read none of them). */
export const ENDED_ENGINE_KEYS = ['segment', 'levelMultTenths', 'pendingLevelClear'];

/** Deletes the plan and answers of runs that are still purgeable once both locks are held. */
async function purgeRunChunk(sql: Sql, ids: string[], cutoff: Date) {
  return sql.begin(async (tx) => {
    await tx`SET LOCAL lock_timeout = '2s'`;
    await tx`SELECT pg_advisory_xact_lock(${purgeLock(tx)})`;
    const ok = (
      await tx<{ run_id: string }[]>`
        SELECT r.run_id::text FROM game.solo_runs r
        WHERE r.run_id = ANY(${ids}::uuid[]) AND ${runPurgeable(tx, cutoff)}
        FOR UPDATE OF r SKIP LOCKED`
    ).map((r) => r.run_id);
    if (!ok.length) return { runs: 0, plan: 0, answers: 0, compacted: 0 };
    const plan = await tx`DELETE FROM game.solo_question_plan WHERE run_id = ANY(${ok}::uuid[])`;
    const answers = await tx`DELETE FROM game.solo_answers WHERE run_id = ANY(${ok}::uuid[])`;
    // COMPACT (§9): an ended classic run keeps what its history, stats and personal bests read; the in-play parts of
    // its engine state (current segment, per-level multipliers, a pending level clear) have no use once settled
    const compacted = await tx`
      UPDATE game.solo_runs SET engine_state = engine_state - ${ENDED_ENGINE_KEYS}::text[]
      WHERE run_id = ANY(${ok}::uuid[]) AND mode = 'CLASSIC' AND engine_state ?| ${ENDED_ENGINE_KEYS}::text[]`;
    return { runs: ok.length, plan: plan.count, answers: answers.count, compacted: compacted.count };
  });
}

export async function purgeSoloRuns(
  sql: Sql,
  now: number,
  opts: { pageRuns?: number; maxPages?: number; budgetMs?: number; retentionDays?: number; clock?: () => number } = {},
): Promise<RunPurgeResult> {
  const out: RunPurgeResult = {
    applied: false,
    runsSeen: 0,
    runsPurged: 0,
    planRowsRemoved: 0,
    answerRowsRemoved: 0,
    runsCompacted: 0,
    held: 0,
    waitingForAnalytics: 0,
    waitingForRefund: 0,
    busy: 0,
    pages: 0,
  };
  if (!(await lifecycleAvailable(sql))) return out;
  out.applied = true;
  const pageRuns = opts.pageRuns ?? RUN_PAGE;
  const clock = opts.clock ?? Date.now;
  const t0 = clock();
  const cutoff = new Date(now - (opts.retentionDays ?? RUN_DETAIL_RETENTION_DAYS) * DAY);
  const [cur] = await sql<{ position: string }[]>`SELECT position FROM ops.job_cursors WHERE name = ${CURSOR}`;
  const start = cur?.position ?? FIRST_UUID;
  let from = start;
  // at most one lap per call: after wrapping to the start of the table, stop at the position the call began from
  let wrapped = false;
  let lapDone = false;
  while (out.pages < (opts.maxPages ?? RUN_MAX_PAGES) && clock() - t0 < (opts.budgetMs ?? RUN_BUDGET_MS)) {
    // next pageRuns distinct runs after the cursor, by skipping through the plan's (run_id, question_index) key. Every
    // run has plan rows from its start until they are deleted together with its answers, so the plan table is the
    // set of runs that still hold detail, and it shrinks as runs are purged.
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
    // a first, lock-free look; purgeRunChunk checks again under the locks before anything is deleted
    const verdicts = await sql<{ run_id: string; verdict: 'PURGE' | 'HELD' | 'ANALYTICS' | 'REFUND' | 'KEEP' }[]>`
      SELECT r.run_id::text,
        CASE
          WHEN NOT (r.state = 'CANCELLED' OR (r.state = 'FINISHED' AND r.settled_at IS NOT NULL))
            OR COALESCE(r.settled_at, r.finished_at) IS NULL
            OR COALESCE(r.settled_at, r.finished_at) >= ${cutoff} THEN 'KEEP'
          WHEN ${disputed(sql, 'SOLO_RUN', sql`r.run_id`, sql`ARRAY[r.user_id]`)} THEN 'HELD'
          WHEN EXISTS (SELECT 1 FROM economy.entry_spends s WHERE s.run_id = r.run_id AND r.state = 'CANCELLED'
                         AND s.refunded_at IS NULL AND s.free_spent + s.reserve_spent > 0) THEN 'REFUND'
          WHEN NOT ${topicCounted(sql)} THEN 'ANALYTICS'
          ELSE 'PURGE'
        END AS verdict
      FROM game.solo_runs r WHERE r.run_id = ANY(${ids}::uuid[])`;
    out.held += verdicts.filter((v) => v.verdict === 'HELD').length;
    out.waitingForAnalytics += verdicts.filter((v) => v.verdict === 'ANALYTICS').length;
    out.waitingForRefund += verdicts.filter((v) => v.verdict === 'REFUND').length;
    const purge = verdicts.filter((v) => v.verdict === 'PURGE').map((v) => v.run_id);
    for (let i = 0; i < purge.length; i += RUN_TX_CHUNK) {
      const chunk = purge.slice(i, i + RUN_TX_CHUNK);
      try {
        const r = await purgeRunChunk(sql, chunk, cutoff);
        out.runsPurged += r.runs;
        out.planRowsRemoved += r.plan;
        out.answerRowsRemoved += r.answers;
        out.runsCompacted += r.compacted;
        out.busy += chunk.length - r.runs;
      } catch (e) {
        // a report or hold being written held the lock for over 2 s: these runs are looked at again next lap
        if (!isLockTimeout(e)) throw e;
        out.busy += chunk.length;
      }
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

/** SQL over game.match_plans aliased m: the plan may be deleted now. */
function matchPlanPurgeable(sql: AnySql, now: number) {
  const settledBefore = new Date(now - MATCH_PLAN_RETENTION_DAYS * DAY);
  const madeBefore = new Date(now - UNSETTLED_MATCH_PLAN_DAYS * DAY);
  return sql`
    m.created_at < ${settledBefore}
    AND ((SELECT x.settled_at FROM game.matches x WHERE x.match_id = m.match_id) < ${settledBefore}
         OR (NOT EXISTS (SELECT 1 FROM game.matches x WHERE x.match_id = m.match_id) AND m.created_at < ${madeBefore}))
    AND NOT ${disputed(
      sql,
      'MATCH',
      sql`m.match_id`,
      sql`ARRAY(SELECT p.user_id FROM game.match_players p WHERE p.match_id = m.match_id)`,
    )}`;
}

/** Match plans (question payloads and answer keys) of matches settled more than 7 days ago. */
export async function purgeMatchPlans(sql: Sql, now: number, opts: { limit?: number } = {}) {
  if (!(await lifecycleAvailable(sql))) return { applied: false, removed: 0 };
  const limit = opts.limit ?? 500;
  let removed = 0;
  for (let i = 0; i < PRUNE_MAX_BATCHES; i++) {
    let n = 0;
    try {
      n = await sql.begin(async (tx) => {
        await tx`SET LOCAL lock_timeout = '2s'`;
        await tx`SELECT pg_advisory_xact_lock(${purgeLock(tx)})`;
        // oldest first; a disputed plan is left out by the query itself, so it never blocks the ones after it
        const ids = (
          await tx<{ match_id: string }[]>`
            SELECT m.match_id::text FROM game.match_plans m WHERE ${matchPlanPurgeable(tx, now)}
            ORDER BY m.created_at LIMIT ${limit} FOR UPDATE OF m SKIP LOCKED`
        ).map((r) => r.match_id);
        if (!ids.length) return 0;
        return (await tx`DELETE FROM game.match_plans WHERE match_id = ANY(${ids}::uuid[])`).count;
      });
    } catch (e) {
      if (!isLockTimeout(e)) throw e;
      break;
    }
    removed += n;
    if (n < limit) break;
  }
  return { applied: true, removed };
}

/** Delete in short statements of at most PRUNE_ROWS rows; `stmt(n)` deletes up to n rows and returns the count. */
async function drain(stmt: (n: number) => Promise<number>) {
  let total = 0;
  for (let i = 0; i < PRUNE_MAX_BATCHES; i++) {
    const n = await stmt(PRUNE_ROWS);
    total += n;
    if (n < PRUNE_ROWS) break;
  }
  return total;
}

const RECEIPT_OBSERVATION_LIMIT = 1000;

/** Some receipts still provide exact match/group deduplication. Observe expiry without treating it as permission to delete. */
async function candidateReceiptBacklog(sql: Sql, now: number) {
  const [cap] = await sql<{ available: boolean }[]>`
    SELECT to_regclass('game.cs_candidate_receipts') IS NOT NULL AS available
  `;
  if (!cap?.available) return null;
  const [sample] = await sql<{ count: number; oldest: Date | null }[]>`
    SELECT count(*)::int AS count, min(expires_at) AS oldest FROM (
      SELECT expires_at FROM game.cs_candidate_receipts WHERE expires_at < ${new Date(now)}
      ORDER BY expires_at LIMIT ${RECEIPT_OBSERVATION_LIMIT + 1}
    ) AS expired
  `;
  const count = sample?.count ?? 0;
  return {
    expiredSampleCount: Math.min(count, RECEIPT_OBSERVATION_LIMIT),
    backlogIsLowerBound: count > RECEIPT_OBSERVATION_LIMIT,
    oldestExpiredAgeMs: sample?.oldest ? now - sample.oldest.getTime() : null,
  };
}

/**
 * Fixed-end data (DBL-05..DBL-07). Each statement repeats its condition in the outer WHERE, so a row that changed
 * since the inner select is left alone; the RESTRICTIVE policies of migration 0030 enforce the same ends.
 */
export async function pruneLifecycle(sql: Sql, now: number, opts: { policy?: RetentionPolicy } = {}) {
  if (!(await lifecycleAvailable(sql))) return { applied: false };
  const policy = opts.policy ?? (await activeRetention(sql, now));
  // the database policy allows 24 hours from migration 0031 on and 7 days before it
  const quoteCut = new Date(
    now - ((await minimizationV2Available(sql)) ? QUOTE_RETENTION_HOURS * 3_600_000 : QUOTE_RETENTION_DAYS * DAY),
  );
  const quotes = async (table: 'entry_quotes' | 'price_quotes' | 'credit_exchange_quotes') =>
    drain(
      async (n) =>
        (
          await sql`
          DELETE FROM ${sql('economy.' + table)} WHERE used_at IS NULL AND expires_at < ${quoteCut}
            AND ctid = ANY(ARRAY(SELECT ctid FROM ${sql('economy.' + table)}
              WHERE used_at IS NULL AND expires_at < ${quoteCut} LIMIT ${n}))`
        ).count,
    );
  const entryQuotes = await quotes('entry_quotes');
  const priceQuotes = await quotes('price_quotes');
  const exchangeQuotes = await quotes('credit_exchange_quotes');
  // dated counters only (day_key YYYY-MM-DD in the reward time zone); 'once' rows are permanent grant markers
  const counterDay = new Date(now - 8 * DAY).toISOString().slice(0, 10);
  const dated = sql`day_key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND day_key < ${counterDay}`;
  const counters = await drain(
    async (n) =>
      (
        await sql`DELETE FROM economy.daily_counters WHERE ${dated} AND ctid = ANY(ARRAY(
          SELECT ctid FROM economy.daily_counters WHERE ${dated} LIMIT ${n}))`
      ).count,
  );
  const statCut = new Date(now - STAT_EVENT_RETENTION_DAYS * DAY);
  const statEvents = await drain(
    async (n) =>
      (
        await sql`DELETE FROM game.stat_events WHERE applied_at < ${statCut} AND ctid = ANY(ARRAY(
          SELECT ctid FROM game.stat_events WHERE applied_at < ${statCut} LIMIT ${n}))`
      ).count,
  );
  const roomCut = new Date(now - policy.closedRoomDays * DAY);
  const rooms = await drain(
    async (n) =>
      (
        await sql`DELETE FROM game.rooms WHERE status = 'CLOSED' AND expires_at < ${roomCut} AND ctid = ANY(ARRAY(
          SELECT ctid FROM game.rooms WHERE status = 'CLOSED' AND expires_at < ${roomCut} LIMIT ${n}))`
      ).count,
  );
  const eventCut = new Date(now - ACTIVITY_EVENT_RETENTION_DAYS * DAY);
  const activityEvents = await drain(
    async (n) =>
      (
        await sql`
        DELETE FROM game.activity_lock_events d WHERE d.at < ${eventCut} AND d.actor <> 'admin' AND d.ctid = ANY(ARRAY(
          SELECT e.ctid FROM game.activity_lock_events e
          WHERE e.at < ${eventCut} AND e.actor <> 'admin'
            AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL AND h.subject_type = 'USER'
                              AND h.subject_id = e.user_id)
          LIMIT ${n}))`
      ).count,
  );
  const [cap] = await sql`SELECT to_regprocedure('cleanup.purge_ad_sessions(integer)') IS NOT NULL AS ok`;
  const adSessions = cap?.ok
    ? await drain(async (n) => {
        const [r] = await sql<{ n: number }[]>`SELECT cleanup.purge_ad_sessions(${n}) AS n`;
        return r?.n ?? 0;
      })
    : 0;
  const outbox = await pruneOutbox(sql, now);
  const deletedSupply = await pruneDeletedSupply(sql);
  const candidateReceipts = await candidateReceiptBacklog(sql, now);
  return {
    applied: true,
    entryQuotes,
    priceQuotes,
    exchangeQuotes,
    counters,
    statEvents,
    rooms,
    activityEvents,
    adSessions,
    deletedSupply,
    outbox,
    candidateReceipts,
  };
}

/**
 * The 每週補給 progress of deleted accounts (LIVEOPS-03), only through the cleanup function of migration 0035; the API
 * itself cannot delete it. Null when 0035 is not applied yet. Old ad sessions are purged above (migration 0034).
 */
export async function pruneDeletedSupply(sql: Sql): Promise<number | null> {
  if (!(await deletedSupplyCleanupAvailable(sql))) return null;
  let deletedSupply = 0;
  for (let i = 0; i < PRUNE_MAX_BATCHES; i++) {
    const ids = (
      await sql<{ user_id: string }[]>`
        SELECT s.user_id FROM economy.supply_progress s JOIN game.profiles p USING (user_id)
        WHERE p.deleted_at IS NOT NULL LIMIT 1000`
    ).map((r) => r.user_id);
    if (!ids.length) break;
    deletedSupply += (await sql<{ n: number }[]>`SELECT cleanup.forget_deleted_supply(${ids}::uuid[]) AS n`)[0]?.n ?? 0;
    if (ids.length < 1000) break;
  }
  return deletedSupply;
}

/**
 * Projection outbox rows the CMS has stored (cursor at or below every consumer's acknowledged cursor) are deleted 14
 * days after they were written. With no consumer registered nothing is deleted.
 */
export async function pruneOutbox(sql: Sql, now: number) {
  const [low] = await sql<{ n: number; cursor: string | null }[]>`
    SELECT count(*)::int AS n, min(acked_cursor)::text AS cursor FROM ops.projection_consumers`;
  if (!low || low.n === 0 || low.cursor === null) return 0;
  const cut = new Date(now - OUTBOX_ACKED_RETENTION_DAYS * DAY);
  return drain(
    async (n) =>
      (
        await sql`DELETE FROM ops.projection_outbox WHERE cursor = ANY(ARRAY(
          SELECT cursor FROM ops.projection_outbox WHERE cursor <= ${low.cursor}::bigint AND created_at < ${cut}
          ORDER BY cursor LIMIT ${n}))`
      ).count,
  );
}

// ------------------------------------------------------------------------------------------------ history (P0-04)

/**
 * LEGACY: each player keeps their newest HISTORY_KEEP solo runs and matches (each), none older than HISTORY_MAX_DAYS.
 * The windows in force come from activeRetention() (RetentionPolicy); these stay for the 0032 functions and old tests.
 */
export const HISTORY_KEEP = 20;
export const HISTORY_MAX_DAYS = 30;
/** Nothing settled more recently than this is deleted, whatever the count (the database enforces it too, 0031). */
export const HISTORY_MIN_SETTLED_DAYS = 7;
const HISTORY_CURSOR = 'purge.history';
const HISTORY_PAGE_USERS = 500;
const HISTORY_MAX_PAGES = 10;
const HISTORY_BUDGET_MS = 6000;
const HISTORY_TX_CHUNK = 200;

export interface HistoryPurgeResult {
  applied: boolean;
  playersSeen: number;
  runsDeleted: number;
  matchesDeleted: number;
  matchPlayerRowsDeleted: number;
  ratingHistoryRowsDeleted: number;
  /** skipped because a row was locked or the purge lock timed out; looked at again next lap */
  busy: number;
  pages: number;
}

/** SQL over game.solo_runs aliased r: the whole run row may be deleted (its detail is already gone). */
function runRowPurgeable(sql: AnySql, settledBefore: Date) {
  return sql`
    (r.state = 'CANCELLED' OR (r.state = 'FINISHED' AND r.settled_at IS NOT NULL))
    AND COALESCE(r.settled_at, r.finished_at) < ${settledBefore}
    AND NOT EXISTS (SELECT 1 FROM game.solo_question_plan q WHERE q.run_id = r.run_id)
    AND NOT EXISTS (SELECT 1 FROM game.solo_answers a WHERE a.run_id = r.run_id)
    AND NOT EXISTS (SELECT 1 FROM economy.entry_spends s WHERE s.run_id = r.run_id AND r.state = 'CANCELLED'
                      AND s.refunded_at IS NULL AND s.free_spent + s.reserve_spent > 0)
    AND NOT ${disputed(sql, 'SOLO_RUN', sql`r.run_id`, sql`ARRAY[r.user_id]`)}
    AND ${topicCounted(sql)}`;
}

/**
 * SQL over game.matches aliased m: no participant keeps the match any more (for each one it is older than
 * HISTORY_MAX_DAYS or has HISTORY_KEEP newer matches of theirs), it settled long enough ago, its plan is gone and
 * nothing disputes it.
 */
function matchRowPurgeable(sql: AnySql, p: RetentionPolicy, now: number, settledBefore: Date) {
  return sql`
    m.settled_at < ${settledBefore}
    AND NOT EXISTS (SELECT 1 FROM game.match_plans p WHERE p.match_id = m.match_id)
    AND NOT ${disputed(
      sql,
      'MATCH',
      sql`m.match_id`,
      sql`ARRAY(SELECT o.user_id FROM game.match_players o WHERE o.match_id = m.match_id)`,
    )}
    AND NOT EXISTS (
      SELECT 1 FROM game.match_players o
      WHERE o.match_id = m.match_id AND m.ended_at >= ${matchSince(sql, p, now)}
        AND (SELECT count(*) FROM (
               SELECT 1 FROM game.match_players q JOIN game.matches qm ON qm.match_id = q.match_id
               WHERE q.user_id = o.user_id AND (qm.ended_at, qm.match_id) > (m.ended_at, m.match_id)
               LIMIT ${p.keep}) newer) < ${p.keep})`;
}

/**
 * History past its retention (P0-04, docs/DATA_RETENTION_POLICY.md): whole solo run rows and whole matches (with
 * their player rows and any rating_history rows) that no player keeps any more. Walks players in user_id order from a
 * cursor, a page at a time, and wraps around at the end. Settlement receipts (ops.settlement_inbox), ratings and their
 * summary, player_stats, personal bests, topic progress, rewards, ledgers and analytics facts stay. A deleted match
 * leaves a tombstone in the projection so the CMS stops showing it. Nothing runs before migration 0031.
 */
export async function purgeHistory(
  sql: Sql,
  now: number,
  opts: {
    pageUsers?: number;
    maxPages?: number;
    budgetMs?: number;
    clock?: () => number;
    policy?: RetentionPolicy;
  } = {},
): Promise<HistoryPurgeResult> {
  const out: HistoryPurgeResult = {
    applied: false,
    playersSeen: 0,
    runsDeleted: 0,
    matchesDeleted: 0,
    matchPlayerRowsDeleted: 0,
    ratingHistoryRowsDeleted: 0,
    busy: 0,
    pages: 0,
  };
  if (!(await lifecycleAvailable(sql)) || !(await minimizationV2Available(sql))) return out;
  out.applied = true;
  // From migration 0032 the API role cannot delete result rows: the cleanup functions delete them, re-checking every
  // rule below themselves (DBL-10).
  const viaCleanup = await cleanupRoleAvailable(sql);
  // V3 (0038) deletes through its own functions; activeRetention() returns V3 only when they exist
  const policy = opts.policy ?? (await activeRetention(sql, now));
  const v3 = policy.version === 'V3';
  const clock = opts.clock ?? Date.now;
  const t0 = clock();
  const since = new Date(now - policy.soloMaxDays * DAY);
  const settledBefore = new Date(now - HISTORY_MIN_SETTLED_DAYS * DAY);
  const pageUsers = opts.pageUsers ?? HISTORY_PAGE_USERS;
  const [cur] = await sql<{ position: string }[]>`SELECT position FROM ops.job_cursors WHERE name = ${HISTORY_CURSOR}`;
  let from = cur?.position ?? FIRST_UUID;
  let wrapped = false;
  while (out.pages < (opts.maxPages ?? HISTORY_MAX_PAGES) && clock() - t0 < (opts.budgetMs ?? HISTORY_BUDGET_MS)) {
    const users = (
      await sql<{ user_id: string }[]>`
        SELECT user_id::text FROM game.profiles WHERE user_id > ${from}::uuid ORDER BY user_id LIMIT ${pageUsers}`
    ).map((u) => u.user_id);
    out.pages++;
    if (!users.length) {
      from = FIRST_UUID;
      if (wrapped) break;
      wrapped = true;
      continue;
    }
    out.playersSeen += users.length;
    // a first, lock-free look; each delete transaction checks again under the locks
    const runs = (
      await sql<{ run_id: string }[]>`
        SELECT k.run_id::text FROM (
          SELECT x.run_id, x.started_at,
                 row_number() OVER (PARTITION BY x.user_id ORDER BY x.started_at DESC, x.run_id DESC) AS rn
          FROM game.solo_runs x WHERE x.user_id = ANY(${users}::uuid[])) k
        JOIN game.solo_runs r ON r.run_id = k.run_id
        WHERE (k.rn > ${policy.keep} OR k.started_at < ${since}) AND ${runRowPurgeable(sql, settledBefore)}`
    ).map((r) => r.run_id);
    for (let i = 0; i < runs.length; i += HISTORY_TX_CHUNK) {
      const chunk = runs.slice(i, i + HISTORY_TX_CHUNK);
      try {
        out.runsDeleted += await sql.begin(async (tx) => {
          await tx`SET LOCAL lock_timeout = '2s'`;
          await tx`SELECT pg_advisory_xact_lock(${purgeLock(tx)})`;
          const ok = (
            await tx<{ run_id: string }[]>`
              SELECT r.run_id::text FROM game.solo_runs r
              WHERE r.run_id = ANY(${chunk}::uuid[]) AND ${runRowPurgeable(tx, settledBefore)}
              FOR UPDATE OF r SKIP LOCKED`
          ).map((r) => r.run_id);
          if (!ok.length) return 0;
          if (v3) {
            const [r] = await tx<{ n: number }[]>`SELECT cleanup.purge_solo_runs_v3(${ok}::uuid[]) AS n`;
            return r?.n ?? 0;
          }
          if (viaCleanup) {
            const [r] = await tx<{ n: number }[]>`SELECT cleanup.purge_solo_runs(${ok}::uuid[]) AS n`;
            return r?.n ?? 0;
          }
          return (await tx`DELETE FROM game.solo_runs WHERE run_id = ANY(${ok}::uuid[])`).count;
        });
      } catch (e) {
        if (!isLockTimeout(e)) throw e;
        out.busy += chunk.length;
      }
    }
    const matches = (
      await sql<{ match_id: string }[]>`
        SELECT DISTINCT k.match_id::text FROM (
          SELECT mp.match_id, x.ended_at,
                 row_number() OVER (PARTITION BY mp.user_id ORDER BY x.ended_at DESC, x.match_id DESC) AS rn
          FROM game.match_players mp JOIN game.matches x ON x.match_id = mp.match_id
          WHERE mp.user_id = ANY(${users}::uuid[])) k
        JOIN game.matches m ON m.match_id = k.match_id
        WHERE (k.rn > ${policy.keep} OR k.ended_at < ${matchSince(sql, policy, now)})
          AND ${matchRowPurgeable(sql, policy, now, settledBefore)}`
    ).map((r) => r.match_id);
    for (let i = 0; i < matches.length; i += HISTORY_TX_CHUNK) {
      const chunk = matches.slice(i, i + HISTORY_TX_CHUNK);
      try {
        const r = await sql.begin(async (tx) => {
          await tx`SET LOCAL lock_timeout = '2s'`;
          await tx`SELECT pg_advisory_xact_lock(${purgeLock(tx)})`;
          const ok = (
            await tx<{ match_id: string }[]>`
              SELECT m.match_id::text FROM game.matches m
              WHERE m.match_id = ANY(${chunk}::uuid[]) AND ${matchRowPurgeable(tx, policy, now, settledBefore)}
              FOR UPDATE OF m SKIP LOCKED`
          ).map((m) => m.match_id);
          if (!ok.length) return { matches: 0, players: 0, history: 0 };
          if (viaCleanup || v3) {
            const [res] = await tx<{ r: { ids: string[]; matches: number; players: number; history: number } }[]>`
              SELECT ${v3 ? tx`cleanup.purge_matches_v3` : tx`cleanup.purge_matches`}(${ok}::uuid[]) AS r`;
            const r = res!.r;
            if (r.ids.length)
              await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op)
                       SELECT 'match', id, 'TOMBSTONE' FROM unnest(${r.ids}::text[]) AS id`;
            return { matches: r.matches, players: r.players, history: r.history };
          }
          const history = await tx`DELETE FROM game.rating_history WHERE match_id = ANY(${ok}::uuid[])`;
          const players = await tx`DELETE FROM game.match_players WHERE match_id = ANY(${ok}::uuid[])`;
          const gone = await tx`DELETE FROM game.matches WHERE match_id = ANY(${ok}::uuid[])`;
          await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op)
                   SELECT 'match', id, 'TOMBSTONE' FROM unnest(${ok}::text[]) AS id`;
          return { matches: gone.count, players: players.count, history: history.count };
        });
        out.matchesDeleted += r.matches;
        out.matchPlayerRowsDeleted += r.players;
        out.ratingHistoryRowsDeleted += r.history;
      } catch (e) {
        if (!isLockTimeout(e)) throw e;
        out.busy += chunk.length;
      }
    }
    from = users[users.length - 1]!;
    if (users.length < pageUsers) {
      from = FIRST_UUID;
      if (wrapped) break;
      wrapped = true;
    }
  }
  await sql`
    INSERT INTO ops.job_cursors (name, position, updated_at) VALUES (${HISTORY_CURSOR}, ${from}, ${new Date(now)})
    ON CONFLICT (name) DO UPDATE SET position = EXCLUDED.position, updated_at = EXCLUDED.updated_at`;
  return out;
}
