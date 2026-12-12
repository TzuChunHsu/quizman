/**
 * Solo per-question hot path (docs/PERFORMANCE_BENCHMARK.md §solo v3).
 *
 * Opening a question and answering it are the two requests every solo question makes. Their common case writes the
 * same rows, with the same values, as the locked path in solo.ts, in two round trips instead of eight to ten:
 *
 *   1. one read: the run, the caller's ban and deletion state (the auth middleware skips its profile read for these
 *      two routes), the plan row, the active pointer and kill switches (open), the answer rate-limit counter (answer),
 *      and the release config or variant content only when this isolate has not cached them;
 *   2. one write statement whose CTEs change every row, guarded by the revision read in step 1. One statement is
 *      atomic on its own, so no BEGIN/COMMIT round trips are needed. If another request changed the run in between
 *      (the revision moved, or a locked transaction held the row), the statement changes nothing and the request
 *      falls back to the locked path, which then decides exactly as before (replay, CONFLICT, timeout).
 *
 * Anything that is not the common case (expired timers, idle or session limits, revive offers, level clears,
 * checkpoints, settlement, planning a new level, a retry of an open question, an answer replay, a second answer)
 * returns null, and the route runs the locked path unchanged. Judging, deadlines, scoring and the engine step are the
 * same functions as in the locked path; nothing about rules, rewards or anti-cheat changes.
 *
 * Bytes: the read returns one column holding a JSON array (no per-column RowDescription, no column names), the
 * caller's user id is compared in SQL, and the run row itself is left out when this isolate already holds the row at
 * the same revision (every change to an active run bumps its revision; see RunSnapshots). Correct answers never
 * leave the server: the variant content that may ride along is only cached here, and the reveal is sent after
 * judging, as before.
 */
import type { AnySql } from '@ka/db';
import { applyClassicAnswer, type Difficulty } from '@ka/game-engine';
import { ApiError, type AnswerSubmission, type GameConfig } from '@ka/shared';
import { assertNotMaintenance } from '../lib/guards';
import { ephemeralLimiterAvailable } from '../lib/ratelimit';
import { ACTIVE_POINTER_COLUMNS, applyActivePointer } from './config-provider';
import { cachedReleaseIds, primeReleaseConfig, publicQuestion, releaseConfig, revealFor } from './content';
import { judgeSubmission, loadVariantKey } from './judge';
import { isClassic, runDto, type Judged, type PlanRow, type RunRow, type SoloCtx, type TopicEngineState } from './solo';
import {
  VARIANT_SELECT,
  cachedRunVariants,
  hasVariant,
  rememberRow,
  rememberRunVariants,
  type VariantRow,
} from './variant-cache';

// ------------------------------------------------------------------ run snapshots

/**
 * The run row as this isolate last wrote it on the hot path, keyed by run id. A snapshot is only used when the
 * database reports the same revision: every write that changes an active run's fields goes through saveRun() or the
 * hot write, and both bump the revision (insertPlan's planned_count and settle()'s settlement are written in the same
 * transaction as a saveRun(); lifecycle trims only ended runs, which never take the hot path).
 */
const SNAPSHOT_MAX = 5000;
const snapshots = new Map<string, RunRow>();
function rememberSnapshot(run: RunRow) {
  snapshots.delete(run.run_id);
  snapshots.set(run.run_id, run);
  while (snapshots.size > SNAPSHOT_MAX) snapshots.delete(snapshots.keys().next().value!);
}
/** Tests only. */
export function clearRunSnapshots() {
  snapshots.clear();
}

// ------------------------------------------------------------------ packed run row

const RUN_FIELDS = [
  'run_id',
  'user_id',
  'mode',
  'answer_mode',
  'topic_id',
  'difficulty',
  'release_id',
  'config_hash',
  'ruleset',
  'state',
  'engine_state',
  'revision',
  'question_index',
  'planned_count',
  'revive_deadline_at',
  'last_activity_at',
  'started_at',
  'finished_at',
  'finish_reason',
  'score',
  'correct',
  'levels_cleared',
  'revives_used',
  'stars',
] as const;
const RUN_DATES = new Set(['revive_deadline_at', 'last_activity_at', 'started_at', 'finished_at']);

/** json_build_array of the run columns (settlement is never needed here: finished runs take the locked path). */
const RUN_JSON = (sql: AnySql) => sql.unsafe(`json_build_array(${RUN_FIELDS.map((f) => `r.${f}`).join(', ')})`);

function decodeRun(arr: unknown[]): RunRow {
  const o: Record<string, unknown> = {};
  RUN_FIELDS.forEach((f, i) => {
    const v = arr[i];
    o[f] = RUN_DATES.has(f) && v !== null ? new Date(v as string) : v;
  });
  o.score = Number(o.score);
  o.settlement = null;
  return o as unknown as RunRow;
}

const d = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string));

interface Hot {
  found: boolean;
  owner: boolean;
  revision: number;
  state: RunRow['state'];
  questionIndex: number;
  releaseId: string;
  profFound: boolean;
  bannedUntil: Date | null;
  deletedAt: Date | null;
  plan: PlanRow | null;
  answered: boolean;
  limiterHits: number | null;
  active: { release_id: string; config_hash: string; flags: { flag: string; enabled: boolean }[] } | null;
  relConfig: unknown;
  variant: VariantRow | null;
  run: unknown[] | null;
}

/**
 * Positions of the packed read (one json_build_array). Keep in step with HOT_SELECT below; hot-path.db.test.ts
 * checks the decoded values against the locked path's reads.
 */
function decodeHot(a: unknown[], runId: string): Hot {
  const plan: PlanRow | null =
    a[9] !== null
      ? {
          run_id: runId,
          variant_id: a[9] as string,
          question_index: a[10] as number,
          question_id: a[11] as string,
          fact_family_id: a[12] as string,
          difficulty: a[13] as Difficulty,
          category: a[14] as string,
          option_order: a[15] as string[] | null,
          limit_ms: a[16] as number,
          opened_at: d(a[17]),
          deadline_at: d(a[18]),
        }
      : null;
  return {
    found: a[0] as boolean,
    owner: a[1] as boolean,
    revision: a[2] as number,
    state: a[3] as RunRow['state'],
    questionIndex: a[4] as number,
    releaseId: a[5] as string,
    profFound: a[6] as boolean,
    bannedUntil: d(a[7]),
    deletedAt: d(a[8]),
    plan,
    answered: a[19] as boolean,
    limiterHits: a[20] as number | null,
    active: a[21] !== null ? { release_id: a[21] as string, config_hash: a[22] as string, flags: a[23] as [] } : null,
    relConfig: a[24],
    variant: a[25] as VariantRow | null,
    run: a[26] as unknown[] | null,
  };
}

/** Same checks as the middleware's assertActive() and lockRun()'s owner check. */
function assertHotCaller(h: Hot, now: number) {
  if (!h.found || !h.owner) throw new ApiError('NOT_FOUND', 'run not found');
  if (!h.profFound) throw new ApiError('UNAUTHORIZED', 'account not found');
  if (h.deletedAt) throw new ApiError('UNAUTHORIZED', 'account deleted');
  if (h.bannedUntil && h.bannedUntil.getTime() > now)
    throw new ApiError('BANNED', 'account suspended', { until: h.bannedUntil.toISOString() });
}

/** The run row: the snapshot when the revision matches, else the copy the read returned. */
function runOf(h: Hot, runId: string): RunRow {
  if (h.run) return decodeRun(h.run);
  const snap = snapshots.get(runId);
  if (!snap || snap.revision !== h.revision) throw new Error('hot path: snapshot missing'); // cannot happen: see read
  return snap;
}

/** Reconcile would change nothing for this run at this time (no timer has expired). */
function noTimerDue(cfg: GameConfig, run: RunRow, plan: PlanRow | null, now: number): boolean {
  if (run.state === 'QUESTION_OPEN') return !!plan?.deadline_at && now <= plan.deadline_at.getTime();
  if (run.state === 'REVEAL' || run.state === 'NEXT_READY')
    return (
      now - run.last_activity_at.getTime() <= cfg.classic.idleTimeoutMs &&
      now - run.started_at.getTime() <= cfg.classic.maxSessionMs
    );
  return false;
}

async function hotReleaseConfig(sql: AnySql, h: Hot): Promise<GameConfig> {
  if (h.relConfig) primeReleaseConfig(h.releaseId, h.relConfig);
  return releaseConfig(sql, h.releaseId);
}

// ------------------------------------------------------------------ open

/**
 * Open the next planned question in two round trips. Returns null when the request needs the locked path.
 * Throws the same errors as openNext for a foreign run, a blocked account and maintenance.
 */
export async function openNextHot(ctx: SoloCtx, userId: string, runId: string, expectedRevision: number) {
  const { sql, now } = ctx;
  const snapRev = snapshots.get(runId)?.revision ?? -1;
  const known = cachedRunVariants(runId);
  const [row] = await sql<{ h: unknown[] }[]>`
    SELECT json_build_array(
      r.run_id IS NOT NULL, r.user_id = ${userId}, r.revision, r.state, r.question_index, r.release_id,
      pr.user_id IS NOT NULL, pr.banned_until, pr.deleted_at,
      q.variant_id, q.question_index, qv.question_id, qv.fact_family_id, v.difficulty, qv.primary_category,
      q.option_order, q.limit_ms, q.opened_at, q.deadline_at,
      false, NULL::int,
      ap.ap_release_id, ap.ap_config_hash, ap.ap_flags,
      CASE WHEN r.release_id = ANY(${cachedReleaseIds()}::text[]) THEN NULL
           ELSE (SELECT rel.config FROM content.releases rel WHERE rel.release_id = r.release_id) END,
      CASE WHEN q.variant_id IS NULL OR q.variant_id = ANY(${known}::uuid[]) THEN NULL
           ELSE (SELECT row_to_json(vx) FROM (${VARIANT_SELECT(sql)} WHERE av.variant_id = q.variant_id) vx) END,
      CASE WHEN r.revision = ${snapRev} THEN NULL ELSE ${RUN_JSON(sql)} END) AS h
    FROM (SELECT ${ACTIVE_POINTER_COLUMNS(sql, now)}) ap
    LEFT JOIN game.solo_runs r ON r.run_id = ${runId}
    LEFT JOIN game.profiles pr ON pr.user_id = r.user_id
    LEFT JOIN game.solo_question_plan q ON q.run_id = r.run_id AND q.question_index = r.question_index
    LEFT JOIN content.answer_variants v ON v.variant_id = q.variant_id
    LEFT JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id`;
  const h = decodeHot(row!.h, runId);
  assertHotCaller(h, now);
  if (!h.active) throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active content release');
  assertNotMaintenance((await applyActivePointer(sql, now, h.active)).config);
  if (h.variant) rememberRow(h.variant);
  const cfg = await hotReleaseConfig(sql, h);
  const run = runOf(h, runId);
  const plan = h.plan;
  if (run.state !== 'NEXT_READY' && run.state !== 'REVEAL') return null;
  if (run.revision !== expectedRevision || !plan || plan.opened_at || !noTimerDue(cfg, run, plan, now)) return null;
  const opened = new Date(now);
  const deadline = new Date(now + plan.limit_ms);
  // the same rows and values as openNext: plan opened, exposure recorded, run saved (state, revision, last activity)
  const [w] = await sql<{ n: number }[]>`
    WITH upd AS (
      UPDATE game.solo_runs SET state = 'QUESTION_OPEN', revision = ${run.revision + 1}, last_activity_at = ${opened}
      WHERE run_id = ${run.run_id} AND revision = ${run.revision} AND state = ${run.state} AND question_index = ${run.question_index}
      RETURNING run_id),
    opened AS (
      UPDATE game.solo_question_plan SET opened_at = ${opened}, deadline_at = ${deadline}
      WHERE run_id = (SELECT run_id FROM upd) AND question_index = ${plan.question_index} AND opened_at IS NULL
      RETURNING question_index),
    exposure AS (
      INSERT INTO game.question_exposures (user_id, context_id, question_index, question_id, fact_family_id, topic_id, answer_mode, difficulty)
      SELECT ${run.user_id}, ${run.run_id}, o.question_index, ${plan.question_id}, ${plan.fact_family_id}, ${run.topic_id}, ${run.answer_mode}, ${plan.difficulty}
      FROM opened o
      ON CONFLICT DO NOTHING)
    SELECT (SELECT count(*) FROM upd)::int AS n`;
  if (!w || w.n !== 1) return null;
  const next: RunRow = { ...run, state: 'QUESTION_OPEN', revision: run.revision + 1, last_activity_at: opened };
  rememberSnapshot(next);
  rememberRunVariants(runId, [plan.variant_id]);
  return {
    run: runDto(cfg, next),
    question: await publicQuestion(sql, cfg, { ...plan, opened_at: opened, deadline_at: deadline }, ctx.media, now),
  };
}

// ------------------------------------------------------------------ answer

/** The answer limiter (same table, key and window as rateLimit(actor, 'answer', 120, 60 s)). */
export const ANSWER_LIMIT = { bucket: 'answer', limit: 120, windowMs: 60_000 } as const;

/**
 * Judge an answer in two round trips. Returns null when the request needs the locked path (which then re-reads under
 * the row lock and decides; the limiter hit is already counted, as before). Throws RATE_LIMITED, NOT_FOUND, BANNED,
 * ANSWER_MODE_MISMATCH and judgeSubmission's payload errors exactly like the locked path.
 */
export async function submitAnswerHot(ctx: SoloCtx, userId: string, runId: string, sub: AnswerSubmission) {
  const { sql, now } = ctx;
  const windowStart = new Date(Math.floor(now / ANSWER_LIMIT.windowMs) * ANSWER_LIMIT.windowMs);
  const limiter = (await ephemeralLimiterAvailable(sql, now)) ? sql`ops.rate_limits_ephemeral` : sql`ops.rate_limits`;
  const snapRev = snapshots.get(runId)?.revision ?? -1;
  const needVariant = !hasVariant(sub.variantId);
  // the limiter CTE runs once per call even when the run does not exist, as rateLimit() did before the route ran
  const [row] = await sql<{ h: unknown[] }[]>`
    WITH rl AS (
      INSERT INTO ${limiter} AS t (actor, bucket, window_start, hits) VALUES (${userId}, ${ANSWER_LIMIT.bucket}, ${windowStart}, 1)
      ON CONFLICT (actor, bucket, window_start) DO UPDATE SET hits = t.hits + 1
      RETURNING hits)
    SELECT json_build_array(
      r.run_id IS NOT NULL, r.user_id = ${userId}, r.revision, r.state, r.question_index, r.release_id,
      pr.user_id IS NOT NULL, pr.banned_until, pr.deleted_at,
      pl.variant_id, pl.question_index, pl.question_id, pl.fact_family_id, pl.difficulty, pl.category,
      pl.option_order, pl.limit_ms, pl.opened_at, pl.deadline_at,
      pl.a_question_index IS NOT NULL, (SELECT hits FROM rl),
      NULL, NULL, NULL,
      CASE WHEN r.release_id = ANY(${cachedReleaseIds()}::text[]) THEN NULL
           ELSE (SELECT rel.config FROM content.releases rel WHERE rel.release_id = r.release_id) END,
      CASE WHEN ${needVariant} THEN (SELECT row_to_json(vx) FROM (${VARIANT_SELECT(sql)} WHERE av.variant_id = ${sub.variantId}) vx) END,
      CASE WHEN r.revision = ${snapRev} THEN NULL ELSE ${RUN_JSON(sql)} END) AS h
    FROM (SELECT 1) one
    LEFT JOIN game.solo_runs r ON r.run_id = ${runId}
    LEFT JOIN game.profiles pr ON pr.user_id = r.user_id
    LEFT JOIN LATERAL (
      SELECT q.variant_id, q.question_index, qv.question_id, qv.fact_family_id, v.difficulty, qv.primary_category AS category,
             q.option_order, q.limit_ms, q.opened_at, q.deadline_at, a.question_index AS a_question_index
      FROM game.solo_question_plan q
      JOIN content.answer_variants v ON v.variant_id = q.variant_id
      JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id
      LEFT JOIN game.solo_answers a ON a.run_id = q.run_id AND a.question_index = q.question_index
      WHERE q.run_id = r.run_id AND q.variant_id = ${sub.variantId} AND qv.question_id = ${sub.questionId}) pl ON true`;
  const h = decodeHot(row!.h, runId);
  if (h.limiterHits !== null && h.limiterHits > ANSWER_LIMIT.limit)
    throw new ApiError('RATE_LIMITED', 'too many requests', {
      retryAfterMs: windowStart.getTime() + ANSWER_LIMIT.windowMs - now,
    });
  assertHotCaller(h, now);
  if (h.variant) rememberRow(h.variant);
  const cfg = await hotReleaseConfig(sql, h);
  const run = runOf(h, runId);
  const plan = h.plan;
  if (sub.answerMode !== run.answer_mode) throw new ApiError('ANSWER_MODE_MISMATCH', 'run answer mode differs');
  if (!plan) return null; // the locked path reports INVALID_STATE (not part of this run)
  if (h.answered || run.state !== 'QUESTION_OPEN' || plan.question_index !== run.question_index) return null;
  if (run.revision !== sub.expectedRevision || !noTimerDue(cfg, run, plan, now)) return null;
  const key = await loadVariantKey(sql, plan.variant_id);
  const j = judgeSubmission(cfg, key, sub); // empty text → INVALID_ANSWER_PAYLOAD (question stays open), as before
  const elapsed = now - plan.opened_at!.getTime();
  const judged: Judged = { correct: j.correct, kind: j.kind, elapsedMs: elapsed, limitMs: plan.limit_ms };
  // the engine step of applyJudged without side effects; a step with side effects goes the locked path
  let patch: Partial<RunRow>;
  let events: Record<string, unknown>[] = [];
  if (isClassic(run)) {
    const r = applyClassicAnswer(cfg.classic, run.engine_state, judged);
    if (r.state.status !== 'PLAYING' || r.events.some((e) => e.type !== 'LIFE_LOST')) return null;
    events = r.events;
    patch = {
      engine_state: r.state,
      state: 'REVEAL',
      question_index: run.question_index + 1,
      score: r.state.score,
      correct: r.state.correctAnswers,
      levels_cleared: r.state.levelsCleared,
      revive_deadline_at: null,
      finished_at: null,
      finish_reason: null,
    };
  } else {
    const t = run.engine_state as TopicEngineState;
    const nextT: TopicEngineState = {
      ...t,
      answered: t.answered + 1,
      correct: t.correct + (j.correct ? 1 : 0),
      streak: j.correct ? t.streak + 1 : 0,
    };
    if (nextT.answered >= nextT.questionCount) return null; // finishing settles: locked path
    patch = {
      engine_state: nextT,
      state: 'REVEAL',
      question_index: run.question_index + 1,
      correct: nextT.correct,
      stars: null,
      finished_at: null,
      finish_reason: null,
    };
  }
  const next: RunRow = { ...run, ...patch, revision: run.revision + 1, last_activity_at: new Date(now) };
  let w: { u: number; i: number } | undefined;
  try {
    [w] = await sql<{ u: number; i: number }[]>`
      WITH upd AS (
        UPDATE game.solo_runs SET
          state = ${next.state}, engine_state = ${sql.json(next.engine_state as never)}, revision = ${next.revision},
          question_index = ${next.question_index}, revive_deadline_at = ${next.revive_deadline_at}, last_activity_at = ${next.last_activity_at},
          finished_at = ${next.finished_at}, finish_reason = ${next.finish_reason}, score = ${next.score}, correct = ${next.correct},
          levels_cleared = ${next.levels_cleared}, revives_used = ${next.revives_used}, stars = ${next.stars}
        WHERE run_id = ${run.run_id} AND revision = ${run.revision} AND state = 'QUESTION_OPEN' AND question_index = ${run.question_index}
        RETURNING run_id),
      ins AS (
        INSERT INTO game.solo_answers (run_id, question_index, answer_kind, option_id, private_text, matched, is_correct, received_at, elapsed_ms, request_id)
        SELECT u.run_id, ${plan.question_index}, ${j.kind}, ${j.optionId}, ${j.privateText}, ${j.matched}, ${j.correct}, ${new Date(now)}, ${elapsed}, ${sub.requestId}
        FROM upd u
        RETURNING 1)
      SELECT (SELECT count(*) FROM upd)::int AS u, (SELECT count(*) FROM ins)::int AS i`;
  } catch (e) {
    // a concurrent answer to the same question won the primary key: the whole statement rolled back; the locked path
    // reports the replay or CONFLICT exactly as it would have
    if ((e as { code?: string }).code === '23505') return null;
    throw e;
  }
  if (!w || w.u !== 1 || w.i !== 1) return null;
  rememberSnapshot(next);
  return {
    replayed: false,
    correct: j.correct,
    kind: j.kind,
    yourAnswer: j.kind === 'TEXT' ? j.privateText : j.optionId,
    elapsedMs: elapsed,
    reveal: await revealFor(sql, plan.variant_id),
    run: runDto(cfg, next),
    events,
    settlement: null,
  };
}
