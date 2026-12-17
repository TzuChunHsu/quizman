/**
 * Topic analytics (NEW-ANALYTICS-*, docs/ANALYTICS_METRICS.md). Two halves:
 *  - ingestion: an incremental, idempotent job copies ended topic runs and the questions they showed from the game
 *    tables into analytics.* facts and rebuilds the daily rollup for what it touched;
 *  - queries: admin-only reports over the facts (signed CMS routes), never over the game tables.
 * Every rate carries its numerator and denominator and is null below a minimum sample, so a dashboard can show
 * 「樣本不足」 instead of a misleading percentage.
 */
import type { AnySql, Sql, TxSql } from '@ka/db';
import { ApiError, dayKey } from '@ka/shared';
import { z } from 'zod';
import { activeRetention } from '../jobs/lifecycle';

const TZ = 'Asia/Taipei';
// A calendar date, not a timestamp or a PostgreSQL year-zero value.
export const AnalyticsDayZ = z.iso.date().refine((day) => !day.startsWith('0000-'), 'year must be at least 0001');
/** Runs can be finished with a time slightly in the past (deadline, sweep); look this far back for missing ones. */
export const LOOKBACK_MS = 15 * 60_000;
export const BATCH_RUNS = 2000;
/** Minimum samples before a rate is shown (docs/ANALYTICS_METRICS.md "small samples"). */
export const MIN = { runs: 20, players: 10, answers: 30 } as const;
const PLACEHOLDER = '^\\s*(synthetic|placeholder|tbd)';

type AnswerMode = 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
type Difficulty = 'EASY' | 'NORMAL' | 'HARD';
type MediaType = 'TEXT' | 'IMAGE' | 'IMAGE_TEXT';

// ------------------------------------------------------------------------------------------------ ingestion

const SCHEMA_RECHECK_MS = 60_000;
let minimized: { ok: boolean; checkedAt: number } | null = null;

/** Migration 0030 applied: topic_runs.prompt_types and the per-question daily aggregate exist. */
export async function aggregatesAvailable(tx: AnySql): Promise<boolean> {
  const now = Date.now();
  if (minimized && now - minimized.checkedAt >= 0 && now - minimized.checkedAt < SCHEMA_RECHECK_MS) return minimized.ok;
  // to_regclass never raises, so this is safe inside the caller's transaction
  const [row] = await tx<{ ok: boolean }[]>`SELECT to_regclass('analytics.question_daily') IS NOT NULL AS ok`;
  minimized = { ok: !!row?.ok, checkedAt: now };
  return minimized.ok;
}

let perPlayer: { ok: boolean; checkedAt: number } | null = null;

/**
 * Migration 0032 applied (P0-10): metrics read analytics.topic_player_daily, and analytics.topic_runs keeps a run only
 * while its day's detail is complete (the DBL-09 horizon); attempt numbers continue from the per-player counters.
 */
export async function playerAggregateAvailable(tx: AnySql): Promise<boolean> {
  const now = Date.now();
  if (perPlayer && now - perPlayer.checkedAt >= 0 && now - perPlayer.checkedAt < SCHEMA_RECHECK_MS) return perPlayer.ok;
  const [row] = await tx<{ ok: boolean }[]>`SELECT to_regclass('analytics.topic_player_daily') IS NOT NULL AS ok`;
  perPlayer = { ok: !!row?.ok, checkedAt: now };
  return perPlayer.ok;
}

/** Tests only: forget the cached migration check. */
export function resetAnalyticsSchemaCache(): void {
  minimized = null;
  perPlayer = null;
}

/**
 * Where a run's per-question detail still is: the game tables until the run's detail is deleted (7 days after
 * settlement, DBL-03), then analytics.topic_answers until that is aggregated and deleted (30 days, DBL-09). With
 * neither left, a rebuild keeps the answer counts the facts already hold.
 */
const hasGameDetail = (sql: AnySql, run: ReturnType<AnySql>) =>
  sql`EXISTS (SELECT 1 FROM game.solo_question_plan q0 WHERE q0.run_id = ${run})`;
const hasDetail = (sql: AnySql, run: ReturnType<AnySql>) =>
  sql`(${hasGameDetail(sql, run)} OR EXISTS (SELECT 1 FROM analytics.topic_answers t0 WHERE t0.run_id = ${run}))`;

/** (Re)builds the facts of the given runs. Safe to call any number of times for the same runs. */
export async function buildFacts(tx: AnySql, runIds: string[]): Promise<void> {
  if (!runIds.length) return;
  const v30 = await aggregatesAvailable(tx);
  const horizon = v30 ? await detailHorizon(tx) : null;
  // From 0032 a day before the horizon is final: its runs were counted into the per-player rows and counters and their
  // facts deleted, so they are never rebuilt (a refund that late is not reflected in credits_spent).
  const v32 = await playerAggregateAvailable(tx);
  const since = tx`(${horizon ?? '1970-01-01'}::date::timestamp AT TIME ZONE ${TZ})`;
  const attempts = (scope: 'tier' | 'topic') => {
    const tier = scope === 'tier';
    const match = (o: string) =>
      tx`${tx(o)}.user_id = r.user_id AND ${tx(o)}.topic_id = r.topic_id
         ${tier ? tx`AND ${tx(o)}.answer_mode = r.answer_mode AND ${tx(o)}.difficulty = r.difficulty` : tx``}`;
    if (!v32)
      return tx`(SELECT count(*)::int + 1 FROM (
         SELECT o.run_id FROM game.solo_runs o
         WHERE o.mode = 'TOPIC' AND ${match('o')} AND o.state <> 'CANCELLED' AND (o.started_at, o.run_id) < (r.started_at, r.run_id)
         UNION
         SELECT o.run_id FROM analytics.topic_runs o
         WHERE ${match('o')} AND o.outcome <> 'CANCELLED' AND (o.started_at, o.run_id) < (r.started_at, r.run_id)) e)`;
    // runs on days before the horizon are in the counters; later ones are still in the game tables or the facts
    return tx`(COALESCE((SELECT t.runs FROM ${tier ? tx`analytics.topic_player_tiers` : tx`analytics.topic_players`} t
                         WHERE ${match('t')}), 0)
       + (SELECT count(*)::int + 1 FROM (
         SELECT o.run_id FROM game.solo_runs o
         WHERE o.mode = 'TOPIC' AND ${match('o')} AND o.state <> 'CANCELLED' AND o.started_at >= ${since}
           AND (o.started_at, o.run_id) < (r.started_at, r.run_id)
         UNION
         SELECT o.run_id FROM analytics.topic_runs o
         WHERE ${match('o')} AND o.outcome <> 'CANCELLED' AND o.day >= ${horizon ?? '1970-01-01'}::date
           AND (o.started_at, o.run_id) < (r.started_at, r.run_id)) e))`;
  };
  const keep = (col: string) =>
    tx`${tx(col)} = CASE WHEN ${hasDetail(tx, tx`f.run_id`)} THEN EXCLUDED.${tx(col)} ELSE f.${tx(col)} END`;
  await tx`
    INSERT INTO analytics.topic_runs AS f (
      run_id, user_id, topic_id, answer_mode, difficulty, release_id, day, started_at, finished_at, outcome,
      finish_reason, question_count, answered, correct, timeouts, passes, stars, passed, three_star, duration_ms,
      answer_ms_sum, answer_ms_n, credits_spent, reward_coins, guest, attempt_no, topic_attempt_no, synthetic,
      ${v30 ? tx`prompt_types,` : tx``} built_at)
    SELECT r.run_id, r.user_id, r.topic_id, r.answer_mode, r.difficulty, r.release_id,
      (r.started_at AT TIME ZONE ${TZ})::date, r.started_at, r.finished_at,
      CASE WHEN r.state = 'CANCELLED' THEN 'CANCELLED' WHEN r.finish_reason = 'COMPLETED' THEN 'COMPLETED' ELSE 'ABANDONED' END,
      r.finish_reason,
      COALESCE((r.engine_state->>'questionCount')::int, r.planned_count),
      a.answered, r.correct, a.timeouts, a.passes,
      COALESCE(r.stars, 0),
      r.state = 'FINISHED' AND r.finish_reason = 'COMPLETED' AND COALESCE(r.stars, 0) >= 1,
      r.state = 'FINISHED' AND r.finish_reason = 'COMPLETED' AND COALESCE(r.stars, 0) = 3,
      GREATEST(0, (extract(epoch FROM r.finished_at - r.started_at) * 1000)::bigint),
      a.ms_sum, a.ms_n,
      CASE WHEN s.refunded_at IS NULL THEN COALESCE(s.free_spent + s.reserve_spent, 0) ELSE 0 END,
      COALESCE(rw.coins, 0),
      p.is_guest,
      -- earlier non-cancelled runs of the tier and of the topic (P0-04: counted once whether the run is still in
      -- game.solo_runs, only in the facts, or, from 0032, only in the per-player counters)
      ${attempts('tier')},
      ${attempts('topic')},
      EXISTS (SELECT 1 FROM game.solo_question_plan q
        JOIN content.answer_variants v ON v.variant_id = q.variant_id
        JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id
        WHERE q.run_id = r.run_id AND (qv.license ~* ${PLACEHOLDER} OR qv.reviewer ~* ${PLACEHOLDER})),
      ${
        v30
          ? tx`ARRAY(SELECT pv.prompt_type FROM game.solo_question_plan q
                     JOIN content.answer_variants v ON v.variant_id = q.variant_id
                     JOIN content.prompt_versions pv ON pv.prompt_version_id = v.prompt_version_id
                     WHERE q.run_id = r.run_id AND q.opened_at IS NOT NULL
                   UNION SELECT t.prompt_type FROM analytics.topic_answers t WHERE t.run_id = r.run_id
                   ORDER BY 1),`
          : tx``
      }
      now()
    FROM game.solo_runs r
    JOIN game.profiles p ON p.user_id = r.user_id
    LEFT JOIN economy.entry_spends s ON s.run_id = r.run_id
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS answered,
             count(*) FILTER (WHERE x.answer_kind = 'TIMEOUT')::int AS timeouts,
             count(*) FILTER (WHERE x.answer_kind = 'PASS')::int AS passes,
             COALESCE(sum(x.elapsed_ms) FILTER (WHERE x.answer_kind IN ('OPTION', 'TEXT') AND x.elapsed_ms IS NOT NULL), 0)::bigint AS ms_sum,
             count(x.elapsed_ms) FILTER (WHERE x.answer_kind IN ('OPTION', 'TEXT'))::int AS ms_n
      FROM (SELECT x.answer_kind, x.elapsed_ms FROM game.solo_answers x
            WHERE x.run_id = r.run_id AND ${hasGameDetail(tx, tx`r.run_id`)}
            UNION ALL
            SELECT t.answer_kind, t.elapsed_ms FROM analytics.topic_answers t
            WHERE t.run_id = r.run_id AND t.answer_kind IS NOT NULL AND NOT ${hasGameDetail(tx, tx`r.run_id`)}) x) a ON true
    LEFT JOIN LATERAL (SELECT sum(amount)::bigint AS coins FROM game.topic_rewards t WHERE t.run_id = r.run_id) rw ON true
    WHERE r.run_id = ANY(${runIds}::uuid[]) AND r.mode = 'TOPIC' AND r.state IN ('FINISHED', 'CANCELLED')
      ${v32 ? tx`AND r.started_at >= ${since}` : tx``}
    ON CONFLICT (run_id) DO UPDATE SET
      outcome = EXCLUDED.outcome, finish_reason = EXCLUDED.finish_reason, finished_at = EXCLUDED.finished_at,
      question_count = EXCLUDED.question_count, ${keep('answered')}, correct = EXCLUDED.correct,
      ${keep('timeouts')}, ${keep('passes')}, stars = EXCLUDED.stars, passed = EXCLUDED.passed,
      three_star = EXCLUDED.three_star, duration_ms = EXCLUDED.duration_ms, ${keep('answer_ms_sum')},
      ${keep('answer_ms_n')}, credits_spent = EXCLUDED.credits_spent, reward_coins = EXCLUDED.reward_coins,
      guest = EXCLUDED.guest, attempt_no = EXCLUDED.attempt_no, topic_attempt_no = EXCLUDED.topic_attempt_no,
      -- a run's plan is deleted 7 days after settlement (DBL-02), after which the placeholder check above finds no
      -- rows; the run's content versions are immutable, so a flag found once stays true on a later rebuild
      synthetic = f.synthetic OR EXCLUDED.synthetic,
      ${v30 ? tx`prompt_types = CASE WHEN cardinality(EXCLUDED.prompt_types) > 0 THEN EXCLUDED.prompt_types ELSE f.prompt_types END,` : tx``}
      built_at = now()`;
  await tx`
    INSERT INTO analytics.topic_answers (
      run_id, question_index, user_id, topic_id, answer_mode, difficulty, day, question_id, question_version_id,
      variant_id, prompt_type, answer_kind, option_id, is_correct, elapsed_ms)
    SELECT q.run_id, q.question_index, r.user_id, r.topic_id, r.answer_mode, r.difficulty,
      (r.started_at AT TIME ZONE ${TZ})::date, qv.question_id, v.question_version_id, q.variant_id, pv.prompt_type,
      x.answer_kind, x.option_id, COALESCE(x.is_correct, false), x.elapsed_ms
    FROM game.solo_question_plan q
    JOIN game.solo_runs r ON r.run_id = q.run_id
    JOIN content.answer_variants v ON v.variant_id = q.variant_id
    JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id
    JOIN content.prompt_versions pv ON pv.prompt_version_id = v.prompt_version_id
    LEFT JOIN game.solo_answers x ON x.run_id = q.run_id AND x.question_index = q.question_index
    WHERE q.run_id = ANY(${runIds}::uuid[]) AND r.mode = 'TOPIC' AND q.opened_at IS NOT NULL
      ${horizon ? tx`AND (r.started_at AT TIME ZONE ${TZ})::date >= ${horizon}::date` : tx``}
    ON CONFLICT (run_id, question_index) DO UPDATE SET
      answer_kind = EXCLUDED.answer_kind, option_id = EXCLUDED.option_id, is_correct = EXCLUDED.is_correct,
      elapsed_ms = EXCLUDED.elapsed_ms`;
}

/** Rebuilds the daily rollup for (day, topic) pairs, leaving out synthetic and excluded runs. */
export async function refreshDaily(tx: AnySql, keys: { day: string; topic_id: string }[]): Promise<void> {
  if (!keys.length) return;
  if (await playerAggregateAvailable(tx)) {
    // From 0032 a day before the horizon has no facts left: its rows stay as they were when the day was frozen.
    const horizon = await detailHorizon(tx);
    keys = keys.filter((k) => k.day >= horizon);
    if (!keys.length) return;
    await tx`SELECT analytics.rebuild_topic_player_daily(${keys.map((k) => k.day)}::date[], ${keys.map((k) => k.topic_id)}::uuid[])`;
  }
  const days = keys.map((k) => k.day);
  const topics = keys.map((k) => k.topic_id);
  await tx`
    DELETE FROM analytics.topic_daily d
    USING unnest(${days}::date[], ${topics}::uuid[]) AS k(day, topic_id)
    WHERE d.day = k.day AND d.topic_id = k.topic_id`;
  await tx`
    INSERT INTO analytics.topic_daily (day, topic_id, answer_mode, difficulty, guest, started, completed, passed,
      three_star, abandoned, cancelled, answered, correct, duration_ms, credits_spent, reward_coins, players)
    SELECT f.day, f.topic_id, f.answer_mode, f.difficulty, f.guest,
      count(*) FILTER (WHERE f.outcome <> 'CANCELLED')::int,
      count(*) FILTER (WHERE f.outcome = 'COMPLETED')::int,
      count(*) FILTER (WHERE f.passed)::int,
      count(*) FILTER (WHERE f.three_star)::int,
      count(*) FILTER (WHERE f.outcome = 'ABANDONED')::int,
      count(*) FILTER (WHERE f.outcome = 'CANCELLED')::int,
      COALESCE(sum(f.answered) FILTER (WHERE f.outcome <> 'CANCELLED'), 0)::int,
      COALESCE(sum(f.correct) FILTER (WHERE f.outcome <> 'CANCELLED'), 0)::int,
      COALESCE(sum(f.duration_ms) FILTER (WHERE f.outcome <> 'CANCELLED'), 0)::bigint,
      COALESCE(sum(f.credits_spent), 0)::bigint,
      COALESCE(sum(f.reward_coins), 0)::bigint,
      count(DISTINCT f.user_id) FILTER (WHERE f.outcome <> 'CANCELLED')::int
    FROM analytics.topic_runs f
    JOIN unnest(${days}::date[], ${topics}::uuid[]) AS k(day, topic_id) ON k.day = f.day AND k.topic_id = f.topic_id
    WHERE NOT f.synthetic AND ${included(tx, 'f')}
    GROUP BY f.day, f.topic_id, f.answer_mode, f.difficulty, f.guest`;
}

/** Per-question detail (analytics.topic_answers) is kept this many Taipei days, then only the daily aggregate. */
export const DETAIL_RETENTION_DAYS = 30;
const DETAIL_JOB = 'topic_answers_detail';

/**
 * First Taipei day whose per-question detail is still complete. Days before it were aggregated into
 * analytics.question_daily and their detail deleted, so they are never rebuilt from what little might remain.
 */
export async function detailHorizon(tx: AnySql): Promise<string> {
  const [row] = await tx<{ horizon: string | null }[]>`
    SELECT last_result->>'horizon' AS horizon FROM analytics.job_state WHERE name = ${DETAIL_JOB}`;
  return row?.horizon ?? '1970-01-01';
}

/**
 * Rebuilds the per-question daily aggregate of (day, topic) pairs whose detail is complete (migration 0030). A day
 * before the horizon keeps its snapshot; a change to it goes in analytics.question_daily_corrections.
 * Returns how many pairs were rebuilt and how many were left as they are.
 */
export async function refreshQuestionDaily(tx: AnySql, keys: { day: string; topic_id: string }[]) {
  if (!keys.length || !(await aggregatesAvailable(tx))) return { rebuilt: 0, frozen: 0 };
  const horizon = await detailHorizon(tx);
  const open = keys.filter((k) => k.day >= horizon);
  if (open.length)
    await tx`SELECT analytics.rebuild_question_daily(${open.map((k) => k.day)}::date[], ${open.map((k) => k.topic_id)}::uuid[])`;
  return { rebuilt: open.length, frozen: keys.length - open.length };
}

/** SQL fragment: the run and its player are not excluded. */
function included(sql: AnySql, f: string) {
  return sql`NOT EXISTS (SELECT 1 FROM analytics.exclusions e WHERE e.revoked_at IS NULL
    AND ((e.kind = 'USER' AND e.target = ${sql(f)}.user_id) OR (e.kind = 'RUN' AND e.target = ${sql(f)}.run_id)))`;
}

async function touchedKeys(tx: AnySql, runIds: string[]) {
  if (!runIds.length) return [];
  return tx<{ day: string; topic_id: string }[]>`
    SELECT DISTINCT day::text AS day, topic_id FROM analytics.topic_runs WHERE run_id = ANY(${runIds}::uuid[])`;
}

/** Builds the facts of the given runs and rebuilds every aggregate of their (day, topic) pairs. */
export async function rebuildRuns(tx: AnySql, runIds: string[]) {
  await buildFacts(tx, runIds);
  const keys = await touchedKeys(tx, runIds);
  await refreshDaily(tx, keys);
  await refreshQuestionDaily(tx, keys);
  return keys;
}

/**
 * One job step. Catch-up: runs that ended after the cursor, oldest first, at most BATCH_RUNS. Late pass: runs that
 * ended in the look-back window but are not in the facts yet (finish times can be in the recent past). Refund pass:
 * runs whose entry was refunded since the look-back window (credits change). The cursor only moves forward.
 */
export async function ingestTopicRuns(sql: Sql, now: number, limit = BATCH_RUNS) {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('analytics.topic_runs'))`;
    // Times travel as text (::text::timestamptz): a JS Date keeps only milliseconds, and a cursor cut to the
    // millisecond would never equal a finish time with microseconds, so the run-id tie break would not apply.
    const [st] = await tx<{ cursor_at: string; cursor_run_id: string | null }[]>`
      SELECT cursor_at::text AS cursor_at, last_result->>'cursorRunId' AS cursor_run_id
      FROM analytics.job_state WHERE name = 'topic_runs' FOR UPDATE`;
    const cursor = st?.cursor_at ?? '1970-01-01 00:00:00+00';
    // The cursor is (finished_at, run_id): runs that share the last finish time of a full batch are picked up by the
    // next step instead of waiting for the late pass. The run id rides in last_result (no schema change needed).
    const afterRun = st?.cursor_run_id ?? null;
    const until = new Date(now);
    const fresh = await tx<{ run_id: string; finished_at: string }[]>`
      SELECT run_id, finished_at::text AS finished_at FROM game.solo_runs
      WHERE mode = 'TOPIC' AND state IN ('FINISHED', 'CANCELLED') AND finished_at <= ${until}
        AND ${
          afterRun
            ? tx`(finished_at > ${cursor}::text::timestamptz
                 OR (finished_at = ${cursor}::text::timestamptz AND run_id > ${afterRun}::uuid))`
            : tx`finished_at > ${cursor}::text::timestamptz`
        }
      ORDER BY finished_at, run_id LIMIT ${limit}`;
    const from = tx`(${cursor}::text::timestamptz - ${LOOKBACK_MS} * interval '1 millisecond')`;
    const late = await tx<{ run_id: string }[]>`
      SELECT r.run_id FROM game.solo_runs r
      WHERE r.mode = 'TOPIC' AND r.state IN ('FINISHED', 'CANCELLED') AND r.finished_at > ${from}
        AND r.finished_at <= ${cursor}::text::timestamptz
        AND NOT EXISTS (SELECT 1 FROM analytics.topic_runs f WHERE f.run_id = r.run_id)
      LIMIT ${limit}`;
    const refunded = await tx<{ run_id: string }[]>`
      SELECT s.run_id FROM economy.entry_spends s JOIN analytics.topic_runs f ON f.run_id = s.run_id
      WHERE s.refunded_at > ${from} AND f.credits_spent <> 0
      LIMIT ${limit}`;
    const ids = [...new Set([...fresh, ...late, ...refunded].map((r) => r.run_id))];
    await rebuildRuns(tx, ids);
    const full = fresh.length === limit;
    const last = fresh[fresh.length - 1];
    const next = full ? last!.finished_at : until.toISOString();
    const result = {
      fresh: fresh.length,
      late: late.length,
      refunded: refunded.length,
      caughtUp: !full,
      ...(full ? { cursorRunId: last!.run_id } : {}),
    };
    await tx`
      INSERT INTO analytics.job_state (name, cursor_at, updated_at, last_result)
      VALUES ('topic_runs', ${next}::text::timestamptz, ${until}, ${tx.json(result as never)})
      ON CONFLICT (name) DO UPDATE SET cursor_at = GREATEST(analytics.job_state.cursor_at, EXCLUDED.cursor_at),
        updated_at = EXCLUDED.updated_at,
        last_result = CASE WHEN EXCLUDED.cursor_at >= analytics.job_state.cursor_at THEN EXCLUDED.last_result
                           ELSE EXCLUDED.last_result || jsonb_build_object('cursorRunId', analytics.job_state.last_result->'cursorRunId') END`;
    return result;
  });
}

/** Scheduled entry: keeps stepping until caught up, within a small budget per cron tick. */
export async function runAnalyticsJob(sql: Sql, now: number, maxSteps = 5) {
  let steps = 0;
  let last: Awaited<ReturnType<typeof ingestTopicRuns>> | null = null;
  do {
    last = await ingestTopicRuns(sql, now);
    steps++;
  } while (!last.caughtUp && steps < maxSteps);
  return { steps, ...last };
}

/** Historical backfill: move the cursor back; the job then rebuilds everything after it (idempotent). */
export async function startBackfill(sql: AnySql, fromDay: string) {
  if (!AnalyticsDayZ.safeParse(fromDay).success)
    throw new ApiError('VALIDATION_FAILED', 'fromDay must be a calendar date in YYYY-MM-DD');
  const at = new Date(`${fromDay}T00:00:00+08:00`);
  await sql`
    INSERT INTO analytics.job_state (name, cursor_at) VALUES ('topic_runs', ${at})
    ON CONFLICT (name) DO UPDATE SET cursor_at = ${at}, updated_at = now(),
      last_result = analytics.job_state.last_result - 'cursorRunId'`;
  return { cursorAt: at.toISOString() };
}

/**
 * Reconciliation: ended topic runs per Taipei day in the game tables vs. the facts. A day that differs is rebuilt
 * from the game tables (and reported) so a missed or double-counted run cannot survive.
 */
export async function reconcile(sql: Sql, fromDay: string, toDay: string, repair = true) {
  // From 0032 the facts of a day before the horizon were deleted on purpose (P0-10): only later days are compared.
  if (await playerAggregateAvailable(sql)) {
    const horizon = await detailHorizon(sql);
    if (horizon > fromDay) fromDay = horizon;
  }
  const rows =
    fromDay > toDay
      ? []
      : await sql<{ day: string; source: number; facts: number }[]>`
    WITH src AS (
      SELECT (started_at AT TIME ZONE ${TZ})::date AS day, count(*)::int AS n FROM game.solo_runs
      WHERE mode = 'TOPIC' AND state IN ('FINISHED', 'CANCELLED')
        AND started_at >= ${`${fromDay}T00:00:00+08:00`}::timestamptz AND started_at < (${toDay}::date + 1)::timestamp AT TIME ZONE ${TZ}
      GROUP BY 1),
    -- a fact whose run was deleted after its retention (P0-05) has no source row left to compare with: it is kept
    fct AS (SELECT f.day, count(*)::int AS n FROM analytics.topic_runs f
            WHERE f.day BETWEEN ${fromDay}::date AND ${toDay}::date
              AND EXISTS (SELECT 1 FROM game.solo_runs r WHERE r.run_id = f.run_id) GROUP BY 1)
    SELECT COALESCE(src.day, fct.day)::text AS day, COALESCE(src.n, 0) AS source, COALESCE(fct.n, 0) AS facts
    FROM src FULL JOIN fct ON fct.day = src.day ORDER BY 1`;
  const bad = rows.filter((r) => r.source !== r.facts);
  if (repair && bad.length)
    await sql.begin(async (tx) => {
      for (const b of bad) {
        const ids = (
          await tx<{ run_id: string }[]>`
          SELECT run_id FROM game.solo_runs WHERE mode = 'TOPIC' AND state IN ('FINISHED', 'CANCELLED')
            AND (started_at AT TIME ZONE ${TZ})::date = ${b.day}::date`
        ).map((r) => r.run_id);
        // Remove only facts whose run is no longer an ended topic run of that day, then rebuild the rest in place.
        // A run's per-question facts cannot be rebuilt once its plan is deleted (7 days after settlement, DBL-02), so
        // they are updated where the plan still exists and otherwise kept as they are.
        // A fact whose run is gone entirely was deleted after retention (P0-05), not double counted: it stays.
        const stale = tx`run_id <> ALL(${ids}::uuid[]) AND EXISTS (SELECT 1 FROM game.solo_runs r WHERE r.run_id = x.run_id)`;
        await tx`DELETE FROM analytics.topic_answers x WHERE day = ${b.day}::date AND ${stale}`;
        await tx`DELETE FROM analytics.topic_runs x WHERE day = ${b.day}::date AND ${stale}`;
        await buildFacts(tx, ids);
        const topics = await tx<{ topic_id: string }[]>`
          SELECT DISTINCT topic_id FROM analytics.topic_daily WHERE day = ${b.day}::date
          UNION SELECT DISTINCT topic_id FROM analytics.topic_runs WHERE day = ${b.day}::date`;
        const keys = topics.map((t) => ({ day: b.day, topic_id: t.topic_id }));
        await refreshDaily(tx, keys);
        await refreshQuestionDaily(tx, keys);
      }
    });
  const questionDaily = await checkQuestionDaily(sql, fromDay, toDay);
  return { days: rows.length, mismatched: bad, repaired: repair ? bad.length : 0, questionDaily };
}

/**
 * Consistency check of the per-question aggregate: per day, answers and correct answers in analytics.question_daily
 * plus corrections must equal those of the included, non-cancelled run facts. A day with complete detail that differs
 * is rebuilt; a day before the horizon is reported so the Owner can add a correction (for example an exclusion found
 * after its detail was deleted).
 */
export async function checkQuestionDaily(sql: Sql, fromDay: string, toDay: string) {
  if (!(await aggregatesAvailable(sql))) return { checked: 0, mismatched: [], rebuilt: 0 };
  const v32 = await playerAggregateAvailable(sql);
  const frozenUntil = v32 ? await detailHorizon(sql) : '1970-01-01';
  const cmp = () => sql<
    { day: string; runs_answered: number; runs_correct: number; agg_answered: number; agg_correct: number }[]
  >`
    WITH runs AS (
      SELECT day, sum(answered)::int AS answered, sum(correct)::int AS correct FROM (
        SELECT f.day, f.answered, f.correct FROM analytics.topic_runs f
        WHERE f.day BETWEEN ${fromDay}::date AND ${toDay}::date AND f.day >= ${frozenUntil}::date
          AND f.outcome <> 'CANCELLED' AND ${included(sql, 'f')}
        ${
          v32
            ? sql`UNION ALL
        -- a frozen day's runs are only in the per-player rows (answers of runs that were not cancelled)
        SELECT d.day, d.answered, d.correct FROM analytics.topic_player_daily d
        WHERE d.day BETWEEN ${fromDay}::date AND ${toDay}::date AND d.day < ${frozenUntil}::date
          AND NOT EXISTS (SELECT 1 FROM analytics.exclusions e WHERE e.revoked_at IS NULL AND e.kind = 'USER'
                            AND e.target = d.user_id)`
            : sql``
        }) x
      GROUP BY 1),
    agg AS (
      SELECT day, sum(answered)::int AS answered, sum(correct)::int AS correct FROM (
        SELECT day, answered, correct FROM analytics.question_daily WHERE day BETWEEN ${fromDay}::date AND ${toDay}::date
        UNION ALL
        SELECT day, answered, correct FROM analytics.question_daily_corrections
        WHERE day BETWEEN ${fromDay}::date AND ${toDay}::date) x
      GROUP BY 1)
    SELECT COALESCE(runs.day, agg.day)::text AS day, COALESCE(runs.answered, 0) AS runs_answered,
      COALESCE(runs.correct, 0) AS runs_correct, COALESCE(agg.answered, 0) AS agg_answered,
      COALESCE(agg.correct, 0) AS agg_correct
    FROM runs FULL JOIN agg ON agg.day = runs.day
    WHERE COALESCE(runs.answered, 0) <> COALESCE(agg.answered, 0) OR COALESCE(runs.correct, 0) <> COALESCE(agg.correct, 0)
    ORDER BY 1`;
  const first = await cmp();
  const horizon = await detailHorizon(sql);
  const open = first.filter((m) => m.day >= horizon).map((m) => m.day);
  if (open.length)
    await sql.begin(async (tx) => {
      const keys = await tx<{ day: string; topic_id: string }[]>`
        SELECT DISTINCT day::text AS day, topic_id FROM analytics.topic_runs WHERE day = ANY(${open}::date[])
        UNION SELECT DISTINCT day::text, topic_id FROM analytics.question_daily WHERE day = ANY(${open}::date[])`;
      await refreshQuestionDaily(tx, keys);
    });
  const mismatched = open.length ? await cmp() : first;
  const days = (Date.parse(toDay) - Date.parse(fromDay)) / 86_400_000 + 1;
  return { checked: days, mismatched, rebuilt: open.length };
}

/**
 * Deletes per-question detail older than the policy's detail window in Taipei days (DBL-09: DETAIL_RETENTION_DAYS;
 * Retention V3: 14), one day at a time, oldest first.
 * The day's aggregate is rebuilt from its complete detail and the horizon moved past it in one transaction, before
 * any of its detail is deleted; the deletion then runs in short batches and resumes on the next tick if cut off.
 */
export async function purgeTopicAnswers(
  sql: Sql,
  now: number,
  opts: { batch?: number; maxBatches?: number; detailDays?: number } = {},
) {
  if (!(await aggregatesAvailable(sql))) return { applied: false as const };
  const v32 = await playerAggregateAvailable(sql);
  const batch = opts.batch ?? 5000;
  let budget = opts.maxBatches ?? 20;
  // Retention V3 shortens the detail window to 14 days; the per-day aggregate is still built before any delete
  const cutoff = dayKey(now - (opts.detailDays ?? (await activeRetention(sql, now)).analyticsDetailDays) * 86_400_000);
  let daysAggregated = 0;
  let removed = 0;
  // 1. move the horizon to the cutoff, a day at a time, aggregating each day first
  for (;;) {
    const moved = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('analytics.topic_runs'))`;
      const horizon = await detailHorizon(tx);
      if (horizon >= cutoff) return null;
      const window = tx`day >= ${horizon}::date AND day < ${cutoff}::date`;
      const [next] = v32
        ? await tx<{ day: string | null }[]>`
        SELECT min(day)::text AS day FROM (
          SELECT min(day) AS day FROM analytics.topic_answers WHERE ${window}
          UNION ALL SELECT min(day) FROM analytics.topic_runs WHERE ${window}
          UNION ALL SELECT min((started_at AT TIME ZONE ${TZ})::date) FROM game.solo_runs
          WHERE mode = 'TOPIC' AND started_at >= (${horizon}::date::timestamp AT TIME ZONE ${TZ})
            AND started_at < (${cutoff}::date::timestamp AT TIME ZONE ${TZ})) x`
        : await tx<{ day: string | null }[]>`
        SELECT min(day)::text AS day FROM analytics.topic_answers WHERE ${window}`;
      const day = next?.day ?? null;
      if (day && v32) {
        // P0-10: the day becomes final. Runs of it that ended but were not ingested yet are built first, then its
        // per-player rows and aggregates are rebuilt from complete facts and its runs moved into the counters; its
        // facts are deleted below once the horizon is past it.
        const missing = await tx<{ run_id: string }[]>`
          SELECT r.run_id FROM game.solo_runs r
          WHERE r.mode = 'TOPIC' AND r.state IN ('FINISHED', 'CANCELLED') AND (r.started_at AT TIME ZONE ${TZ})::date = ${day}::date
            AND NOT EXISTS (SELECT 1 FROM analytics.topic_runs f WHERE f.run_id = r.run_id)`;
        await buildFacts(
          tx,
          missing.map((m) => m.run_id),
        );
        const keys = await tx<{ day: string; topic_id: string }[]>`
          SELECT DISTINCT day::text AS day, topic_id FROM analytics.topic_answers WHERE day = ${day}::date
          UNION SELECT DISTINCT day::text, topic_id FROM analytics.topic_runs WHERE day = ${day}::date`;
        await refreshDaily(tx, keys);
        await refreshQuestionDaily(tx, keys);
        await tx`SELECT analytics.freeze_topic_day(${day}::date)`;
      } else if (day) {
        const keys = await tx<{ day: string; topic_id: string }[]>`
          SELECT DISTINCT day::text AS day, topic_id FROM analytics.topic_answers WHERE day = ${day}::date`;
        await tx`SELECT analytics.rebuild_question_daily(${keys.map((k) => k.day)}::date[], ${keys.map((k) => k.topic_id)}::uuid[])`;
      }
      // with no detail left before the cutoff, the horizon jumps straight to it
      const to = day ? new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : cutoff;
      await tx`
        INSERT INTO analytics.job_state (name, cursor_at, updated_at, last_result)
        VALUES (${DETAIL_JOB}, ${`${to}T00:00:00+08:00`}::timestamptz, now(), ${tx.json({ horizon: to })})
        ON CONFLICT (name) DO UPDATE SET cursor_at = EXCLUDED.cursor_at, updated_at = now(),
          last_result = EXCLUDED.last_result`;
      return day;
    });
    if (moved === null) break;
    if (moved) daysAggregated++;
    if (--budget <= 0) break;
  }
  // 2. delete detail before the horizon in short batches
  const horizon = await detailHorizon(sql);
  while (budget-- > 0) {
    const gone = await sql`
      DELETE FROM analytics.topic_answers WHERE ctid = ANY(ARRAY(
        SELECT ctid FROM analytics.topic_answers WHERE day < ${horizon}::date LIMIT ${batch}))`;
    removed += gone.count;
    if (gone.count < batch) break;
  }
  // 3. from 0032, the run facts of frozen days (their per-player rows and counters hold what reports need)
  let runsRemoved = 0;
  while (v32 && budget-- > 0) {
    const gone = await sql`
      DELETE FROM analytics.topic_runs WHERE run_id = ANY(ARRAY(
        SELECT run_id FROM analytics.topic_runs WHERE day < ${horizon}::date LIMIT ${batch}))`;
    runsRemoved += gone.count;
    if (gone.count < batch) break;
  }
  return { applied: true as const, horizon, daysAggregated, removed, runsRemoved };
}

// ------------------------------------------------------------------------------------------------ exclusions

export type ExclusionReason = 'TEST_ACCOUNT' | 'CHEATING' | 'VOIDED' | 'OTHER';

/** Applies or lifts an exclusion and rebuilds the rollup rows it affects. Runs inside the admin action's tx. */
export async function setExclusion(
  tx: TxSql,
  input: {
    kind: 'USER' | 'RUN';
    target: string;
    exclude: boolean;
    reason?: ExclusionReason;
    note?: string;
    requestId: string;
  },
) {
  if (input.exclude) {
    await tx`
      INSERT INTO analytics.exclusions (kind, target, reason, note, request_id)
      VALUES (${input.kind}, ${input.target}, ${input.reason ?? 'OTHER'}, ${input.note ?? null}, ${input.requestId})
      ON CONFLICT (kind, target) WHERE revoked_at IS NULL DO NOTHING`;
  } else {
    await tx`
      UPDATE analytics.exclusions SET revoked_at = now(), revoke_request_id = ${input.requestId}
      WHERE kind = ${input.kind} AND target = ${input.target} AND revoked_at IS NULL`;
  }
  const v32 = await playerAggregateAvailable(tx);
  const keys = await tx<{ day: string; topic_id: string }[]>`
    SELECT DISTINCT day::text AS day, topic_id FROM analytics.topic_runs
    WHERE ${input.kind === 'USER' ? tx`user_id` : tx`run_id`} = ${input.target}::uuid
    ${
      v32 && input.kind === 'USER'
        ? tx`UNION SELECT DISTINCT day::text, topic_id FROM analytics.topic_player_daily WHERE user_id = ${input.target}::uuid`
        : tx``
    }`;
  await refreshDaily(tx, keys);
  // per-question aggregates of days whose detail is gone stay as they are: the nightly check reports them so the
  // Owner can add a correction (analytics.question_daily_corrections)
  const q = await refreshQuestionDaily(tx, keys);
  // From 0032 a run of a frozen day has no fact left, so a run exclusion cannot reach its day's rows; a player
  // exclusion always applies, because reports leave excluded players out when they read the per-player rows.
  const runFrozen = input.kind === 'RUN' && !keys.length && v32;
  return {
    kind: input.kind,
    target: input.target,
    excluded: input.exclude,
    rollupKeys: keys.length,
    questionDaysFrozen: q.frozen,
    ...(runFrozen ? { runFrozen: true } : {}),
  };
}

// ------------------------------------------------------------------------------------------------ queries

export interface AnalyticsFilter {
  from: string; // Asia/Taipei date, inclusive
  to: string;
  topicId?: string;
  answerMode?: AnswerMode;
  difficulty?: Difficulty;
  mediaType?: MediaType;
  audience?: 'ALL' | 'REGISTERED' | 'GUEST';
  playerType?: 'ALL' | 'FIRST_TIME' | 'RETURNING';
  releaseId?: string;
  /** development only: count runs on synthetic content (refused in staging/production by the route) */
  includeSynthetic?: boolean;
}

export interface Rate {
  rate: number | null;
  num: number;
  den: number;
}
const rate = (num: number, den: number, min: number): Rate => ({
  rate: den >= min && den > 0 ? Math.round((num / den) * 10_000) / 10_000 : null,
  num,
  den,
});
const avg = (sum: number, n: number) => (n > 0 ? Math.round(sum / n) : null);

/** WHERE fragment over analytics.topic_runs aliased f. v30: migration 0030 applied (prompt_types on the run). */
function runWhere(sql: AnySql, f: AnalyticsFilter, v30: boolean) {
  return sql`f.day BETWEEN ${f.from}::date AND ${f.to}::date
    ${f.topicId ? sql`AND f.topic_id = ${f.topicId}::uuid` : sql``}
    ${f.answerMode ? sql`AND f.answer_mode = ${f.answerMode}` : sql``}
    ${f.difficulty ? sql`AND f.difficulty = ${f.difficulty}` : sql``}
    ${f.releaseId ? sql`AND f.release_id = ${f.releaseId}` : sql``}
    ${f.audience === 'GUEST' ? sql`AND f.guest` : f.audience === 'REGISTERED' ? sql`AND NOT f.guest` : sql``}
    ${f.playerType === 'FIRST_TIME' ? sql`AND f.topic_attempt_no = 1` : f.playerType === 'RETURNING' ? sql`AND f.topic_attempt_no > 1` : sql``}
    ${
      !f.mediaType
        ? sql``
        : v30
          ? sql`AND ${f.mediaType} = ANY(f.prompt_types)`
          : sql`AND EXISTS (SELECT 1 FROM analytics.topic_answers m WHERE m.run_id = f.run_id AND m.prompt_type = ${f.mediaType})`
    }
    ${f.includeSynthetic ? sql`` : sql`AND NOT f.synthetic`}
    AND ${included(sql, 'f')}`;
}

/**
 * WHERE fragment over analytics.topic_player_daily aliased d (migration 0032), filtered like runWhere. Excluded runs
 * were left out when the rows were built; excluded players are left out here.
 */
function dailyWhere(sql: AnySql, f: AnalyticsFilter) {
  return sql`d.day BETWEEN ${f.from}::date AND ${f.to}::date
    ${f.topicId ? sql`AND d.topic_id = ${f.topicId}::uuid` : sql``}
    ${f.answerMode ? sql`AND d.answer_mode = ${f.answerMode}` : sql``}
    ${f.difficulty ? sql`AND d.difficulty = ${f.difficulty}` : sql``}
    ${f.releaseId ? sql`AND d.release_id = ${f.releaseId}` : sql``}
    ${f.audience === 'GUEST' ? sql`AND d.guest` : f.audience === 'REGISTERED' ? sql`AND NOT d.guest` : sql``}
    ${f.playerType === 'FIRST_TIME' ? sql`AND d.first_time` : f.playerType === 'RETURNING' ? sql`AND NOT d.first_time` : sql``}
    ${f.mediaType ? sql`AND ${f.mediaType} = ANY(d.prompt_types)` : sql``}
    ${f.includeSynthetic ? sql`` : sql`AND NOT d.synthetic`}
    AND NOT EXISTS (SELECT 1 FROM analytics.exclusions e WHERE e.revoked_at IS NULL AND e.kind = 'USER'
                      AND e.target = d.user_id)`;
}

/**
 * The per-question daily aggregate with its corrections (migration 0030), filtered like runWhere. Cancelled runs and
 * exclusions were applied when each day was built. The media filter is per question here: the questions of that
 * prompt type (runWhere keeps the runs that showed one).
 */
function questionDaily(sql: AnySql, f: AnalyticsFilter, topicIds: string[]) {
  const cols = sql`day, topic_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic, variant_id,
    question_id, question_version_id, prompt_type, shown, answered, correct, wrong, timeouts, passes, ms_sum, ms_n,
    option_counts`;
  return sql`(SELECT * FROM (SELECT ${cols} FROM analytics.question_daily
                 UNION ALL SELECT ${cols} FROM analytics.question_daily_corrections) q
    WHERE q.day BETWEEN ${f.from}::date AND ${f.to}::date AND q.topic_id = ANY(${topicIds}::uuid[])
    ${f.answerMode ? sql`AND q.answer_mode = ${f.answerMode}` : sql``}
    ${f.difficulty ? sql`AND q.difficulty = ${f.difficulty}` : sql``}
    ${f.releaseId ? sql`AND q.release_id = ${f.releaseId}` : sql``}
    ${f.audience === 'GUEST' ? sql`AND q.guest` : f.audience === 'REGISTERED' ? sql`AND NOT q.guest` : sql``}
    ${f.playerType === 'FIRST_TIME' ? sql`AND q.first_attempt` : f.playerType === 'RETURNING' ? sql`AND NOT q.first_attempt` : sql``}
    ${f.mediaType ? sql`AND q.prompt_type = ${f.mediaType}` : sql``}
    ${f.includeSynthetic ? sql`` : sql`AND NOT q.synthetic`})`;
}

/** Longest range a person can ask for in one report; the snapshot's all-time window is built by the server. */
export const MAX_REPORT_DAYS = 400;

export function checkFilter(f: AnalyticsFilter, maxDays = Infinity) {
  if (!AnalyticsDayZ.safeParse(f.from).success || !AnalyticsDayZ.safeParse(f.to).success || f.from > f.to)
    throw new ApiError('VALIDATION_FAILED', 'from/to must be calendar dates in YYYY-MM-DD with from ≤ to');
  const days = (Date.parse(f.to) - Date.parse(f.from)) / 86_400_000;
  if (days > maxDays) throw new ApiError('VALIDATION_FAILED', `range too long (max ${maxDays} days)`);
}

interface RunAgg {
  topic_id: string | null;
  answer_mode: string | null;
  difficulty: string | null;
  players: number;
  first_time_players: number;
  started: number;
  cancelled: number;
  completed: number;
  passed: number;
  abandoned: number;
  three_star: number;
  passed_players: number;
  first_completed: number;
  first_passed: number;
  answered: number;
  correct: number;
  timeouts: number;
  answer_ms_sum: string;
  answer_ms_n: number;
  duration_ms_sum: string;
  sessions: number;
  credits: string;
  coins: string;
  mc_runs: number;
  text_runs: number;
}

/** Topic metrics for a range, by topic and, through grouping sets, by answer mode and difficulty. */
export async function topicMetrics(sql: AnySql, f: AnalyticsFilter) {
  checkFilter(f);
  const v30 = await aggregatesAvailable(sql);
  const v32 = await playerAggregateAvailable(sql);
  const sets = sql`GROUPING SETS ((), (r.topic_id), (r.topic_id, r.answer_mode), (r.topic_id, r.difficulty),
                            (r.topic_id, r.answer_mode, r.difficulty))`;
  const rows = v32
    ? await sql<RunAgg[]>`
    WITH runs AS (SELECT d.* FROM analytics.topic_player_daily d WHERE ${dailyWhere(sql, f)})
    SELECT r.topic_id, r.answer_mode, r.difficulty,
      count(DISTINCT r.user_id) FILTER (WHERE r.started > 0)::int AS players,
      count(DISTINCT r.user_id) FILTER (WHERE r.started > 0 AND r.first_time)::int AS first_time_players,
      COALESCE(sum(r.started), 0)::int AS started,
      COALESCE(sum(r.cancelled), 0)::int AS cancelled,
      COALESCE(sum(r.completed), 0)::int AS completed,
      COALESCE(sum(r.passed), 0)::int AS passed,
      COALESCE(sum(r.abandoned), 0)::int AS abandoned,
      COALESCE(sum(r.three_star), 0)::int AS three_star,
      count(DISTINCT r.user_id) FILTER (WHERE r.passed > 0)::int AS passed_players,
      COALESCE(sum(r.first_completed), 0)::int AS first_completed,
      COALESCE(sum(r.first_passed), 0)::int AS first_passed,
      COALESCE(sum(r.answered), 0)::int AS answered,
      COALESCE(sum(r.correct), 0)::int AS correct,
      COALESCE(sum(r.timeouts), 0)::int AS timeouts,
      COALESCE(sum(r.answer_ms_sum), 0)::text AS answer_ms_sum,
      COALESCE(sum(r.answer_ms_n), 0)::int AS answer_ms_n,
      COALESCE(sum(r.duration_ms), 0)::text AS duration_ms_sum,
      COALESCE(sum(r.started), 0)::int AS sessions,
      COALESCE(sum(r.credits_spent), 0)::text AS credits,
      COALESCE(sum(r.reward_coins), 0)::text AS coins,
      COALESCE(sum(r.started) FILTER (WHERE r.answer_mode = 'MULTIPLE_CHOICE'), 0)::int AS mc_runs,
      COALESCE(sum(r.started) FILTER (WHERE r.answer_mode = 'TEXT_ENTRY'), 0)::int AS text_runs
    FROM runs r
    GROUP BY ${sets}
    ORDER BY r.topic_id NULLS FIRST, r.answer_mode NULLS FIRST, r.difficulty NULLS FIRST`
    : await sql<RunAgg[]>`
    WITH runs AS (SELECT f.* FROM analytics.topic_runs f WHERE ${runWhere(sql, f, v30)})
    SELECT r.topic_id, r.answer_mode, r.difficulty,
      count(DISTINCT r.user_id) FILTER (WHERE r.outcome <> 'CANCELLED')::int AS players,
      count(DISTINCT r.user_id) FILTER (WHERE r.outcome <> 'CANCELLED' AND r.topic_attempt_no = 1)::int AS first_time_players,
      count(*) FILTER (WHERE r.outcome <> 'CANCELLED')::int AS started,
      count(*) FILTER (WHERE r.outcome = 'CANCELLED')::int AS cancelled,
      count(*) FILTER (WHERE r.outcome = 'COMPLETED')::int AS completed,
      count(*) FILTER (WHERE r.passed)::int AS passed,
      count(*) FILTER (WHERE r.outcome = 'ABANDONED')::int AS abandoned,
      count(*) FILTER (WHERE r.three_star)::int AS three_star,
      count(DISTINCT r.user_id) FILTER (WHERE r.passed)::int AS passed_players,
      count(*) FILTER (WHERE r.outcome = 'COMPLETED' AND r.attempt_no = 1)::int AS first_completed,
      count(*) FILTER (WHERE r.passed AND r.attempt_no = 1)::int AS first_passed,
      COALESCE(sum(r.answered) FILTER (WHERE r.outcome <> 'CANCELLED'), 0)::int AS answered,
      COALESCE(sum(r.correct) FILTER (WHERE r.outcome <> 'CANCELLED'), 0)::int AS correct,
      COALESCE(sum(r.timeouts), 0)::int AS timeouts,
      COALESCE(sum(r.answer_ms_sum), 0)::text AS answer_ms_sum,
      COALESCE(sum(r.answer_ms_n), 0)::int AS answer_ms_n,
      COALESCE(sum(r.duration_ms) FILTER (WHERE r.outcome <> 'CANCELLED'), 0)::text AS duration_ms_sum,
      count(*) FILTER (WHERE r.outcome <> 'CANCELLED')::int AS sessions,
      COALESCE(sum(r.credits_spent), 0)::text AS credits,
      COALESCE(sum(r.reward_coins), 0)::text AS coins,
      count(*) FILTER (WHERE r.outcome <> 'CANCELLED' AND r.answer_mode = 'MULTIPLE_CHOICE')::int AS mc_runs,
      count(*) FILTER (WHERE r.outcome <> 'CANCELLED' AND r.answer_mode = 'TEXT_ENTRY')::int AS text_runs
    FROM runs r
    GROUP BY GROUPING SETS ((), (r.topic_id), (r.topic_id, r.answer_mode), (r.topic_id, r.difficulty),
                            (r.topic_id, r.answer_mode, r.difficulty))
    ORDER BY r.topic_id NULLS FIRST, r.answer_mode NULLS FIRST, r.difficulty NULLS FIRST`;
  // the all-topics row of an empty range is all zeros: return nothing instead
  if (!rows.some((r) => r.topic_id)) return [];
  const topicIds = [...new Set(rows.flatMap((r) => (r.topic_id ? [r.topic_id] : [])))];
  const [names, mastery, reports, media, firstPass] = await Promise.all([
    sql<{ topic_id: string; name: string; category: string }[]>`
      SELECT DISTINCT ON (t.topic_id) t.topic_id, t.name, t.category FROM content.release_topics t
      JOIN content.releases rl ON rl.release_id = t.release_id
      WHERE t.topic_id = ANY(${topicIds}::uuid[]) ORDER BY t.topic_id, rl.seq DESC`,
    masteryCounts(sql, topicIds, f),
    questionReports(sql, topicIds, f, v30),
    mediaAccuracy(sql, f, topicIds, v30),
    firstPassAttempts(sql, f, v30, v32),
  ]);
  const nameOf = new Map(names.map((n) => [n.topic_id, n]));
  return rows.map((r) => {
    const n = (v: string) => Number(v);
    const key = `${r.topic_id}|${r.answer_mode ?? ''}|${r.difficulty ?? ''}`;
    return {
      // topicId null = all topics together (players counted once across topics)
      topicId: r.topic_id,
      name: r.topic_id ? (nameOf.get(r.topic_id)?.name ?? null) : '全部主題',
      category: r.topic_id ? (nameOf.get(r.topic_id)?.category ?? null) : null,
      answerMode: r.answer_mode ?? 'ALL',
      difficulty: r.difficulty ?? 'ALL',
      players: r.players,
      firstTimePlayers: r.first_time_players,
      started: r.started,
      cancelled: r.cancelled,
      completed: r.completed,
      passed: r.passed,
      failed: r.completed - r.passed,
      abandoned: r.abandoned,
      completionRate: rate(r.completed, r.started, MIN.runs),
      passRate: rate(r.passed, r.completed, MIN.runs),
      playerPassRate: rate(r.passed_players, r.players, MIN.players),
      firstAttemptPassRate: rate(r.first_passed, r.first_completed, MIN.runs),
      threeStarRate: rate(r.three_star, r.completed, MIN.runs),
      abandonRate: rate(r.abandoned, r.started, MIN.runs),
      accuracy: rate(r.correct, r.answered, MIN.answers),
      timeoutRate: rate(r.timeouts, r.answered, MIN.answers),
      imageAccuracy: media.get(key) ?? rate(0, 0, MIN.answers),
      avgAnswerMs: avg(n(r.answer_ms_sum), r.answer_ms_n),
      avgSessionMs: avg(n(r.duration_ms_sum), r.sessions),
      avgAttemptsToFirstPass: firstPass.get(key) ?? null,
      mcShare: rate(r.mc_runs, r.started, MIN.runs),
      textShare: rate(r.text_runs, r.started, MIN.runs),
      creditsSpent: n(r.credits),
      rewardCoins: n(r.coins),
      masteryPlayers: r.difficulty ? null : (mastery.get(`${r.topic_id}|${r.answer_mode ?? ''}`) ?? 0),
      questionReports: r.answer_mode || r.difficulty ? null : (reports.get(r.topic_id ?? 'ALL') ?? 0),
    };
  });
}

/**
 * Average attempt number of each player's first pass of a tier (attempt numbers count all their earlier runs, also
 * those before the range). Only players whose first pass falls in the range are counted.
 */
async function firstPassAttempts(sql: AnySql, f: AnalyticsFilter, v30: boolean, v32 = false) {
  // From 0032 the runs of days before the horizon are gone: a pass on such a day is the counter's first_pass_day
  // (all runs, as before), and a later one is still in the facts.
  const firsts = v32
    ? sql`
    WITH firsts AS (
      SELECT d.topic_id, d.answer_mode, d.difficulty, d.user_id, min(d.min_pass_attempt) AS a
      FROM analytics.topic_player_daily d
      WHERE d.passed > 0 AND ${dailyWhere(sql, f)}
        AND NOT EXISTS (SELECT 1 FROM analytics.topic_runs o WHERE o.user_id = d.user_id AND o.topic_id = d.topic_id
          AND o.answer_mode = d.answer_mode AND o.difficulty = d.difficulty AND o.passed AND o.day < ${f.from}::date)
        AND NOT EXISTS (SELECT 1 FROM analytics.topic_player_tiers t WHERE t.user_id = d.user_id
          AND t.topic_id = d.topic_id AND t.answer_mode = d.answer_mode AND t.difficulty = d.difficulty
          AND t.first_pass_day < ${f.from}::date)
      GROUP BY 1, 2, 3, 4)`
    : sql`
    WITH firsts AS (
      SELECT f.topic_id, f.answer_mode, f.difficulty, f.user_id, min(f.attempt_no) AS a
      FROM analytics.topic_runs f
      WHERE f.passed AND ${runWhere(sql, f, v30)}
        AND NOT EXISTS (SELECT 1 FROM analytics.topic_runs o WHERE o.user_id = f.user_id AND o.topic_id = f.topic_id
          AND o.answer_mode = f.answer_mode AND o.difficulty = f.difficulty AND o.passed AND o.day < ${f.from}::date)
      GROUP BY 1, 2, 3, 4)`;
  const rows = await sql<
    { topic_id: string | null; answer_mode: string | null; difficulty: string | null; avg: string }[]
  >`
    ${firsts}
    SELECT topic_id, answer_mode, difficulty, round(avg(a), 2)::text AS avg FROM firsts
    GROUP BY GROUPING SETS ((), (topic_id), (topic_id, answer_mode), (topic_id, difficulty),
                            (topic_id, answer_mode, difficulty))`;
  return new Map(rows.map((r) => [`${r.topic_id}|${r.answer_mode ?? ''}|${r.difficulty ?? ''}`, Number(r.avg)]));
}

/** 9-star mastery (all three difficulties of an answer mode at 3 stars), as of now, by topic and answer mode. */
async function masteryCounts(sql: AnySql, topicIds: string[], f: AnalyticsFilter) {
  const rows = await sql<{ topic_id: string | null; answer_mode: string | null; n: number }[]>`
    WITH tiers AS (
      SELECT p.user_id, p.topic_id, p.answer_mode, p.difficulty, max(p.best_stars) AS stars
      FROM game.topic_progress p JOIN game.profiles pr ON pr.user_id = p.user_id
      WHERE p.topic_id = ANY(${topicIds}::uuid[]) AND pr.deleted_at IS NULL
        ${f.audience === 'GUEST' ? sql`AND pr.is_guest` : f.audience === 'REGISTERED' ? sql`AND NOT pr.is_guest` : sql``}
        AND NOT EXISTS (SELECT 1 FROM analytics.exclusions e WHERE e.revoked_at IS NULL AND e.kind = 'USER' AND e.target = p.user_id)
      GROUP BY 1, 2, 3, 4),
    mastered AS (
      SELECT user_id, topic_id, answer_mode FROM tiers GROUP BY 1, 2, 3 HAVING count(*) FILTER (WHERE stars = 3) = 3)
    SELECT topic_id, answer_mode, count(DISTINCT user_id)::int AS n FROM mastered
    GROUP BY GROUPING SETS ((), (topic_id), (topic_id, answer_mode))`;
  return new Map(rows.map((r) => [`${r.topic_id}|${r.answer_mode ?? ''}`, r.n]));
}

async function questionReports(sql: AnySql, topicIds: string[], f: AnalyticsFilter, v30: boolean) {
  const rows = await sql<{ topic_id: string | null; n: number }[]>`
    SELECT q.topic_id, count(DISTINCT rp.report_id)::int AS n
    FROM (SELECT DISTINCT topic_id, question_id, question_version_id
          FROM ${v30 ? sql`analytics.question_daily` : sql`analytics.topic_answers`}
          WHERE topic_id = ANY(${topicIds}::uuid[])) q
    JOIN game.reports rp ON rp.target_type = 'QUESTION'
      AND rp.target_id IN (q.question_id::text, q.question_version_id::text)
      AND (rp.created_at AT TIME ZONE ${TZ})::date BETWEEN ${f.from}::date AND ${f.to}::date
    GROUP BY GROUPING SETS ((), (q.topic_id))`;
  return new Map(rows.map((r) => [r.topic_id ?? 'ALL', r.n]));
}

async function mediaAccuracy(sql: AnySql, f: AnalyticsFilter, topicIds: string[], v30: boolean) {
  type Row = { topic_id: string | null; answer_mode: string | null; difficulty: string | null; n: number; c: number };
  const rows = v30
    ? await sql<Row[]>`
    SELECT a.topic_id, a.answer_mode, a.difficulty, COALESCE(sum(a.answered), 0)::int AS n,
      COALESCE(sum(a.correct), 0)::int AS c
    FROM ${questionDaily(sql, f, topicIds)} a
    WHERE a.prompt_type IN ('IMAGE', 'IMAGE_TEXT')
    GROUP BY GROUPING SETS ((), (a.topic_id), (a.topic_id, a.answer_mode), (a.topic_id, a.difficulty),
                            (a.topic_id, a.answer_mode, a.difficulty))`
    : await sql<Row[]>`
    SELECT a.topic_id, a.answer_mode, a.difficulty, count(*)::int AS n, count(*) FILTER (WHERE a.is_correct)::int AS c
    FROM analytics.topic_answers a JOIN analytics.topic_runs f ON f.run_id = a.run_id
    WHERE a.topic_id = ANY(${topicIds}::uuid[]) AND a.prompt_type IN ('IMAGE', 'IMAGE_TEXT') AND a.answer_kind IS NOT NULL
      AND f.outcome <> 'CANCELLED' AND ${runWhere(sql, f, false)}
    GROUP BY GROUPING SETS ((), (a.topic_id), (a.topic_id, a.answer_mode), (a.topic_id, a.difficulty),
                            (a.topic_id, a.answer_mode, a.difficulty))`;
  return new Map(
    rows.map((r) => [`${r.topic_id}|${r.answer_mode ?? ''}|${r.difficulty ?? ''}`, rate(r.c, r.n, MIN.answers)]),
  );
}

/** Runs and exact distinct players per day, ISO week (Monday) or month, Asia/Taipei. */
export async function topicTrend(sql: AnySql, f: AnalyticsFilter, period: 'day' | 'week' | 'month', byTopic = false) {
  checkFilter(f);
  const v30 = await aggregatesAvailable(sql);
  const v32 = await playerAggregateAvailable(sql);
  const unit = { day: 'day', week: 'week', month: 'month' }[period];
  // distinct players of a week or month are counted from the per-player rows, never by adding daily counts
  const body = v32
    ? sql`
    SELECT date_trunc(${unit}, d.day)::date::text AS period, ${byTopic ? sql`d.topic_id` : sql`NULL::uuid`} AS topic_id,
      count(DISTINCT d.user_id) FILTER (WHERE d.started > 0)::int AS players,
      COALESCE(sum(d.started), 0)::int AS started,
      COALESCE(sum(d.completed), 0)::int AS completed,
      COALESCE(sum(d.passed), 0)::int AS passed,
      COALESCE(sum(d.credits_spent), 0)::text AS credits
    FROM analytics.topic_player_daily d WHERE ${dailyWhere(sql, f)}
    GROUP BY 1, 2 ORDER BY 1, 2`
    : sql`
    SELECT date_trunc(${unit}, f.day)::date::text AS period, ${byTopic ? sql`f.topic_id` : sql`NULL::uuid`} AS topic_id,
      count(DISTINCT f.user_id) FILTER (WHERE f.outcome <> 'CANCELLED')::int AS players,
      count(*) FILTER (WHERE f.outcome <> 'CANCELLED')::int AS started,
      count(*) FILTER (WHERE f.outcome = 'COMPLETED')::int AS completed,
      count(*) FILTER (WHERE f.passed)::int AS passed,
      COALESCE(sum(f.credits_spent), 0)::text AS credits
    FROM analytics.topic_runs f WHERE ${runWhere(sql, f, v30)}
    GROUP BY 1, 2 ORDER BY 1, 2`;
  const rows = await sql<
    {
      period: string;
      topic_id: string | null;
      players: number;
      started: number;
      completed: number;
      passed: number;
      credits: string;
    }[]
  >`${body}`;
  return rows.map(({ topic_id, ...r }) => ({
    ...r,
    ...(byTopic ? { topicId: topic_id } : {}),
    credits: Number(r.credits),
    passRate: rate(r.passed, r.completed, MIN.runs),
  }));
}

export type QuestionFlag =
  | 'LOW_ACCURACY'
  | 'EASY_TOO_HARD'
  | 'HARD_TOO_EASY'
  | 'MANY_TIMEOUTS'
  | 'STRONG_WRONG_OPTION'
  | 'REPORTED';

/** Per question version in one topic: exposure, answers, accuracy, timing, option spread, reports, review date. */
export async function questionMetrics(sql: AnySql, f: AnalyticsFilter & { topicId: string }) {
  checkFilter(f);
  const v30 = await aggregatesAvailable(sql);
  type Row = {
    question_id: string;
    question_version_id: string;
    variant_id: string;
    answer_mode: string;
    difficulty: string;
    prompt_type: string;
    shown: number;
    answered: number;
    correct: number;
    wrong: number;
    timeouts: number;
    passes: number;
    ms_sum: string;
    ms_n: number;
    correct_option: string | null;
    verified_at: Date | null;
    reports: number;
  };
  const lookups = (v: ReturnType<AnySql>, qv: ReturnType<AnySql>, q: ReturnType<AnySql>) => sql`
      (SELECT vo.option_id FROM content.variant_options vo WHERE vo.variant_id = ${v} AND vo.is_correct) AS correct_option,
      (SELECT x.verified_at FROM content.question_versions x WHERE x.question_version_id = ${qv}) AS verified_at,
      (SELECT count(*)::int FROM game.reports rp WHERE rp.target_type = 'QUESTION'
         AND rp.target_id IN (${q}::text, ${qv}::text)
         AND (rp.created_at AT TIME ZONE ${TZ})::date BETWEEN ${f.from}::date AND ${f.to}::date) AS reports`;
  // From 0030 the per-question report reads the daily aggregate (DBL-09: detail is deleted after 30 days)
  const rows = v30
    ? await sql<Row[]>`
    SELECT a.question_id, a.question_version_id, a.variant_id, a.answer_mode, a.difficulty, a.prompt_type,
      sum(a.shown)::int AS shown, sum(a.answered)::int AS answered, sum(a.correct)::int AS correct,
      sum(a.wrong)::int AS wrong, sum(a.timeouts)::int AS timeouts, sum(a.passes)::int AS passes,
      sum(a.ms_sum)::text AS ms_sum, sum(a.ms_n)::int AS ms_n,
      ${lookups(sql`a.variant_id`, sql`a.question_version_id`, sql`a.question_id`)}
    FROM ${questionDaily(sql, f, [f.topicId])} a
    GROUP BY a.question_id, a.question_version_id, a.variant_id, a.answer_mode, a.difficulty, a.prompt_type
    HAVING sum(a.shown) <> 0 OR sum(a.answered) <> 0
    ORDER BY sum(a.shown) DESC, a.question_id`
    : await sql<Row[]>`
    SELECT a.question_id, a.question_version_id, a.variant_id, a.answer_mode, a.difficulty, a.prompt_type,
      count(*)::int AS shown,
      count(a.answer_kind)::int AS answered,
      count(*) FILTER (WHERE a.is_correct)::int AS correct,
      count(*) FILTER (WHERE a.answer_kind IN ('OPTION', 'TEXT') AND NOT a.is_correct)::int AS wrong,
      count(*) FILTER (WHERE a.answer_kind = 'TIMEOUT')::int AS timeouts,
      count(*) FILTER (WHERE a.answer_kind = 'PASS')::int AS passes,
      COALESCE(sum(a.elapsed_ms) FILTER (WHERE a.answer_kind IN ('OPTION', 'TEXT')), 0)::text AS ms_sum,
      count(a.elapsed_ms) FILTER (WHERE a.answer_kind IN ('OPTION', 'TEXT'))::int AS ms_n,
      ${lookups(sql`a.variant_id`, sql`a.question_version_id`, sql`a.question_id`)}
    FROM analytics.topic_answers a JOIN analytics.topic_runs f ON f.run_id = a.run_id
    WHERE a.topic_id = ${f.topicId}::uuid AND f.outcome <> 'CANCELLED' AND ${runWhere(sql, f, false)}
      ${f.mediaType ? sql`AND a.prompt_type = ${f.mediaType}` : sql``}
    GROUP BY a.question_id, a.question_version_id, a.variant_id, a.answer_mode, a.difficulty, a.prompt_type
    ORDER BY count(*) DESC, a.question_id`;
  const picks = v30
    ? await sql<{ variant_id: string; option_id: string; n: number }[]>`
    SELECT a.variant_id, o.key AS option_id, sum(o.value::int)::int AS n
    FROM ${questionDaily(sql, f, [f.topicId])} a, jsonb_each_text(a.option_counts) o
    GROUP BY 1, 2 HAVING sum(o.value::int) <> 0`
    : await sql<{ variant_id: string; option_id: string; n: number }[]>`
    SELECT a.variant_id, a.option_id, count(*)::int AS n
    FROM analytics.topic_answers a JOIN analytics.topic_runs f ON f.run_id = a.run_id
    WHERE a.topic_id = ${f.topicId}::uuid AND a.option_id IS NOT NULL AND f.outcome <> 'CANCELLED' AND ${runWhere(sql, f, false)}
      ${f.mediaType ? sql`AND a.prompt_type = ${f.mediaType}` : sql``}
    GROUP BY 1, 2`;
  const optionsOf = new Map<string, Record<string, number>>();
  for (const p of picks) optionsOf.set(p.variant_id, { ...optionsOf.get(p.variant_id), [p.option_id]: p.n });
  return rows.map((r) => {
    const judged = r.answered; // includes timeouts and passes: both count as not correct
    const accuracy = rate(r.correct, judged, MIN.answers);
    const flags: QuestionFlag[] = [];
    if (accuracy.rate !== null) {
      if (accuracy.rate < 0.3) flags.push('LOW_ACCURACY');
      if (r.difficulty === 'EASY' && accuracy.rate < 0.5) flags.push('EASY_TOO_HARD');
      if (r.difficulty === 'HARD' && accuracy.rate > 0.95) flags.push('HARD_TOO_EASY');
      if (r.timeouts / judged > 0.25) flags.push('MANY_TIMEOUTS');
    }
    const opts = optionsOf.get(r.variant_id) ?? {};
    const picks = Object.values(opts).reduce((a, b) => a + b, 0);
    const topWrong = Object.entries(opts)
      .filter(([id]) => id !== r.correct_option)
      .reduce((m, [, n]) => Math.max(m, n), 0);
    if (picks >= MIN.answers && topWrong / picks > 0.4 && topWrong > (opts[r.correct_option ?? ''] ?? 0))
      flags.push('STRONG_WRONG_OPTION');
    if (r.reports >= 3) flags.push('REPORTED');
    return {
      questionId: r.question_id,
      questionVersionId: r.question_version_id,
      variantId: r.variant_id,
      answerMode: r.answer_mode,
      difficulty: r.difficulty,
      promptType: r.prompt_type,
      shown: r.shown,
      answered: r.answered,
      correct: r.correct,
      wrong: r.wrong,
      timeouts: r.timeouts,
      passes: r.passes,
      accuracy,
      avgAnswerMs: avg(Number(r.ms_sum), r.ms_n),
      optionCounts: opts,
      correctOptionId: r.correct_option,
      reports: r.reports,
      lastReviewedAt: r.verified_at?.toISOString() ?? null,
      flags,
    };
  });
}

/** Fixed windows for the Directus projection (7/30/90 days and all time up to today, Asia/Taipei). */
export function windowsFor(now: number) {
  const today = dayKey(now, TZ);
  const back = (d: number) => dayKey(now - (d - 1) * 86_400_000, TZ);
  return [
    { window: 'D7', from: back(7), to: today },
    { window: 'D30', from: back(30), to: today },
    { window: 'D90', from: back(90), to: today },
    { window: 'ALL', from: '2020-01-01', to: today },
  ] as const;
}

/** Flattens metric rows for CSV: rates become a percentage (or empty below the sample minimum) plus n. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '';
  // Treat source text separately from numeric metrics. CSV quoting alone does not stop formula interpretation.
  // https://owasp.org/www-community/attacks/CSV_Injection
  const safeText = (s: string) => (/^[\t\r\n]/.test(s) || /^[=+\-@＝＋－＠]/.test(s.trimStart()) ? `'${s}` : s);
  const flat = rows.map((row) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v && typeof v === 'object' && 'rate' in (v as object)) {
        const r = v as Rate;
        out[k] = r.rate === null ? '' : (r.rate * 100).toFixed(1);
        out[`${k}_n`] = String(r.den);
      } else if (v && typeof v === 'object') out[k] = JSON.stringify(v);
      else if (v === null || v === undefined) out[k] = '';
      else out[k] = typeof v === 'number' || typeof v === 'boolean' ? String(v) : safeText(String(v));
    }
    return out;
  });
  const cols = Object.keys(flat[0]!);
  const esc = (s: string) => (/[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return (
    [cols.map((c) => esc(safeText(c))).join(','), ...flat.map((r) => cols.map((c) => esc(r[c] ?? '')).join(','))].join(
      '\n',
    ) + '\n'
  );
}
