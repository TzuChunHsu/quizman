/**
 * Solo REST state machine — no Durable Object (plan §09 單人 REST 狀態機, §02.1, T03-02..07, T03-V13-01).
 * NEXT_READY → QUESTION_OPEN → REVEAL → NEXT_READY …; lives 0 → REVIVE_OFFER → (revive) | FINISHED.
 * Consumer of config.classic and config.topic. Every mutation: row lock + expected revision + server clock.
 */
import type { Sql, TxSql } from '@ka/db';
import {
  applyClassicAnswer,
  applyClassicAdRevive,
  applyClassicRevive,
  canAdRevive,
  canRevive,
  isPureRun,
  reviveLives,
  computeStars,
  finishClassic,
  initClassicState,
  resolveTopicResult,
  topicPoints,
  topicChest,
  revivePrice,
  stageForLevel,
  tenPay,
  type AnswerMode,
  type ClassicEvent,
  type ClassicFinishReason,
  type ClassicState,
  type Difficulty,
  type Rng,
  type TenPay,
  type TenRules,
} from '@ka/game-engine';
import { ApiError, dayKey, type AnswerSubmission, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { consumeReviveSession } from './ads';
import { PLAYS_COUNTER } from './club';
import { publicQuestion, releaseConfig, revealFor, rulesetId, type MediaSigner } from './content';
import { creditProjection, policyFrom, refundEntry, spendForEntry } from './credits';
import { judgeSubmission, loadVariantKey } from './judge';
import { planClassicLevel, planTopic, poolHealth, type PlannedQuestion } from './plans';
import {
  buildSelectionTelemetryDelta,
  lockActiveExposureUsers,
  recordFactExposuresTx,
  recordSelectionTelemetryPg,
} from './exposure-v2';
import { awardCheckpoint, awardThreeStarRefill, awardTopicFirst, grantXp } from './rewards';

import { snapshotOf } from './run-snapshots';
import { recordStats } from './stats';
import { prefetchVariants, rememberRunVariants } from './variant-cache';
import { stageIncome } from '@ka/shared';
import { claimOnce } from './counters';
import { credit, debit } from './wallet';
import type { ActiveConfig } from './config-provider';
import { assertFlag, assertModeEnabled } from '../lib/guards';
import { hasBlockingLock, lockPlayerActivity } from './activity-lock';

type RunState = 'NEXT_READY' | 'QUESTION_OPEN' | 'REVEAL' | 'REVIVE_OFFER' | 'FINISHED' | 'CANCELLED';

export interface TopicEngineState {
  answered: number;
  correct: number;
  questionCount: number;
  streak: number;
}

export interface RunRow {
  run_id: string;
  user_id: string;
  mode: 'CLASSIC' | 'TOPIC';
  answer_mode: AnswerMode;
  topic_id: string | null;
  difficulty: Difficulty | null;
  release_id: string;
  config_hash: string;
  ruleset: string;
  state: RunState;
  engine_state: ClassicState | TopicEngineState;
  revision: number;
  question_index: number;
  planned_count: number;
  revive_deadline_at: Date | null;
  last_activity_at: Date;
  started_at: Date;
  finished_at: Date | null;
  finish_reason: string | null;
  score: number;
  correct: number;
  levels_cleared: number;
  revives_used: number;
  stars: number | null;
  /** reward breakdown written once by settle(); null before settlement and for runs settled before migration 0010 */
  settlement: Record<string, unknown> | null;
  /** set once by settle(); read under the run's row lock (lockRun selects every column) */
  settled_at?: Date | null;
}

export interface PlanRow {
  run_id: string;
  question_index: number;
  variant_id: string;
  question_id: string;
  fact_family_id: string;
  difficulty: Difficulty;
  category: string;
  option_order: string[] | null;
  limit_ms: number;
  opened_at: Date | null;
  deadline_at: Date | null;
}

export interface SoloCtx {
  sql: Sql;
  now: number;
  rng: Rng;
  media: MediaSigner | null;
}

// ----------------------------------------------------------------- helpers

/**
 * Lock the run row and read it. When this isolate holds a snapshot of the run at the revision the database has (the
 * hot path's last write), only the lock, the revision and the settlement columns come back and the rest is the snapshot
 * (a copy, so the snapshot is never changed through this row).
 */
const RUN_TIMESTAMPS = [
  'revive_deadline_at',
  'last_activity_at',
  'started_at',
  'finished_at',
  'settled_at',
  'created_at',
];

async function lockRun(tx: TxSql, runId: string, userId: string): Promise<RunRow> {
  const snap = snapshotOf(runId);
  if (snap) {
    const [r] = await tx<
      { revision: number; settled_at: Date | null; settlement: Record<string, unknown> | null; full: RunRow | null }[]
    >`
      SELECT r.revision, r.settled_at, r.settlement,
             CASE WHEN r.revision = ${snap.revision} AND r.user_id = ${snap.user_id} THEN NULL ELSE to_jsonb(r) END AS full
      FROM game.solo_runs r WHERE r.run_id = ${runId} FOR UPDATE`;
    if (!r) throw new ApiError('NOT_FOUND', 'run not found');
    if (r.full === null) {
      if (snap.user_id !== userId) throw new ApiError('NOT_FOUND', 'run not found');
      return { ...structuredClone(snap), settled_at: r.settled_at, settlement: r.settlement };
    }
    const run = r.full as unknown as Record<string, unknown>;
    for (const k of RUN_TIMESTAMPS) if (typeof run[k] === 'string') run[k] = new Date(run[k] as string);
    if (run.user_id !== userId) throw new ApiError('NOT_FOUND', 'run not found');
    return run as unknown as RunRow;
  }
  const [run] = await tx<RunRow[]>`SELECT * FROM game.solo_runs WHERE run_id = ${runId} FOR UPDATE`;
  if (!run || run.user_id !== userId) throw new ApiError('NOT_FOUND', 'run not found');
  return run;
}

/**
 * The plan's question_id, fact_family_id, difficulty and category are read through variant_id from the immutable
 * content version (content.answer_variants and content.question_versions forbid UPDATE and DELETE, 0009), never from
 * per-release rows that a later publish could change. After migration 0029 new plan rows no longer copy question_id,
 * difficulty and category (DBL-02); reading them through the version gives the same values for old and new rows.
 */
const PLAN_COLUMNS = (tx: TxSql) => tx`
  q.run_id, q.question_index, q.variant_id, qv.question_id, qv.fact_family_id, v.difficulty,
  qv.primary_category AS category, q.option_order, q.limit_ms, q.opened_at, q.deadline_at`;
const PLAN_FROM = (tx: TxSql) => tx`
  game.solo_question_plan q
  JOIN content.answer_variants v ON v.variant_id = q.variant_id
  JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id`;

async function planRow(tx: TxSql, runId: string, idx: number): Promise<PlanRow | undefined> {
  const [p] = await tx<PlanRow[]>`
    SELECT ${PLAN_COLUMNS(tx)} FROM ${PLAN_FROM(tx)} WHERE q.run_id = ${runId} AND q.question_index = ${idx}`;
  return p;
}

/**
 * One multi-row INSERT per planned level (it was one statement per question). The same statement sets the run's
 * planned_count and returns the first new plan row read through the immutable content version (PLAN_COLUMNS), so the
 * caller does not read it again: one round trip where there were three.
 */
async function insertPlan(
  tx: TxSql,
  runId: string,
  startIndex: number,
  planned: PlannedQuestion[],
  limitMs: number,
  _now: number,
): Promise<PlanRow | undefined> {
  let first: PlanRow | undefined;
  if (planned.length) {
    const rows = planned.map((q, k) => ({
      run_id: runId,
      question_index: startIndex + k,
      variant_id: q.candidate.variantId,
      // kept: UNIQUE (run_id, fact_family_id) stops a run from repeating a fact family at insert time
      fact_family_id: q.candidate.factFamilyId,
      question_id: null,
      difficulty: null,
      category: null,
      option_order: q.optionOrder,
      limit_ms: limitMs,
      fallback_reason: q.fallbackReason,
    }));
    const out = await tx`
      WITH q AS (
        INSERT INTO game.solo_question_plan ${tx(
          rows,
          'run_id',
          'question_index',
          'variant_id',
          'question_id',
          'fact_family_id',
          'difficulty',
          'category',
          'option_order',
          'limit_ms',
          'fallback_reason',
        )}
        RETURNING run_id, question_index, variant_id, option_order, limit_ms, opened_at, deadline_at),
      counted AS (
        UPDATE game.solo_runs SET planned_count = ${startIndex + planned.length} WHERE run_id = ${runId})
      SELECT q.run_id, q.question_index, q.variant_id, qv.question_id, qv.fact_family_id, v.difficulty,
             qv.primary_category AS category, q.option_order, q.limit_ms, q.opened_at, q.deadline_at
      FROM q
      JOIN content.answer_variants v ON v.variant_id = q.variant_id
      JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id
      WHERE q.question_index = ${startIndex}`;
    first = out[0] as unknown as PlanRow | undefined;
  } else await tx`UPDATE game.solo_runs SET planned_count = ${startIndex} WHERE run_id = ${runId}`;
  // warm the variant cache for the whole level in one round trip instead of one miss per question
  await prefetchVariants(
    tx,
    planned.map((q) => q.candidate.variantId),
  );
  rememberRunVariants(
    runId,
    planned.map((q) => q.candidate.variantId),
  );
  return first;
}

export function isClassic(run: RunRow): run is RunRow & { engine_state: ClassicState } {
  return run.mode === 'CLASSIC';
}

function revivePriceFor(cfg: GameConfig, run: RunRow): number | null {
  if (!isClassic(run) || run.state !== 'REVIVE_OFFER') return null;
  return canRevive(cfg.classic, run.engine_state) ? revivePrice(cfg.classic, run.engine_state) : null;
}

export function runDto(cfg: GameConfig, run: RunRow) {
  const classic = isClassic(run) ? run.engine_state : null;
  const topic = !isClassic(run) ? (run.engine_state as TopicEngineState) : null;
  return {
    runId: run.run_id,
    mode: run.mode,
    answerMode: run.answer_mode,
    topicId: run.topic_id,
    difficulty: run.difficulty,
    state: run.state,
    revision: run.revision,
    questionIndex: run.question_index,
    ruleset: run.ruleset,
    score: run.score,
    correct: run.correct,
    finishReason: run.finish_reason,
    startedAt: run.started_at.toISOString(),
    classic: classic && {
      format: classic.format ?? 'SURVIVAL',
      level: classic.level,
      indexInLevel: classic.indexInLevel,
      questionsPerLevel: cfg.classic.questionsPerLevel,
      checkpointEveryLevels: cfg.classic.checkpoint.everyLevels,
      lives: classic.lives,
      lifeCap: cfg.classic.lifeCap,
      streak: classic.streak,
      levelsCleared: classic.levelsCleared,
      revivesUsed: classic.revivesUsed + (classic.adRevivesUsed ?? 0),
      levelProgressCorrect: classic.levelCorrect ?? 0,
      lastPoints: classic.lastPoints ?? null,
    },
    topic: topic && {
      answered: topic.answered,
      correct: topic.correct,
      questionCount: topic.questionCount,
      streak: topic.streak,
      starThresholdsPct: cfg.topic.starThresholdsPct,
      stars: run.stars,
    },
    revive:
      run.state === 'REVIVE_OFFER'
        ? {
            /** paid revive (汪鑽); null when no paid revive is left */
            price: revivePriceFor(cfg, run),
            currency: 'gems' as const,
            deadlineAt: run.revive_deadline_at?.toISOString() ?? null,
            restoresLives: classic ? reviveLives(cfg.classic, classic) : cfg.classic.revive.restoredLives,
            keepsStreak: cfg.classic.revive.keepStreak,
            remaining: Math.max(0, cfg.classic.revive.maxUses - (classic?.revivesUsed ?? run.revives_used)),
            /** rewarded-ad revive: first death only, +lives, streak resets; the daily quota is
             *  checked by GET /v1/ads/status and again when it is used */
            ad:
              classic && cfg.flags.rewardedAds && canAdRevive(cfg.classic, classic)
                ? { restoresLives: cfg.classic.revive.ad.restoredLives, keepsStreak: false }
                : null,
            /** any revive makes the run personal-only (never on the public classic board) */
            countsForPublicBoard: false,
          }
        : null,
  };
}

async function saveRun(tx: TxSql, run: RunRow, patch: Partial<RunRow>, now: number): Promise<RunRow> {
  const next = { ...run, ...patch, revision: run.revision + 1, last_activity_at: new Date(now) };
  await tx`
    UPDATE game.solo_runs SET
      state = ${next.state}, engine_state = ${tx.json(next.engine_state as never)}, revision = ${next.revision},
      question_index = ${next.question_index}, revive_deadline_at = ${next.revive_deadline_at}, last_activity_at = ${next.last_activity_at},
      finished_at = ${next.finished_at}, finish_reason = ${next.finish_reason}, score = ${next.score}, correct = ${next.correct},
      levels_cleared = ${next.levels_cleared}, revives_used = ${next.revives_used}, stars = ${next.stars}
    WHERE run_id = ${run.run_id}`;
  return next;
}

// ----------------------------------------------------------------- settlement

async function settle(tx: TxSql, cfg: GameConfig, run: RunRow, now: number): Promise<Record<string, unknown>> {
  // A run is settled once. The caller only settles on the transition to FINISHED, under the run's row lock; this
  // durable check makes that hold on its own too, so no stored event (game.stat_events is pruned after 30 days,
  // DBL-05) is needed to stop a second settlement from counting stats or granting rewards again.
  // The row came from lockRun (SELECT * ... FOR UPDATE) in this transaction, so its settled_at is current; a row
  // built any other way is re-read.
  const done =
    run.settled_at === undefined
      ? (
          await tx<{ settled_at: Date | null; settlement: Record<string, unknown> | null }[]>`
            SELECT settled_at, settlement FROM game.solo_runs WHERE run_id = ${run.run_id}`
        )[0]
      : { settled_at: run.settled_at, settlement: run.settlement };
  if (done?.settled_at) {
    run.settlement = done.settlement ?? {};
    return run.settlement;
  }
  const out: Record<string, unknown> = {};
  if (isClassic(run)) {
    const s = run.engine_state;
    // PURE = no revive of any kind (paid or ad): only PURE runs reach the public classic board
    const pure = isPureRun(s);
    const revives = s.revivesUsed + (s.adRevivesUsed ?? 0);
    for (const kind of s.format === 'TEN' ? [] : pure ? (['ANY', 'PURE'] as const) : (['ANY'] as const)) {
      const write = await tx`
        INSERT INTO game.personal_bests (user_id, mode, answer_mode, ruleset, kind, score, levels, revives, run_id, achieved_at)
        VALUES (${run.user_id}, 'CLASSIC', ${run.answer_mode}, ${run.ruleset}, ${kind}, ${s.score}, ${s.levelsCleared}, ${revives}, ${run.run_id}, ${new Date(now)})
        ON CONFLICT (user_id, mode, answer_mode, ruleset, kind) DO UPDATE
          SET score = EXCLUDED.score, levels = EXCLUDED.levels, revives = EXCLUDED.revives, run_id = EXCLUDED.run_id, achieved_at = EXCLUDED.achieved_at
          WHERE game.personal_bests.score < EXCLUDED.score`;
      if (kind === 'ANY' && write.count && s.score > 0) out.personalBest = true;
    }
    if (cfg.rewards.classicV2) {
      const [sum] = await tx<{ coins: number; duplicates: number }[]>`
      SELECT coalesce(sum(delta) FILTER(WHERE source_type<>'CHEST_DUPLICATE'),0)::int coins,
      coalesce(sum(delta) FILTER(WHERE source_type='CHEST_DUPLICATE'),0)::int duplicates
      FROM economy.ledger WHERE source_type IN ('CHECKPOINT','CLASSIC_LEVEL','CHEST_DUPLICATE')
      AND source_id=${run.run_id} AND user_id=${run.user_id} AND currency='coins'`;
      out.classicCoins = sum!.coins;
      out.duplicateCoins = sum!.duplicates;
    } else {
      let coins = s.earnedCoins ?? 0;
      // 生存挑戰 never pays less than its right answers do: before the first chest, and once today's chests are used up
      const pay = s.format === 'TEN' ? 0 : Math.max(0, s.correctAnswers * cfg.rewards.tenCoinsPerCorrect - coins);
      if (pay > 0) {
        await credit(tx, run.user_id, 'coins', pay, {
          sourceType: 'CLASSIC_LEVEL',
          sourceId: run.run_id,
          componentId: 'answers',
          transactionGroup: newId(),
          dayKey: dayKey(now, cfg.global.rewardTimezone),
        });
        coins += pay;
      }
      if (coins > 0) out.classicCoins = coins;
    }
    out.score = s.score;
    out.pure = pure;
    if (s.tenPay) out.tenPay = s.tenPay;
    if (s.earnedXp) out.xp = s.earnedXp;
    if (s.earnedItems?.length) out.items = s.earnedItems;
  } else {
    const t = run.engine_state as TopicEngineState;
    const completed = t.answered === t.questionCount;
    // Keep the progress lock. Return earlier awards even if this ruleset has no progress yet.
    const [prev] = await tx<{ best_stars: 0 | 1 | 2 | 3 | null; best_correct: number | null; awarded: string[] }[]>`
      WITH progress AS (
        SELECT best_stars,best_correct FROM game.topic_progress
        WHERE user_id=${run.user_id} AND topic_id=${run.topic_id} AND answer_mode=${run.answer_mode}
          AND difficulty=${run.difficulty} AND ruleset=${run.ruleset} FOR UPDATE)
      SELECT best_stars,best_correct,ARRAY(
        SELECT reward_kind FROM game.topic_rewards WHERE user_id=${run.user_id} AND topic_id=${run.topic_id}
          AND answer_mode=${run.answer_mode} AND difficulty=${run.difficulty} AND campaign_id='base') AS awarded
      FROM (SELECT 1) one LEFT JOIN progress ON true`;
    const awarded = prev!.awarded;
    const r = resolveTopicResult(
      { ...cfg.topic, questionCount: t.questionCount as 10 | 20 | 30 },
      run.difficulty!,
      t.correct,
      {
        bestStars: prev?.best_stars ?? 0,
        bestCorrect: prev?.best_correct ?? 0,
        firstClearAwarded: awarded.includes('FIRST_CLEAR'),
        firstThreeStarAwarded: awarded.includes('FIRST_THREE_STAR'),
      },
      {
        completion: completed
          ? cfg.xp.topicCompletion + Math.floor((cfg.xp.topicCompletion * run.score) / (150 * t.questionCount))
          : 0,
        firstThreeStar: cfg.xp.topicFirstThreeStar,
      },
    );
    await tx`
      INSERT INTO game.topic_progress (user_id, topic_id, answer_mode, difficulty, ruleset, question_count, best_stars, best_correct, plays)
      VALUES (${run.user_id}, ${run.topic_id}, ${run.answer_mode}, ${run.difficulty}, ${run.ruleset}, ${t.questionCount}, ${r.newProgress.bestStars}, ${r.newProgress.bestCorrect}, 1)
      ON CONFLICT (user_id, topic_id, answer_mode, difficulty, ruleset) DO UPDATE
        SET best_stars = GREATEST(game.topic_progress.best_stars, EXCLUDED.best_stars),
            best_correct = GREATEST(game.topic_progress.best_correct, EXCLUDED.best_correct),
            plays = game.topic_progress.plays + 1, updated_at = now()`;
    const base = {
      userId: run.user_id,
      topicId: run.topic_id!,
      answerMode: run.answer_mode,
      difficulty: run.difficulty!,
      runId: run.run_id,
    };
    out.stars = r.stars;
    if (completed && t.correct > (prev?.best_correct ?? 0)) out.personalBest = true;
    const policy = cfg.rewards.classicV2;
    const chest = completed ? topicChest(t.questionCount, run.score, cfg.topic.starThresholdsPct) : 0;
    out.score = run.score;
    out.chestTier = chest;
    const second = policy ? cfg.topic.firstClearCoins[base.difficulty] : 0;
    if (completed) {
      // every finished game pays for its right answers, also the tenth time on the same topic
      out.repeatCoins = !policy
        ? t.correct * cfg.rewards.tenCoinsPerCorrect
        : chest || run.score >= 30 * t.questionCount
          ? policy.repeats[base.difficulty][chest]!
          : 0;
      if (Number(out.repeatCoins) > 0)
        await credit(tx, run.user_id, 'coins', Number(out.repeatCoins), {
          sourceType: 'TOPIC_REPEAT',
          sourceId: run.run_id,
          transactionGroup: newId(),
          dayKey: dayKey(now, cfg.global.rewardTimezone),
        });
      const key = [run.user_id, base.topicId, base.answerMode, base.difficulty].join(':');
      if (
        policy &&
        second &&
        r.stars >= 2 &&
        !awarded.includes('FIRST_THREE_STAR') &&
        (await claimOnce(tx, run.user_id, 'once', 'second:' + key))
      ) {
        await credit(tx, run.user_id, 'coins', second, {
          sourceType: 'TOPIC_SECOND',
          sourceId: key,
          transactionGroup: newId(),
          dayKey: dayKey(now, cfg.global.rewardTimezone),
        });
        out.secondCoins = second;
      }
    }
    out.firstClearCoins = await awardTopicFirst(
      tx,
      cfg,
      { ...base, kind: 'FIRST_CLEAR', amount: r.firstClearCoins },
      now,
    );
    out.firstThreeStarCoins = await awardTopicFirst(
      tx,
      cfg,
      { ...base, kind: 'FIRST_THREE_STAR', amount: Math.max(0, r.firstThreeStarCoins - second) },
      now,
    );
    if (r.firstThreeStarEvent) out.threeStarRefill = await awardThreeStarRefill(tx, cfg, base, now);
    if (r.xp > 0) {
      const xp = await grantXp(tx, cfg, run.user_id, r.xp, now, `topic:${run.run_id}`);
      out.xp = xp.granted;
      if (xp.leveledUp) out.levelUp = xp.level;
    }
  }
  const answered = isClassic(run)
    ? { questions: run.engine_state.questionsAnswered, correct: run.engine_state.correctAnswers }
    : {
        questions: (run.engine_state as TopicEngineState).answered,
        correct: (run.engine_state as TopicEngineState).correct,
      };
  const [streakRow] = await tx<{ best: number | null }[]>`
    SELECT max(n)::int AS best FROM (
      SELECT count(*) AS n FROM (
        SELECT is_correct, question_index - row_number() OVER (PARTITION BY is_correct ORDER BY question_index) AS grp
        FROM game.solo_answers WHERE run_id = ${run.run_id}
      ) a WHERE is_correct GROUP BY grp
    ) islands`;
  const unlocked = await recordStats(
    tx,
    {
      userId: run.user_id,
      eventKey: `run:${run.run_id}`,
      mode: run.mode,
      answerMode: run.answer_mode,
      ...answered,
      // the ten-question game keeps its own results: survival records come from survival runs only
      score: isClassic(run) && run.engine_state.format !== 'TEN' ? run.score : null,
      levels: isClassic(run) && run.engine_state.format !== 'TEN' ? run.levels_cleared : null,
      bestStreak: streakRow?.best ?? 0,
      playMs: (run.finished_at?.getTime() ?? now) - run.started_at.getTime(),
      missionExtras: {
        topicStars: isClassic(run) ? 0 : Number(out.stars ?? 0),
        freeRevives: isClassic(run) ? (run.engine_state.adRevivesUsed ?? 0) : 0,
      },
      onMissions: (done) => {
        out.missionsCompleted = done.length;
      },
    },
    now,
    cfg,
  );
  if (unlocked.length) out.awardsUnlocked = unlocked;
  // A guest's first finished run makes them eligible for ALL_PLAYERS mail (docs/GUEST_POLICY.md rule 5). Runs are
  // deleted after their retention (P0-05), so the fact is kept on the profile (migration 0031).
  // 每日場次獎勵: every finished run counts (a cancelled run is never settled); same counter as club.countPlay().
  // Both are written in the statement that marks the run settled.

  const countsPlay = run.state === 'FINISHED' && !!cfg.flags.dailyPlays;
  await tx`
    WITH guest AS (
            UPDATE game.profiles SET first_finished_run_at = ${run.started_at}
            WHERE user_id = ${run.user_id} AND is_guest
              AND (first_finished_run_at IS NULL OR first_finished_run_at > ${run.started_at})
            RETURNING 1), play AS (
      INSERT INTO economy.daily_counters AS t (user_id, day_key, counter, value)
      SELECT ${run.user_id}::uuid, ${dayKey(now, cfg.global.rewardTimezone)}::text, ${PLAYS_COUNTER}::text, 1
      WHERE ${countsPlay}::boolean
      ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = t.value + 1
      RETURNING 1)
    UPDATE game.solo_runs SET settled_at = ${new Date(now)}, settlement = ${tx.json(out as never)} WHERE run_id = ${run.run_id}`;
  run.settlement = out;
  run.settled_at = new Date(now);
  // no ops projection row for solo runs: the CMS never stored them (DBL-06 review), so they only grew the outbox
  return out;
}

/** Apply engine events side effects (XP per cleared level, checkpoint chests). */
function recordClassicReceipt(state: ClassicState, events: Record<string, unknown>[]) {
  for (const e of events) {
    if (typeof e.awarded === 'number' && e.awarded > 0) state.earnedCoins = (state.earnedCoins ?? 0) + e.awarded;
    if (e.type === 'LEVEL_CLEARED' && typeof e.xp === 'number') state.earnedXp = (state.earnedXp ?? 0) + e.xp;
    const pay = e.tenPay as TenPay | undefined;
    if (pay) {
      const before = state.tenPay ?? { answers: 0, speed: 0, accuracy: 0 };
      state.tenPay = {
        answers: before.answers + pay.answers,
        speed: before.speed + pay.speed,
        accuracy: before.accuracy + pay.accuracy,
      };
    }
    const item = (e.chest as { drop?: { name?: string } } | undefined)?.drop?.name;
    if (item) state.earnedItems = [...(state.earnedItems ?? []), item];
  }
}
const tenRules = (cfg: GameConfig): TenRules => ({
  perCorrect: cfg.rewards.tenCoinsPerCorrect + cfg.rewards.tenExtraCoinsPerCorrect,
  perFast: cfg.rewards.tenFastCoins,
  accuracy: cfg.rewards.tenAccuracy,
});
async function applyClassicEvents(tx: TxSql, cfg: GameConfig, run: RunRow, events: ClassicEvent[], now: number) {
  const rewards: Record<string, unknown>[] = [];
  for (const e of events) {
    if (e.type === 'LEVEL_CLEARED') {
      const stage = cfg.rewards.classicV2 ? stageIncome(e.level, cfg.rewards.classicV2) : null;
      // 經典十題: every right answer pays, and three of five earn the whole XP. No half of a game is worth nothing.
      const ten = e.tenCorrect;
      const pay = ten === undefined ? null : tenPay(tenRules(cfg), ten, e.tenFast ?? 0, e.tenTotal);
      const levelXp = stage?.xp ?? cfg.xp.classicLevel;
      const income =
        ten === undefined || !pay
          ? stage
          : {
              coins: pay.answers + pay.speed + pay.accuracy,
              xp: ten >= 3 ? levelXp : Math.ceil((levelXp * ten) / cfg.classic.questionsPerLevel),
            };
      if (income && income.coins > 0)
        await credit(tx, run.user_id, 'coins', income.coins, {
          sourceType: 'CLASSIC_LEVEL',
          sourceId: run.run_id,
          componentId: String(e.level),
          transactionGroup: newId(),
          dayKey: dayKey(now, cfg.global.rewardTimezone),
        });
      const xp = await grantXp(
        tx,
        cfg,
        run.user_id,
        income?.xp ?? cfg.xp.classicLevel,
        now,
        `classic:${run.run_id}:L${e.level}`,
      );
      rewards.push({
        type: 'LEVEL_CLEARED',
        level: e.level,
        levelScore: e.levelScore,
        ...(ten === undefined ? {} : { tenCorrect: ten }),
        ...(pay ? { tenPay: pay } : {}),
        ...(income ? { awarded: income.coins } : {}),
        xp: xp.granted,
        ...(xp.leveledUp ? { levelUp: xp.level } : {}),
      });
    } else if (e.type === 'CHECKPOINT') {
      const a = await awardCheckpoint(
        tx,
        cfg,
        run.user_id,
        run.run_id,
        e.checkpointIndex,
        e.breakdown,
        now,
        e.segment ? { release: run.release_id, level: e.throughLevel, segment: e.segment } : undefined,
      );
      rewards.push({
        type: 'CHECKPOINT',
        checkpointIndex: e.checkpointIndex,
        ...('chest' in a ? { chest: a.chest } : { breakdown: e.breakdown }),
        awarded: a.awarded,
      });
    } else rewards.push(e);
  }
  return rewards;
}

export interface Judged {
  correct: boolean;
  kind: 'OPTION' | 'TEXT' | 'PASS' | 'TIMEOUT';
  elapsedMs?: number;
  limitMs: number;
}

/** Shared by answers and timeouts. Returns updated run + reward events. */
async function applyJudged(tx: TxSql, cfg: GameConfig, run: RunRow, j: Judged, now: number) {
  let events: Record<string, unknown>[] = [];
  if (isClassic(run)) {
    const r = applyClassicAnswer(cfg.classic, run.engine_state, j);
    events = await applyClassicEvents(tx, cfg, run, r.events, now);
    const s = r.state;
    recordClassicReceipt(s, events);
    const state: RunState =
      s.status === 'FINISHED' ? 'FINISHED' : s.status === 'REVIVE_OFFER' ? 'REVIVE_OFFER' : 'REVEAL';
    run = await saveRun(
      tx,
      run,
      {
        engine_state: s,
        state,
        question_index: run.question_index + 1,
        score: s.score,
        correct: s.correctAnswers,
        levels_cleared: s.format === 'TEN' ? 0 : s.levelsCleared,
        revive_deadline_at: state === 'REVIVE_OFFER' ? new Date(now + cfg.classic.revive.windowMs) : null,
        finished_at: state === 'FINISHED' ? new Date(now) : null,
        finish_reason: state === 'FINISHED' ? (s.finishReason ?? null) : null,
      },
      now,
    );
  } else {
    const t = run.engine_state as TopicEngineState;
    const next: TopicEngineState = {
      ...t,
      answered: t.answered + 1,
      correct: t.correct + (j.correct ? 1 : 0),
      streak: j.correct ? t.streak + 1 : 0,
    };
    const done = next.answered >= next.questionCount;
    run = await saveRun(
      tx,
      run,
      {
        engine_state: next,
        state: done ? 'FINISHED' : 'REVEAL',
        question_index: run.question_index + 1,
        correct: next.correct,
        score: run.score + topicPoints(j.correct, j.elapsedMs, j.limitMs),
        stars: done ? computeStars(next.questionCount, next.correct, cfg.topic.starThresholdsPct) : null,
        finished_at: done ? new Date(now) : null,
        finish_reason: done ? 'COMPLETED' : null,
      },
      now,
    );
  }
  let settlement: Record<string, unknown> | null = null;
  if (run.state === 'FINISHED') settlement = await settle(tx, cfg, run, now);
  return { run, events, settlement };
}

async function finishRun(
  tx: TxSql,
  cfg: GameConfig,
  run: RunRow,
  reason: ClassicFinishReason | 'COMPLETED',
  now: number,
) {
  if (run.state === 'FINISHED' || run.state === 'CANCELLED') return { run, settlement: null };
  let patch: Partial<RunRow> = {
    state: 'FINISHED',
    finished_at: new Date(now),
    finish_reason: reason,
    revive_deadline_at: null,
  };
  if (isClassic(run)) {
    const f = finishClassic(run.engine_state, reason === 'COMPLETED' ? 'QUIT' : reason);
    patch = { ...patch, engine_state: f.state };
  } else {
    const t = run.engine_state as TopicEngineState;
    patch = { ...patch, stars: computeStars(t.questionCount, t.correct, cfg.topic.starThresholdsPct) };
  }
  const next = await saveRun(tx, run, patch, now);
  return { run: next, settlement: await settle(tx, cfg, next, now) };
}

/**
 * Lazily materialize server-time transitions (timeouts, revive expiry, idle, session limit).
 * Called at the start of every run request and by the scheduled job.
 */
export async function reconcile(
  tx: TxSql,
  cfg: GameConfig,
  run: RunRow,
  now: number,
  /** the plan row of run.question_index when the caller has already read it (saves a round trip) */
  current?: PlanRow,
): Promise<{ run: RunRow; timedOut: boolean }> {
  let timedOut = false;
  if (run.state === 'QUESTION_OPEN') {
    const p =
      current && current.question_index === run.question_index
        ? current
        : await planRow(tx, run.run_id, run.question_index);
    if (p?.deadline_at && now > p.deadline_at.getTime()) {
      await tx`INSERT INTO game.solo_answers (run_id, question_index, answer_kind, is_correct, received_at) VALUES (${run.run_id}, ${p.question_index}, 'TIMEOUT', false, ${p.deadline_at}) ON CONFLICT DO NOTHING`;
      run = (
        await applyJudged(
          tx,
          cfg,
          run,
          { correct: false, kind: 'TIMEOUT', limitMs: p.limit_ms },
          p.deadline_at.getTime(),
        )
      ).run;
      timedOut = true;
    }
  }
  if (run.state === 'REVIVE_OFFER' && run.revive_deadline_at && now > run.revive_deadline_at.getTime()) {
    run = (await finishRun(tx, cfg, run, 'DIED', run.revive_deadline_at.getTime())).run;
  }
  if (
    (run.state === 'REVEAL' || run.state === 'NEXT_READY') &&
    now - run.last_activity_at.getTime() > cfg.classic.idleTimeoutMs
  ) {
    run = (await finishRun(tx, cfg, run, 'IDLE', now)).run;
  }
  if (
    (run.state === 'REVEAL' || run.state === 'NEXT_READY') &&
    now - run.started_at.getTime() > cfg.classic.maxSessionMs
  ) {
    run = (await finishRun(tx, cfg, run, 'SESSION_LIMIT', now)).run;
  }
  return { run, timedOut };
}

// ----------------------------------------------------------------- public operations

export async function entryQuote(
  ctx: SoloCtx,
  active: ActiveConfig,
  userId: string,
  req: { mode: 'CLASSIC' | 'TOPIC'; answerMode: AnswerMode; topicId?: string; difficulty?: Difficulty },
) {
  const cfg = active.config;
  assertModeEnabled(cfg, req.mode, req.answerMode);
  const { sql, now } = ctx;
  const [activeRun] = await sql<
    { run_id: string }[]
  >`SELECT run_id FROM game.solo_runs WHERE user_id = ${userId} AND state NOT IN ('FINISHED', 'CANCELLED')`;
  if (activeRun) throw new ApiError('ACTIVE_RUN_EXISTS', 'finish your current run first', { runId: activeRun.run_id });
  if (await sql.begin((tx) => hasBlockingLock(tx, userId, now)))
    throw new ApiError('CONFLICT', 'leave the room/queue before starting a solo run', { reason: 'ACTIVITY_LOCKED' });
  if (req.mode === 'TOPIC') {
    if (!req.topicId || req.topicId === cfg.rewards.classicV2?.topicId || !req.difficulty)
      throw new ApiError('VALIDATION_FAILED', 'topicId and difficulty are required');
    const [t] = await sql<{ answer_modes: string[]; visible_to: Date | null; visible_from: Date | null }[]>`
      SELECT answer_modes, visible_from, visible_to FROM content.release_topics WHERE release_id = ${active.releaseId} AND topic_id = ${req.topicId}`;
    if (!t) throw new ApiError('NOT_FOUND', 'topic not found');
    if (!t.answer_modes.includes(req.answerMode))
      throw new ApiError('MODE_DISABLED', 'answer mode not open for this topic');
    if ((t.visible_to && t.visible_to.getTime() <= now) || (t.visible_from && t.visible_from.getTime() > now))
      throw new ApiError('MODE_DISABLED', 'topic not available now');
    const [disabled] =
      await sql`SELECT 1 FROM content.disabled_topic_tiers WHERE topic_id = ${req.topicId} AND answer_mode = ${req.answerMode} AND difficulty = ${req.difficulty}`;
    if (disabled) throw new ApiError('POOL_UNAVAILABLE', 'this tier is temporarily closed');
    const health = await poolHealth(sql, cfg, active.releaseId, req.topicId, now);
    const fam =
      health.rows.find((r) => r.answer_mode === req.answerMode && r.difficulty === req.difficulty)?.families ?? 0;
    if (fam < cfg.topic.questionCount)
      throw new ApiError('POOL_UNAVAILABLE', 'not enough approved questions for this tier');
  }
  const cost = cfg.credits.entryCost[req.mode];
  const policy = policyFrom(cfg);
  const proj = await creditProjection(sql, userId, policy, now, cost);
  if (!proj) throw new ApiError('GUEST_NOT_ALLOWED', 'register to play formal runs');
  if (proj.free + proj.reserve < cost)
    throw new ApiError('INSUFFICIENT_PLAY_CREDIT', 'not enough play credits', {
      nextEntryAt: proj.nextEntryAt,
      nextCreditAt: proj.nextCreditAt,
    });
  const quoteId = newId();
  const expiresAt = new Date(now + cfg.shop.quoteTtlMs);
  await sql`
    INSERT INTO economy.entry_quotes (quote_id, user_id, mode, answer_mode, topic_id, difficulty, release_id, config_hash, cost, expires_at)
    VALUES (${quoteId}, ${userId}, ${req.mode}, ${req.answerMode}, ${req.topicId ?? null}, ${req.difficulty ?? null}, ${active.releaseId}, ${active.configHash}, ${cost}, ${expiresAt})`;
  const freeUse = Math.min(cost, proj.free);
  return {
    quoteId,
    cost,
    resource: 'play_credit' as const,
    expiresAt: expiresAt.toISOString(),
    payment: { fromFree: freeUse, fromReserve: cost - freeUse },
    balance: { free: proj.free, reserve: proj.reserve },
    rules: {
      ...(req.mode === 'CLASSIC'
        ? {
            classic: {
              perCorrect: cfg.rewards.tenCoinsPerCorrect,
              tenRate: tenRules(cfg).perCorrect,
              ten: tenRules(cfg),
              levelXp: cfg.rewards.classicV2?.levelXp[0] ?? cfg.xp.classicLevel,
              questions: cfg.classic.questionsPerLevel,
              combo: cfg.classic.checkpoint.comboTarget,
              fastPct: cfg.classic.checkpoint.speedFractionPct,
              xpCap: cfg.xp.dailyCap,
              ...(cfg.rewards.classicV2
                ? {
                    stages: [1, 7, 13, 19, 25, 31, 40, 50, 60].map((from) => ({
                      from,
                      ...stageIncome(from, cfg.rewards.classicV2!),
                    })),
                    bonus: cfg.rewards.classicV2.bonusPercent,
                    duplicate: cfg.rewards.classicV2.duplicate,
                  }
                : {}),
            },
          }
        : {}),
      checkpoint:
        req.mode === 'CLASSIC'
          ? cfg.rewards.classicV2
            ? {
                everyLevels: cfg.classic.checkpoint.everyLevels,
                tiers: cfg.rewards.classicV2.tiers,
                dailyPercent: cfg.rewards.classicV2.dailyPercent,
              }
            : {
                everyLevels: cfg.classic.checkpoint.everyLevels,
                base: cfg.classic.checkpoint.base,
                bonuses: [
                  cfg.classic.checkpoint.noDamageBonus,
                  cfg.classic.checkpoint.comboBonus,
                  cfg.classic.checkpoint.fastBonus,
                ],
                dailyChests: cfg.rewards.dailyChests,
                dailyCoins: cfg.rewards.dailyChestCoins,
              }
          : null,
      sameRewardsForAllEntrySources: true,
    },
  };
}

/** The savepoint lets optional telemetry fail without aborting an authoritative solo transaction. */
function soloSelectionMetric(
  tx: TxSql,
  cfg: GameConfig,
  now: number,
  dimensions: { mode: string; topicId?: string; difficulty?: string },
) {
  let result: Parameters<typeof buildSelectionTelemetryDelta>[1] | undefined;
  const started = performance.now();
  let adjacentFallback = false;
  return {
    capture: cfg.flags.longTermExposure
      ? (selection: NonNullable<typeof result>, adjacent = false) => {
          adjacentFallback = adjacent;
          result = selection;
        }
      : undefined,
    async record(exhausted = false) {
      if (!cfg.flags.longTermExposure || (!exhausted && result === undefined)) return;
      const delta = buildSelectionTelemetryDelta(
        { ...dimensions, dayKey: dayKey(now, cfg.global.rewardTimezone), latencyMs: performance.now() - started },
        result ?? null,
      );
      try {
        if (adjacentFallback) delta.fallbackOccurred = true;
        await tx.savepoint((sp) => recordSelectionTelemetryPg(sp as unknown as TxSql, delta));
      } catch {
        console.warn(
          JSON.stringify({ level: 'warn', msg: 'solo selection telemetry unavailable', mode: dimensions.mode }),
        );
      }
    },
  };
}

export async function createRun(
  tx: TxSql,
  ctx: SoloCtx,
  active: ActiveConfig,
  userId: string,
  quoteId: string,
  format?: 'TEN' | 'SURVIVAL',
) {
  const { now, rng } = ctx;
  const [q] = await tx<
    {
      user_id: string;
      mode: 'CLASSIC' | 'TOPIC';
      answer_mode: AnswerMode;
      topic_id: string | null;
      difficulty: Difficulty | null;
      release_id: string;
      config_hash: string;
      cost: number;
      expires_at: Date;
      used_at: Date | null;
    }[]
  >`
    SELECT * FROM economy.entry_quotes WHERE quote_id = ${quoteId} FOR UPDATE`;
  // friend-room entry quotes (mode FRIEND_ROOM) share the table but can never start a solo run
  if (!q || q.user_id !== userId || (q.mode !== 'CLASSIC' && q.mode !== 'TOPIC'))
    throw new ApiError('NOT_FOUND', 'quote not found');
  if (q.used_at) throw new ApiError('CONFLICT', 'quote already used');
  if (q.expires_at.getTime() < now) throw new ApiError('QUOTE_EXPIRED', 'quote expired');
  if (q.config_hash !== active.configHash || q.release_id !== active.releaseId)
    throw new ApiError('QUOTE_EXPIRED', 'rules changed; request a new quote');
  const cfg = active.config;
  assertModeEnabled(cfg, q.mode, q.answer_mode);
  await lockPlayerActivity(tx, userId, now);
  if (await hasBlockingLock(tx, userId, now))
    throw new ApiError('CONFLICT', 'leave the room/queue before starting a solo run', { reason: 'ACTIVITY_LOCKED' });

  const runId = newId();
  const ruleset = await rulesetId(q.mode === 'CLASSIC' ? 'classic' : 'topic', q.answer_mode, cfg);
  if (format && q.mode !== 'CLASSIC') throw new ApiError('VALIDATION_FAILED', 'format requires classic');
  if (
    format === 'TEN' &&
    (cfg.classic.questionsPerLevel !== 5 || cfg.classic.maxQuestions < 10 || cfg.classic.maxLevel < 2)
  )
    throw new ApiError('MODE_DISABLED', 'ten questions unavailable');
  const engine: ClassicState | TopicEngineState =
    q.mode === 'CLASSIC'
      ? initClassicState(cfg.classic, q.answer_mode, format)
      : { answered: 0, correct: 0, questionCount: cfg.topic.questionCount, streak: 0 };
  try {
    await tx`
      INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, topic_id, difficulty, release_id, config_hash, ruleset, state, engine_state, last_activity_at, started_at)
      VALUES (${runId}, ${userId}, ${q.mode}, ${q.answer_mode}, ${q.topic_id}, ${q.difficulty}, ${q.release_id}, ${q.config_hash}, ${ruleset}, 'NEXT_READY',
              ${tx.json(engine as never)}, ${new Date(now)}, ${new Date(now)})`;
  } catch (e) {
    if ((e as { code?: string }).code === '23505')
      throw new ApiError('ACTIVE_RUN_EXISTS', 'another run is already active');
    throw e;
  }
  // plan BEFORE charging: pool shortage never costs a credit
  const metric = soloSelectionMetric(tx, cfg, now, {
    mode: q.mode,
    topicId: q.topic_id ?? undefined,
    difficulty: q.difficulty ?? undefined,
  });
  if (q.mode === 'TOPIC') {
    const planned = await planTopic(tx, cfg, rng, {
      at: now,
      onSelection: metric.capture,
      releaseId: q.release_id,
      userId,
      topicId: q.topic_id!,
      answerMode: q.answer_mode,
      difficulty: q.difficulty!,
    });
    await insertPlan(tx, runId, 0, planned, cfg.topic.timeMs[q.answer_mode][q.difficulty!], ctx.now);
  } else {
    const planned = await planClassicLevel(tx, cfg, rng, {
      at: now,
      onSelection: metric.capture,
      releaseId: q.release_id,
      userId,
      answerMode: q.answer_mode,
      level: 1,
      excludeQuestionIds: new Set(),
      excludeFamilies: new Set(),
      precedingCategories: [],
    });
    if (!planned) throw new ApiError('POOL_UNAVAILABLE', 'not enough approved questions to start');
    await insertPlan(tx, runId, 0, planned, stageForLevel(cfg.classic, 1).timeMs[q.answer_mode], ctx.now);
  }
  const spent = await spendForEntry(tx, userId, policyFrom(cfg), q.cost, runId, quoteId, now);
  await tx`UPDATE economy.entry_quotes SET used_at = ${new Date(now)} WHERE quote_id = ${quoteId}`;
  await metric.record();
  const [run] = await tx<RunRow[]>`SELECT * FROM game.solo_runs WHERE run_id = ${runId}`;
  return {
    run: runDto(cfg, run!),
    entry: {
      freeSpent: spent.freeSpent,
      reserveSpent: spent.reserveSpent,
      free: spent.state.freeBalance,
      reserve: spent.state.reserveBalance,
    },
  };
}

export async function getRun(sql: Sql, ctx: SoloCtx, userId: string, runId: string) {
  return sql.begin(async (tx) => {
    let run = await lockRun(tx, runId, userId);
    const cfg = await releaseConfig(tx, run.release_id);
    run = (await reconcile(tx, cfg, run, ctx.now)).run;
    let question = null;
    if (run.state === 'QUESTION_OPEN') {
      const p = await planRow(tx, run.run_id, run.question_index);
      question = await publicQuestion(tx, cfg, p as never, ctx.media, ctx.now);
    }
    return {
      run: runDto(cfg, run),
      question,
      settlement: storedSettlement(run),
      last: run.state === 'REVEAL' ? await lastAnswered(tx, cfg, ctx, run) : null,
      marks: run.state === 'FINISHED' || run.state === 'CANCELLED' ? [] : await recentMarks(tx, run.run_id),
    };
  });
}

/** Right or wrong for the latest answers, so the progress bar keeps its colours when a run is opened again. */
async function recentMarks(tx: TxSql, runId: string) {
  return tx<{ index: number; correct: boolean }[]>`
    SELECT question_index AS index, is_correct AS correct FROM game.solo_answers
    WHERE run_id = ${runId} ORDER BY question_index DESC LIMIT 30`;
}

/** The question a REVEAL belongs to, so an app that is reopened (or let the clock run out) still shows it. */
async function lastAnswered(tx: TxSql, cfg: GameConfig, ctx: SoloCtx, run: RunRow) {
  const [a] = await tx<{ question_index: number; is_correct: boolean; option_id: string | null }[]>`
    SELECT question_index, is_correct, option_id FROM game.solo_answers
    WHERE run_id = ${run.run_id} ORDER BY question_index DESC LIMIT 1`;
  const p = a && (await planRow(tx, run.run_id, a.question_index));
  if (!p?.opened_at) return null;
  return {
    question: await publicQuestion(tx, cfg, p as never, ctx.media, ctx.now),
    reveal: await revealFor(tx, p.variant_id),
    correct: a!.is_correct,
    optionId: a!.option_id,
  };
}

/** The stored reward breakdown of a finished run, so a reload shows the same report card (KI-REV-06). */
function storedSettlement(run: RunRow) {
  return run.state === 'FINISHED' ? (run.settlement ?? null) : null;
}

export async function openNext(sql: Sql, ctx: SoloCtx, userId: string, runId: string, expectedRevision: number) {
  return sql.begin(async (tx) => {
    let run = await lockRun(tx, runId, userId);
    if (!(await lockActiveExposureUsers(tx, [run.user_id])).has(run.user_id))
      throw new ApiError('UNAUTHORIZED', 'player account is unavailable');
    const cfg = await releaseConfig(tx, run.release_id);
    const rec = await reconcile(tx, cfg, run, ctx.now);
    run = rec.run;
    if (run.state === 'QUESTION_OPEN') {
      // retry of an already-open question: same deadline, same content
      const p = await planRow(tx, run.run_id, run.question_index);
      return { run: runDto(cfg, run), question: await publicQuestion(tx, cfg, p as never, ctx.media, ctx.now) };
    }
    if (rec.timedOut) return { run: runDto(cfg, run), question: null, timedOut: true };
    if (run.state === 'FINISHED' || run.state === 'CANCELLED' || run.state === 'REVIVE_OFFER') {
      return { run: runDto(cfg, run), question: null, settlement: storedSettlement(run) };
    }
    if (run.revision !== expectedRevision) throw new ApiError('CONFLICT', 'stale revision', { revision: run.revision });
    let p = await planRow(tx, run.run_id, run.question_index);
    if (!p && isClassic(run)) {
      const prior = await tx<{ question_id: string; fact_family_id: string; category: string }[]>`
        SELECT qv.question_id, qv.fact_family_id, qv.primary_category AS category FROM ${PLAN_FROM(tx)}
        WHERE q.run_id = ${run.run_id} ORDER BY q.question_index`;
      const metric = soloSelectionMetric(tx, cfg, ctx.now, { mode: 'CLASSIC' });
      const planned = await planClassicLevel(tx, cfg, ctx.rng, {
        at: ctx.now,
        onSelection: metric.capture,
        releaseId: run.release_id,
        userId,
        answerMode: run.answer_mode,
        level: run.engine_state.level,
        excludeQuestionIds: new Set(prior.map((x) => x.question_id)),
        excludeFamilies: new Set(prior.map((x) => x.fact_family_id)),
        precedingCategories: prior.slice(-cfg.pool.classicMaxConsecutive).map((x) => x.category),
      });
      if (!planned) {
        const f = await finishRun(tx, cfg, run, 'POOL_EXHAUSTED', ctx.now);
        await metric.record(true);
        return { run: runDto(cfg, f.run), question: null, settlement: f.settlement };
      }
      p = await insertPlan(
        tx,
        run.run_id,
        run.question_index,
        planned,
        stageForLevel(cfg.classic, run.engine_state.level).timeMs[run.answer_mode],
        ctx.now,
      );
      await metric.record();
    }
    if (!p) throw new ApiError('INVALID_STATE', 'no further questions');
    const opened = new Date(ctx.now);
    const deadline = new Date(ctx.now + p.limit_ms);
    // open the question and record the exposure in one round trip (same rows and values as the two statements before).
    // The exposure's ids come from the plan row read above, which reads them through the immutable content version.
    // nonce is no longer written: nothing ever read it (DBL-02).
    await tx`
      WITH opened AS (
        UPDATE game.solo_question_plan SET opened_at = ${opened}, deadline_at = ${deadline}
        WHERE run_id = ${run.run_id} AND question_index = ${p.question_index}
        RETURNING question_index)
      INSERT INTO game.question_exposures (user_id, context_id, question_index, question_id, fact_family_id, topic_id, answer_mode, difficulty)
      SELECT ${run.user_id}, ${run.run_id}, o.question_index, ${p.question_id}, ${p.fact_family_id}, ${run.topic_id}, ${run.answer_mode}, ${p.difficulty}
      FROM opened o
      ON CONFLICT DO NOTHING`;
    run = await saveRun(tx, run, { state: 'QUESTION_OPEN' }, ctx.now);
    await recordFactExposuresTx(tx, cfg, [{ user_id: run.user_id, fact_family_id: p.fact_family_id }]);
    return {
      run: runDto(cfg, run),
      question: await publicQuestion(tx, cfg, { ...p, opened_at: opened, deadline_at: deadline }, ctx.media, ctx.now),
    };
  });
}

export async function submitAnswer(sql: Sql, ctx: SoloCtx, userId: string, runId: string, sub: AnswerSubmission) {
  return sql.begin(async (tx) => {
    let run = await lockRun(tx, runId, userId);
    const cfg = await releaseConfig(tx, run.release_id);
    if (sub.answerMode !== run.answer_mode) throw new ApiError('ANSWER_MODE_MISMATCH', 'run answer mode differs');
    // the planned question and any earlier answer to it, in one round trip
    const [row] = await tx<
      (PlanRow & { a_request_id: string | null; a_is_correct: boolean | null; a_answer_kind: string | null })[]
    >`
      SELECT ${PLAN_COLUMNS(tx)}, a.request_id AS a_request_id, a.is_correct AS a_is_correct, a.answer_kind AS a_answer_kind
      FROM ${PLAN_FROM(tx)}
      LEFT JOIN game.solo_answers a ON a.run_id = q.run_id AND a.question_index = q.question_index
      WHERE q.run_id = ${runId} AND q.variant_id = ${sub.variantId} AND qv.question_id = ${sub.questionId}`;
    if (!row) throw new ApiError('INVALID_STATE', 'question is not part of this run');
    const { a_request_id, a_is_correct, a_answer_kind, ...target } = row;
    const prior =
      a_answer_kind !== null
        ? { request_id: a_request_id, is_correct: a_is_correct!, answer_kind: a_answer_kind }
        : null;
    if (prior) {
      // network retry with the same requestId returns the original lock — not a second answer
      if (prior.request_id === sub.requestId) {
        return {
          replayed: true,
          correct: prior.is_correct,
          kind: prior.answer_kind,
          reveal: await revealFor(tx, target.variant_id),
          run: runDto(cfg, run),
          events: [],
        };
      }
      throw new ApiError('CONFLICT', 'question already answered', { revision: run.revision });
    }
    const rec = await reconcile(tx, cfg, run, ctx.now, target);
    run = rec.run;
    if (rec.timedOut) {
      return {
        replayed: false,
        late: true,
        correct: false,
        kind: 'TIMEOUT',
        reveal: await revealFor(tx, target.variant_id),
        run: runDto(cfg, run),
        events: [],
      };
    }
    if (run.state !== 'QUESTION_OPEN' || target.question_index !== run.question_index)
      throw new ApiError('INVALID_STATE', 'question is not open', { state: run.state });
    if (run.revision !== sub.expectedRevision)
      throw new ApiError('CONFLICT', 'stale revision', { revision: run.revision });
    const key = await loadVariantKey(tx, target.variant_id);
    const j = judgeSubmission(cfg, key, sub); // empty text → INVALID_ANSWER_PAYLOAD (question stays open)
    const elapsed = ctx.now - target.opened_at!.getTime();
    await tx`
      INSERT INTO game.solo_answers (run_id, question_index, answer_kind, option_id, private_text, matched, is_correct, received_at, elapsed_ms, request_id)
      VALUES (${runId}, ${target.question_index}, ${j.kind}, ${j.optionId}, ${j.privateText}, ${j.matched}, ${j.correct}, ${new Date(ctx.now)}, ${elapsed}, ${sub.requestId})`;
    const r = await applyJudged(
      tx,
      cfg,
      run,
      { correct: j.correct, kind: j.kind, elapsedMs: elapsed, limitMs: target.limit_ms },
      ctx.now,
    );
    return {
      replayed: false,
      correct: j.correct,
      kind: j.kind,
      yourAnswer: j.kind === 'TEXT' ? j.privateText : j.optionId,
      elapsedMs: elapsed,
      reveal: await revealFor(tx, target.variant_id),
      run: runDto(cfg, r.run),
      events: r.events,
      settlement: r.settlement,
    };
  });
}

export type ReviveMethod = 'GEMS' | 'AD';

/**
 * Revive a classic run that is offering one.
 * - GEMS: 1st 30 汪鑽 (+2 lives), 2nd 60 (full lives), streak kept. Debit and run change in ONE transaction; the
 *   ledger source (REVIVE, runId, use index) is unique, so a retried request can never charge twice.
 * - AD: a VERIFIED rewarded-ad session for this run; first death only, once per day, +1 life,
 *   streak resets. The session is consumed in the same transaction, so one ad can never revive twice.
 * Any revive makes the run personal-only (isPureRun).
 */
export async function revive(
  tx: TxSql,
  ctx: SoloCtx,
  flagsCfg: GameConfig,
  userId: string,
  runId: string,
  expectedRevision: number,
  method: ReviveMethod = 'GEMS',
  adSessionId?: string,
) {
  assertFlag(flagsCfg, 'revive');
  let run = await lockRun(tx, runId, userId);
  const cfg = await releaseConfig(tx, run.release_id);
  run = (await reconcile(tx, cfg, run, ctx.now)).run;
  if (run.state !== 'REVIVE_OFFER' || !isClassic(run))
    throw new ApiError(run.state === 'FINISHED' ? 'EXPIRED' : 'INVALID_STATE', 'no revive available', {
      state: run.state,
    });
  if (run.revision !== expectedRevision) throw new ApiError('CONFLICT', 'stale revision', { revision: run.revision });
  let next: ClassicState;
  let events: Record<string, unknown>[];
  let charged: { currency: 'gems'; amount: number } | { currency: 'ad'; amount: 0 };
  if (method === 'AD') {
    if (!flagsCfg.flags.rewardedAds || !cfg.flags.rewardedAds) throw new ApiError('MODE_DISABLED', 'ad revive is off');
    if (!canAdRevive(cfg.classic, run.engine_state))
      throw new ApiError('INVALID_STATE', 'the ad revive is only for the first time you run out of lives');
    if (!adSessionId) throw new ApiError('VALIDATION_FAILED', 'adSessionId required');
    await consumeReviveSession(tx, flagsCfg, userId, adSessionId, runId, ctx.now);
    const r = applyClassicAdRevive(cfg.classic, run.engine_state);
    next = r.state;
    events = await applyClassicEvents(tx, cfg, run, r.events, ctx.now);
    charged = { currency: 'ad', amount: 0 };
  } else {
    if (!canRevive(cfg.classic, run.engine_state)) throw new ApiError('INVALID_STATE', 'no paid revive left');
    // price = f(pinned release, paid revives used); the revision check above guarantees it equals the price shown
    const r = applyClassicRevive(cfg.classic, run.engine_state);
    await debit(tx, userId, 'gems', r.price, {
      sourceType: 'REVIVE',
      sourceId: runId,
      componentId: String(run.engine_state.revivesUsed),
      transactionGroup: newId(),
    });
    next = r.state;
    events = await applyClassicEvents(tx, cfg, run, r.events, ctx.now);
    charged = { currency: 'gems', amount: r.price };
  }
  recordClassicReceipt(next, events);
  const finished = next.status === 'FINISHED';
  run = await saveRun(
    tx,
    run,
    {
      engine_state: next,
      state: finished ? 'FINISHED' : 'NEXT_READY',
      revives_used: next.revivesUsed + (next.adRevivesUsed ?? 0),
      revive_deadline_at: null,
      score: next.score,
      levels_cleared: next.levelsCleared,
      finished_at: finished ? new Date(ctx.now) : null,
      finish_reason: finished ? (next.finishReason ?? null) : null,
    },
    ctx.now,
  );
  const settlement = finished ? await settle(tx, cfg, run, ctx.now) : null;
  return { run: runDto(cfg, run), events, settlement, charged };
}

export async function finish(tx: TxSql, ctx: SoloCtx, userId: string, runId: string, expectedRevision: number) {
  let run = await lockRun(tx, runId, userId);
  const cfg = await releaseConfig(tx, run.release_id);
  run = (await reconcile(tx, cfg, run, ctx.now)).run;
  if (run.state === 'FINISHED' || run.state === 'CANCELLED')
    return { run: runDto(cfg, run), settlement: storedSettlement(run) };
  if (run.revision !== expectedRevision) throw new ApiError('CONFLICT', 'stale revision', { revision: run.revision });
  if (run.state === 'QUESTION_OPEN') {
    // an opened question cannot be paused: leaving counts it as a timeout first
    const p = await planRow(tx, run.run_id, run.question_index);
    await tx`INSERT INTO game.solo_answers (run_id, question_index, answer_kind, is_correct, received_at) VALUES (${run.run_id}, ${p!.question_index}, 'TIMEOUT', false, ${new Date(ctx.now)}) ON CONFLICT DO NOTHING`;
    run = (await applyJudged(tx, cfg, run, { correct: false, kind: 'TIMEOUT', limitMs: p!.limit_ms }, ctx.now)).run;
    if (run.state === 'FINISHED') return { run: runDto(cfg, run), settlement: storedSettlement(run) };
  }
  const f = await finishRun(tx, cfg, run, run.state === 'REVIVE_OFFER' ? 'DIED' : 'QUIT', ctx.now);
  return { run: runDto(cfg, f.run), settlement: f.settlement };
}

/** Cancel before the first question is revealed → one-time refund to original sources. */
export async function cancel(tx: TxSql, ctx: SoloCtx, userId: string, runId: string) {
  const run = await lockRun(tx, runId, userId);
  const cfg = await releaseConfig(tx, run.release_id);
  const [opened] =
    await tx`SELECT 1 FROM game.solo_question_plan WHERE run_id = ${runId} AND opened_at IS NOT NULL LIMIT 1`;
  if (opened || run.state !== 'NEXT_READY' || run.question_index !== 0)
    throw new ApiError('INVALID_STATE', 'run can no longer be cancelled; finish it instead');
  const credits = await refundEntry(tx, userId, policyFrom(cfg), runId, 'CANCELLED_BEFORE_FIRST_REVEAL', ctx.now);
  const next = await saveRun(
    tx,
    run,
    { state: 'CANCELLED', finished_at: new Date(ctx.now), finish_reason: 'CANCELLED' },
    ctx.now,
  );
  return {
    run: runDto(cfg, next),
    refunded: credits ? { free: credits.freeBalance, reserve: credits.reserveBalance } : null,
  };
}

/** Scheduled sweep: materialize expired timers for idle runs (jobs). */
export async function sweepRuns(sql: Sql, now: number, limit = 200): Promise<number> {
  const stale = await sql<{ run_id: string; user_id: string }[]>`
    SELECT run_id, user_id FROM game.solo_runs
    WHERE state NOT IN ('FINISHED', 'CANCELLED') AND last_activity_at < ${new Date(now - 60_000)}
    ORDER BY last_activity_at LIMIT ${limit}`;
  let changed = 0;
  for (const s of stale) {
    await sql.begin(async (tx) => {
      const run = await lockRun(tx, s.run_id, s.user_id);
      const cfg = await releaseConfig(tx, run.release_id);
      const r = await reconcile(tx, cfg, run, now);
      if (r.run.revision !== run.revision) changed++;
    });
  }
  return changed;
}
