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
import { applyClassicAnswer, levelForXp, stageForLevel, type Difficulty } from '@ka/game-engine';
import { ApiError, dayKey, type AnswerSubmission, type GameConfig } from '@ka/shared';
import { assertNotMaintenance } from '../lib/guards';
import { ephemeralLimiterAvailable } from '../lib/ratelimit';
import { ACTIVE_POINTER_COLUMNS, applyActivePointer, loadActiveConfig } from './config-provider';
import { cachedReleaseIds, primeReleaseConfig, publicQuestion, releaseConfig, revealFor } from './content';
import { judgeSubmission, loadVariantKey } from './judge';
import { planClassicLevel } from './plans';
import {
  submitAnswer,
  isClassic,
  runDto,
  slimPlanRows,
  type Judged,
  type PlanRow,
  type RunRow,
  type SoloCtx,
  type TopicEngineState,
} from './solo';
import {
  VARIANT_SELECT,
  cachedRunVariants,
  prefetchVariants,
  hasVariant,
  rememberRow,
  rememberRunVariants,
  type VariantRow,
} from './variant-cache';
import { rememberSnapshot, snapshotOf } from './run-snapshots';
import { int64At, unpackBase64, uuidAt } from '../lib/packed';

export { clearRunSnapshots } from './run-snapshots';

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

/** Answer read only (classic), positions 27 to 30: profile XP and level, this level's XP marker, today's XP counter. */
interface HotXp {
  total: number;
  level: number;
  once: number | null;
  today: number | null;
}
const decodeXp = (a: unknown[]): HotXp | null =>
  a[27] !== null && a[27] !== undefined
    ? { total: a[27] as number, level: a[28] as number, once: a[29] as number | null, today: a[30] as number | null }
    : null;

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
function runOf(h: Hot, snap: RunRow | undefined): RunRow {
  if (h.run) return decodeRun(h.run);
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

// A committed open is valid only for that specific snapshot object. Eviction, another isolate or any
// revision change falls back to the packed read. No additional retained runs and no answer keys here.
const openedPlans = new WeakMap<RunRow, PlanRow>();

// ------------------------------------------------------------------ open

/**
 * Open the next planned question in two round trips. Returns null when the request needs the locked path.
 * Throws the same errors as openNext for a foreign run, a blocked account and maintenance.
 */
export async function openNextHot(ctx: SoloCtx, userId: string, runId: string, expectedRevision: number) {
  const { sql, now } = ctx;
  // Keep the exact object we sent the revision for, even if another request advances the cache while awaiting SQL.
  const snapshot = snapshotOf(runId);
  const snapRev = snapshot?.revision ?? -1;
  const known = cachedRunVariants(runId);
  // pool.recentGlobal of the active config; checked against the run's release config before it is used
  const recentLimit = (await loadActiveConfig(sql, now, { maxAgeMs: 3_600_000 })).config.pool.recentGlobal;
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
      CASE WHEN r.revision = ${snapRev} THEN NULL ELSE ${RUN_JSON(sql)} END,
      ${recentLimit}::int,
      CASE WHEN q.variant_id IS NULL AND r.mode = 'CLASSIC' THEN (
        SELECT json_build_array(
                 coalesce(string_agg(encode(uuid_send(qv2.question_id) || uuid_send(qv2.fact_family_id), 'base64'), ''
                                     ORDER BY q2.question_index), ''),
                 coalesce(json_agg(qv2.primary_category ORDER BY q2.question_index), '[]'))
        FROM game.solo_question_plan q2
        JOIN content.answer_variants v2 ON v2.variant_id = q2.variant_id
        JOIN content.question_versions qv2 ON qv2.question_version_id = v2.question_version_id
        WHERE q2.run_id = r.run_id) END,
      CASE WHEN q.variant_id IS NULL AND r.mode = 'CLASSIC' THEN (
        SELECT coalesce(string_agg(encode(uuid_send(x.question_id) || uuid_send(x.fact_family_id)
                                          || int8send(floor(extract(epoch FROM x.exposed_at) * 1000)::bigint), 'base64'), ''), '')
        FROM (SELECT x.question_id, x.fact_family_id, x.exposed_at, x.context_id FROM game.question_exposures x
              WHERE x.user_id = r.user_id ORDER BY x.exposed_at DESC LIMIT ${recentLimit}) x
        -- this run's own exposures are left out after the LIMIT: their questions and families are in the plan rows
        -- above, which the planner excludes outright, so their recency can never change a pick
        WHERE x.context_id IS DISTINCT FROM r.run_id) END,
      CASE WHEN q.variant_id IS NULL AND r.mode = 'CLASSIC' THEN (
        SELECT coalesce(json_agg(rq.question_id), '[]') FROM content.revoked_questions rq) END) AS h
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
  if (cfg.flags.longTermExposure) return null; // the locked path commits the question and bitmap together
  const run = runOf(h, snapshot);
  const plan = h.plan;
  if (run.state !== 'NEXT_READY' && run.state !== 'REVEAL') return null;
  if (run.revision !== expectedRevision || !noTimerDue(cfg, run, plan, now)) return null;
  if (!plan) return planAndOpenHot(ctx, cfg, run, row!.h, recentLimit);
  if (plan.opened_at) return null;
  const opened = new Date(now);
  const deadline = new Date(now + plan.limit_ms);
  // the same rows and values as openNext: plan opened, exposure recorded, run saved (state, revision, last activity)
  const [w] = await sql<{ n: number }[]>`
    WITH locked_run AS MATERIALIZED (
      SELECT run_id FROM game.solo_runs WHERE run_id = ${run.run_id} AND revision = ${run.revision} FOR UPDATE
    ), active AS MATERIALIZED (
      SELECT l.run_id FROM locked_run l
      JOIN game.profiles p ON p.user_id = ${run.user_id} AND p.deleted_at IS NULL
      FOR NO KEY UPDATE OF p
    ), upd AS (
      UPDATE game.solo_runs SET state = 'QUESTION_OPEN', revision = ${run.revision + 1}, last_activity_at = ${opened}
      WHERE run_id = (SELECT run_id FROM active) AND revision = ${run.revision} AND state = ${run.state} AND question_index = ${run.question_index}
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
  openedPlans.set(next, { ...plan, opened_at: opened, deadline_at: deadline });
  rememberSnapshot(next);
  rememberRunVariants(runId, [plan.variant_id]);
  return {
    run: runDto(cfg, next),
    question: await publicQuestion(sql, cfg, { ...plan, opened_at: opened, deadline_at: deadline }, ctx.media, now),
  };
}

// ------------------------------------------------------------------ open with planning (classic, new level)

/**
 * openNext's planning branch for a classic run whose next question is not planned yet (the first question of a new
 * level): the same planClassicLevel() call with the inputs the open's read already returned (the run's earlier plan
 * rows, the player's recent exposure, the denylist), then one statement that inserts the level's plan rows, opens the
 * first, records its exposure and saves the run, guarded by the revision. Pool exhaustion, a stale read or a
 * conflicting insert returns null, and the locked path plans under the row lock instead.
 */
async function planAndOpenHot(ctx: SoloCtx, cfg: GameConfig, run: RunRow, a: unknown[], recentLimit: number) {
  const { sql, now } = ctx;
  if (!isClassic(run) || a[28] === null || cfg.pool.recentGlobal !== recentLimit) return null;
  const [packedPlan, cats] = a[28] as [string, string[]];
  const qids: string[] = [];
  const fams: string[] = [];
  for (const b of unpackBase64(packedPlan, 32)) {
    qids.push(uuidAt(b, 0));
    fams.push(uuidAt(b, 16));
  }
  const recent = new Map<string, number>();
  for (const b of unpackBase64(a[29] as string, 40)) {
    const q = uuidAt(b, 0);
    const f = uuidAt(b, 16);
    const t = int64At(b, 32);
    recent.set(q, Math.max(recent.get(q) ?? 0, t));
    recent.set(f, Math.max(recent.get(f) ?? 0, t));
  }
  const revoked = new Set(a[30] as string[]);
  const planned = await planClassicLevel(
    sql,
    cfg,
    ctx.rng,
    {
      at: now,
      releaseId: run.release_id,
      userId: run.user_id,
      answerMode: run.answer_mode,
      level: run.engine_state.level,
      excludeQuestionIds: new Set(qids),
      excludeFamilies: new Set(fams),
      precedingCategories: cats.slice(-cfg.pool.classicMaxConsecutive),
    },
    { recent, revoked },
  );
  if (!planned || !planned.length) return null; // exhausted: the locked path finishes the run
  const ids = planned.map((q) => q.candidate.variantId);
  await prefetchVariants(sql, ids); // no read when withOptions() already loaded them (multiple choice)
  const slim = await slimPlanRows(sql as never, now);
  const limitMs = stageForLevel(cfg.classic, run.engine_state.level).timeMs[run.answer_mode];
  const opened = new Date(now);
  const deadline = new Date(now + limitMs);
  const idx = run.question_index;
  const rows = planned.map((q, k) => ({
    run_id: run.run_id,
    question_index: idx + k,
    variant_id: q.candidate.variantId,
    fact_family_id: q.candidate.factFamilyId,
    question_id: slim ? null : q.candidate.questionId,
    difficulty: slim ? null : q.candidate.difficulty,
    category: slim ? null : q.candidate.category,
    option_order: q.optionOrder,
    limit_ms: limitMs,
    fallback_reason: q.fallbackReason,
    opened_at: k === 0 ? opened.toISOString() : null,
    deadline_at: k === 0 ? deadline.toISOString() : null,
  }));
  let first: PlanRow | undefined;
  try {
    const out = await sql`
      WITH locked_run AS MATERIALIZED (
      SELECT run_id FROM game.solo_runs WHERE run_id = ${run.run_id} AND revision = ${run.revision} FOR UPDATE
    ), active AS MATERIALIZED (
      SELECT l.run_id FROM locked_run l
      JOIN game.profiles p ON p.user_id = ${run.user_id} AND p.deleted_at IS NULL
      FOR NO KEY UPDATE OF p
    ), upd AS (
        UPDATE game.solo_runs SET state = 'QUESTION_OPEN', revision = ${run.revision + 1}, last_activity_at = ${opened},
          planned_count = ${idx + rows.length}
        WHERE run_id = (SELECT run_id FROM active) AND revision = ${run.revision} AND state = ${run.state} AND question_index = ${idx}
          AND planned_count = ${run.planned_count}
        RETURNING run_id),
      ins AS (
        INSERT INTO game.solo_question_plan (run_id, question_index, variant_id, question_id, fact_family_id, difficulty,
          category, option_order, limit_ms, fallback_reason, opened_at, deadline_at)
        SELECT x.run_id, x.question_index, x.variant_id, x.question_id, x.fact_family_id, x.difficulty, x.category,
               x.option_order, x.limit_ms, x.fallback_reason, x.opened_at, x.deadline_at
        FROM jsonb_to_recordset(${sql.json(rows as never)}) AS x(run_id uuid, question_index int, variant_id uuid,
          question_id uuid, fact_family_id uuid, difficulty text, category text, option_order text[], limit_ms int,
          fallback_reason text, opened_at timestamptz, deadline_at timestamptz)
        WHERE EXISTS (SELECT 1 FROM upd)
        RETURNING run_id, question_index, variant_id, option_order, limit_ms, opened_at, deadline_at),
      head AS (
        SELECT i.run_id, i.question_index, i.variant_id, qv.question_id, qv.fact_family_id, v.difficulty,
               qv.primary_category AS category, i.option_order, i.limit_ms, i.opened_at, i.deadline_at
        FROM ins i
        JOIN content.answer_variants v ON v.variant_id = i.variant_id
        JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id
        WHERE i.question_index = ${idx}),
      exposure AS (
        INSERT INTO game.question_exposures (user_id, context_id, question_index, question_id, fact_family_id, topic_id, answer_mode, difficulty)
        SELECT ${run.user_id}, ${run.run_id}, h.question_index, h.question_id, h.fact_family_id, ${run.topic_id}, ${run.answer_mode}, h.difficulty
        FROM head h
        ON CONFLICT DO NOTHING)
      SELECT * FROM head`;
    first = out[0] as unknown as PlanRow | undefined;
  } catch (e) {
    // a concurrent plan won the (run_id, question_index) or (run_id, fact_family_id) key: nothing was written
    if ((e as { code?: string }).code === '23505') return null;
    throw e;
  }
  if (!first) return null;
  const next: RunRow = {
    ...run,
    state: 'QUESTION_OPEN',
    revision: run.revision + 1,
    last_activity_at: opened,
    planned_count: idx + rows.length,
  };
  openedPlans.set(next, first);
  rememberSnapshot(next);
  rememberRunVariants(run.run_id, ids);
  return {
    run: runDto(cfg, next),
    question: await publicQuestion(sql, cfg, { ...first, opened_at: opened, deadline_at: deadline }, ctx.media, now),
  };
}

// ------------------------------------------------------------------ level-clear XP

interface XpWrite {
  marker: string;
  day: string;
  granted: number;
  used: number;
  total: number;
  oldTotal: number;
  level: number;
}

/**
 * grantXp(cfg.xp.classicLevel) for a cleared level, decided from the values the read returned. Returns null when the
 * grant would reach a new player level (level-up 靈感, milestone coins: locked path). The write is guarded by those
 * same values (xpCtes), so a concurrent change sends the request to the locked path instead of granting twice.
 */
function planXp(
  cfg: GameConfig,
  xp: HotXp,
  runId: string,
  level: number,
  day: string,
): { granted: number; write: XpWrite | null } | null {
  const requested = cfg.xp.classicLevel;
  // grantXp: a zero request or a claimed marker grants nothing and writes nothing
  if (requested <= 0 || (xp.once ?? 0) > 0) return { granted: 0, write: null };
  const used = xp.today ?? 0;
  const granted = Math.max(0, Math.min(requested, cfg.xp.dailyCap - used));
  const total = xp.total + granted;
  const next = levelForXp(cfg.xp, total).level;
  if (next !== xp.level || levelForXp(cfg.xp, xp.total).level !== xp.level) return null;
  return {
    granted,
    write: { marker: `xp:classic:${runId}:L${level}`, day, granted, used, total, oldTotal: xp.total, level: next },
  };
}

const xpCtes = (sql: AnySql, userId: string, w: XpWrite) => sql`,
  xp_once AS (
    INSERT INTO economy.daily_counters (user_id, day_key, counter, value)
    SELECT ${userId}, 'once', ${w.marker}, 1 FROM upd
    ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = 1 WHERE economy.daily_counters.value = 0
    RETURNING 1),
  xp_cap AS (
    INSERT INTO economy.daily_counters (user_id, day_key, counter, value)
    SELECT ${userId}, ${w.day}, 'xp', ${w.granted} FROM upd WHERE ${w.granted} > 0
    ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = economy.daily_counters.value + ${w.granted}
      WHERE economy.daily_counters.value = ${w.used}
    RETURNING 1),
  xp_prof AS (
    UPDATE game.profiles SET xp_total = ${w.total}, level = ${w.level}
    WHERE user_id = ${userId} AND xp_total = ${w.oldTotal} AND level = ${w.level} AND ${w.granted} > 0
      AND EXISTS (SELECT 1 FROM upd)
    RETURNING 1)`;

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
  const ephemeral = await ephemeralLimiterAvailable(sql, now);
  const limiter = ephemeral ? sql`ops.rate_limits_ephemeral` : sql`ops.rate_limits`;
  // Keep the exact object we sent the revision for, even if another request advances the cache while awaiting SQL.
  const snapshot = snapshotOf(runId);
  const snapRev = snapshot?.revision ?? -1;
  const needVariant = !hasVariant(sub.variantId);
  const known = snapshot && openedPlans.get(snapshot);
  if (
    snapshot &&
    known &&
    !needVariant &&
    snapshot.user_id === userId &&
    snapshot.state === 'QUESTION_OPEN' &&
    snapshot.revision === sub.expectedRevision &&
    known.question_index === snapshot.question_index &&
    known.question_id === sub.questionId &&
    known.variant_id === sub.variantId &&
    snapshot.answer_mode === sub.answerMode &&
    known.opened_at &&
    known.deadline_at &&
    known.deadline_at.getTime() >= now
  ) {
    const pinned = await releaseConfig(sql, snapshot.release_id);
    const direct = await writeAnswer(ctx, userId, sub, snapshot, known, pinned, null, '', { ephemeral, windowStart });
    if (direct !== null) return direct;
  }
  // the reward day of this answer; the release config's timezone is checked against it once the config is known
  // (the active config, which the auth middleware has just loaded, so this reads nothing)
  const xpDay = dayKey(now, (await loadActiveConfig(sql, now, { maxAgeMs: 3_600_000 })).config.global.rewardTimezone);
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
      CASE WHEN r.revision = ${snapRev} THEN NULL ELSE ${RUN_JSON(sql)} END,
      CASE WHEN r.mode = 'CLASSIC' THEN pr.xp_total END, pr.level,
      CASE WHEN r.mode = 'CLASSIC' THEN (SELECT c.value FROM economy.daily_counters c WHERE c.user_id = r.user_id
        AND c.day_key = 'once' AND c.counter = 'xp:classic:' || r.run_id || ':L' || (r.engine_state->>'level')) END,
      CASE WHEN r.mode = 'CLASSIC' THEN (SELECT c.value FROM economy.daily_counters c WHERE c.user_id = r.user_id
        AND c.day_key = ${xpDay} AND c.counter = 'xp') END) AS h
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
  const hotXp = decodeXp(row!.h);
  if (h.limiterHits !== null && h.limiterHits > ANSWER_LIMIT.limit)
    throw new ApiError('RATE_LIMITED', 'too many requests', {
      retryAfterMs: windowStart.getTime() + ANSWER_LIMIT.windowMs - now,
    });
  assertHotCaller(h, now);
  if (h.variant) rememberRow(h.variant);
  const cfg = await hotReleaseConfig(sql, h);
  const run = runOf(h, snapshot);
  const plan = h.plan;
  if (sub.answerMode !== run.answer_mode) throw new ApiError('ANSWER_MODE_MISMATCH', 'run answer mode differs');
  if (!plan) return null; // the locked path reports INVALID_STATE (not part of this run)
  if (h.answered || run.state !== 'QUESTION_OPEN' || plan.question_index !== run.question_index) return null;
  if (run.revision !== sub.expectedRevision || !noTimerDue(cfg, run, plan, now)) return null;
  return writeAnswer(ctx, userId, sub, run, plan, cfg, hotXp, xpDay);
}

/**
 * For a cached open, check the profile, plan, clock, revision and limiter in the answer write. Only a
 * successful update can insert an answer. If no eligible row exists the limiter is untouched and we
 * re-read as usual. A concurrent revision after eligibility already counted the hit, so use the locked
 * path directly. Level clears and settlements retain the existing path.
 */
async function writeAnswer(
  ctx: SoloCtx,
  userId: string,
  sub: AnswerSubmission,
  run: RunRow,
  plan: PlanRow,
  cfg: GameConfig,
  hotXp: HotXp | null,
  xpDay: string,
  direct?: { ephemeral: boolean; windowStart: Date },
) {
  const { sql, now } = ctx;
  const key = await loadVariantKey(sql, plan.variant_id);
  let j;
  try {
    j = judgeSubmission(cfg, key, sub);
  } catch (e) {
    if (direct && e instanceof ApiError) return null; // count and check the caller before reporting an invalid payload
    throw e;
  }
  const elapsed = now - plan.opened_at!.getTime();
  const judged: Judged = { correct: j.correct, kind: j.kind, elapsedMs: elapsed, limitMs: plan.limit_ms };
  // the engine step of applyJudged without side effects; a step with side effects goes the locked path
  let patch: Partial<RunRow>;
  const events: Record<string, unknown>[] = [];
  let xpWrite: XpWrite | null = null;
  if (isClassic(run)) {
    const r = applyClassicAnswer(cfg.classic, run.engine_state, judged);
    if (r.state.status !== 'PLAYING') return null;
    for (const e of r.events) {
      if (e.type === 'LIFE_LOST') events.push(e);
      else if (e.type === 'LEVEL_CLEARED') {
        if (cfg.rewards.classicV2) return null;
        // grantXp() for this level, when it needs no level-up grant, milestone or checkpoint
        if (dayKey(now, cfg.global.rewardTimezone) !== xpDay || !hotXp || e.level !== run.engine_state.level)
          return null;
        const x = planXp(cfg, hotXp, run.run_id, e.level, xpDay);
        if (!x) return null;
        xpWrite = x.write;
        events.push({ type: 'LEVEL_CLEARED', level: e.level, levelScore: e.levelScore, xp: x.granted });
      } else return null; // checkpoint chest, revive offer or finish: locked path
    }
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
  const gate = direct
    ? sql`
    eligible AS (
      SELECT r.user_id FROM game.solo_runs r
      JOIN game.profiles p ON p.user_id=r.user_id
      JOIN game.solo_question_plan q ON q.run_id=r.run_id AND q.question_index=r.question_index
      WHERE r.run_id=${run.run_id} AND r.user_id=${userId} AND r.revision=${run.revision}
        AND r.state='QUESTION_OPEN' AND q.variant_id=${plan.variant_id}
        AND q.opened_at=${plan.opened_at} AND q.deadline_at=${plan.deadline_at} AND q.deadline_at>=${new Date(now)}
        AND p.deleted_at IS NULL AND (p.banned_until IS NULL OR p.banned_until<=${new Date(now)})
    ), rl AS (
      INSERT INTO ${direct.ephemeral ? sql`ops.rate_limits_ephemeral` : sql`ops.rate_limits`} AS t (actor,bucket,window_start,hits)
      SELECT user_id::text,${ANSWER_LIMIT.bucket},${direct.windowStart},1 FROM eligible
      ON CONFLICT (actor,bucket,window_start) DO UPDATE SET hits=t.hits+1 RETURNING hits
    ),`
    : sql``;
  type Written = { u: number; i: number; hits?: number | null };
  let w: Written | undefined;
  try {
    [w] = await sql<Written[]>`
      WITH ${gate} upd AS (
        UPDATE game.solo_runs SET
          state = ${next.state}, engine_state = ${sql.json(next.engine_state as never)}, revision = ${next.revision},
          question_index = ${next.question_index}, revive_deadline_at = ${next.revive_deadline_at}, last_activity_at = ${next.last_activity_at},
          finished_at = ${next.finished_at}, finish_reason = ${next.finish_reason}, score = ${next.score}, correct = ${next.correct},
          levels_cleared = ${next.levels_cleared}, revives_used = ${next.revives_used}, stars = ${next.stars}
        WHERE run_id = ${run.run_id} AND revision = ${run.revision} AND state = 'QUESTION_OPEN' AND question_index = ${run.question_index}
        ${direct ? sql`AND user_id=${userId} AND (SELECT hits FROM rl)<=${ANSWER_LIMIT.limit}` : sql``}
        RETURNING run_id),
      ins AS (
        INSERT INTO game.solo_answers (run_id, question_index, answer_kind, option_id, private_text, matched, is_correct, received_at, elapsed_ms, request_id)
        SELECT u.run_id, ${plan.question_index}, ${j.kind}, ${j.optionId}, ${j.privateText}, ${j.matched}, ${j.correct}, ${new Date(now)}, ${elapsed}, ${sub.requestId}
        FROM upd u
        RETURNING 1)
      ${xpWrite ? xpCtes(sql, run.user_id, xpWrite) : sql``}
      SELECT x.u, x.i ${direct ? sql`,(SELECT hits FROM rl) AS hits` : sql``} ${xpWrite ? sql`, CASE WHEN x.u = 1 AND (x.o <> 1 OR x.c <> ${xpWrite.granted > 0 ? 1 : 0} OR x.p <> ${xpWrite.granted > 0 ? 1 : 0}) THEN 1 / (x.u * 0) ELSE 0 END AS guard` : sql``}
      FROM (SELECT (SELECT count(*) FROM upd)::int AS u, (SELECT count(*) FROM ins)::int AS i
        ${xpWrite ? sql`, (SELECT count(*) FROM xp_once)::int AS o, (SELECT count(*) FROM xp_cap)::int AS c, (SELECT count(*) FROM xp_prof)::int AS p` : sql``}) x`;
  } catch (e) {
    // a concurrent answer to the same question won the primary key: the whole statement rolled back; the locked path
    // reports the replay or CONFLICT exactly as it would have
    if ((e as { code?: string }).code === '23505') return null;
    // 22012: the XP guard found the marker, the daily counter or the profile changed since the read; the whole
    // statement (answer and run included) rolled back, and the locked path grants the XP under its locks
    if ((e as { code?: string }).code === '22012') return null;
    throw e;
  }
  if (direct && w?.hits != null) {
    if (w.hits > ANSWER_LIMIT.limit)
      throw new ApiError('RATE_LIMITED', 'too many requests', {
        retryAfterMs: direct.windowStart.getTime() + ANSWER_LIMIT.windowMs - now,
      });
    if (w.u !== 1 || w.i !== 1) return submitAnswer(sql, ctx, userId, run.run_id, sub);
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
