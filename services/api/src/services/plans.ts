/**
 * Server-only question planning (plan §02.2 抽題流程, §03.1, §03.3). Consumer of config.pool and config.ranked.
 * Candidates come from the immutable release pool index; revoked questions and disabled tiers are excluded.
 * Plans are stored server-side; clients only ever see the current question.
 */
import type { AnySql } from '@ka/db';
import {
  CLASSIC_ADJACENT_FALLBACK,
  PoolUnavailableError,
  largestRemainder,
  minPoolPerTier,
  selectQuestions,
  shuffleOptions,
  stageForLevel,
  type AnswerMode,
  type Candidate,
  type Difficulty,
  type Rng,
  DIFFICULTIES,
} from '@ka/game-engine';
import { ApiError, type GameConfig } from '@ka/shared';

export interface PoolFilter {
  releaseId: string;
  answerMode: AnswerMode;
  locale: string;
  region: string;
  topicIds?: string[];
  difficulty?: Difficulty;
  rankedOnly?: boolean;
  categories?: string[];
  /** Serving time (ms). Variants outside their release's validity window are not served (KI-REV-07). */
  at?: number;
  /** pool.verificationDays: a variant whose review is older than this (volatile or stable) is not served. */
  verificationDays?: { volatile: number; stable: number };
}

/** SQL condition: the variant's review is recent enough at `at` (KI-CFG-06). */
function verifiedRecently(sql: AnySql, at: Date, days: { volatile: number; stable: number } | undefined) {
  if (!days) return sql``;
  return sql`AND rv.verified_at > ${at}::timestamptz - make_interval(days => CASE WHEN rv.volatile THEN ${days.volatile}::int ELSE ${days.stable}::int END)`;
}

export async function loadCandidates(sql: AnySql, f: PoolFilter): Promise<Candidate[]> {
  const at = new Date(f.at ?? Date.now());
  const rows = await sql<
    { question_id: string; variant_id: string; fact_family_id: string; difficulty: Difficulty; category: string }[]
  >`
    SELECT DISTINCT rv.question_id, rv.variant_id, rv.fact_family_id, rv.difficulty, rv.category
    FROM content.release_variants rv
    ${f.topicIds ? sql`JOIN content.release_topic_variants tv ON tv.release_id = rv.release_id AND tv.variant_id = rv.variant_id AND tv.topic_id = ANY(${f.topicIds}::uuid[])` : sql``}
    WHERE rv.release_id = ${f.releaseId}
      AND rv.answer_mode = ${f.answerMode}
      AND rv.locale = ${f.locale} AND rv.region = ${f.region}
      ${f.difficulty ? sql`AND rv.difficulty = ${f.difficulty}` : sql``}
      ${f.rankedOnly ? sql`AND rv.ranked_eligible` : sql``}
      ${f.categories ? sql`AND rv.category = ANY(${f.categories}::text[])` : sql``}
      AND (rv.valid_from IS NULL OR rv.valid_from <= ${at})
      AND (rv.valid_to IS NULL OR rv.valid_to > ${at})
      ${verifiedRecently(sql, at, f.verificationDays)}
      AND NOT EXISTS (SELECT 1 FROM content.revoked_questions rq WHERE rq.question_id = rv.question_id)`;
  return rows.map((r) => ({
    questionId: r.question_id,
    variantId: r.variant_id,
    factFamilyId: r.fact_family_id,
    difficulty: r.difficulty,
    category: r.category,
  }));
}

/** Recent exposure for one or many players (multiplayer uses the UNION). Bounded by config.pool. */
export async function recentExposure(
  sql: AnySql,
  cfg: GameConfig,
  userIds: string[],
  scope?: { topicId?: string; answerMode: AnswerMode; difficulty?: Difficulty },
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!userIds.length) return out;
  const global = await sql<{ question_id: string; fact_family_id: string; at: Date }[]>`
    SELECT question_id, fact_family_id, exposed_at AS at FROM (
      SELECT question_id, fact_family_id, exposed_at, row_number() OVER (PARTITION BY user_id ORDER BY exposed_at DESC) AS rn
      FROM game.question_exposures WHERE user_id = ANY(${userIds}::uuid[])
    ) x WHERE rn <= ${cfg.pool.recentGlobal}`;
  const add = (r: { question_id: string; fact_family_id: string; at: Date }) => {
    const t = r.at.getTime();
    out.set(r.question_id, Math.max(out.get(r.question_id) ?? 0, t));
    out.set(r.fact_family_id, Math.max(out.get(r.fact_family_id) ?? 0, t));
  };
  global.forEach(add);
  if (scope?.topicId && scope.difficulty) {
    const topic = await sql<{ question_id: string; fact_family_id: string; at: Date }[]>`
      SELECT question_id, fact_family_id, exposed_at AS at FROM (
        SELECT question_id, fact_family_id, exposed_at, row_number() OVER (PARTITION BY user_id ORDER BY exposed_at DESC) AS rn
        FROM game.question_exposures
        WHERE user_id = ANY(${userIds}::uuid[]) AND topic_id = ${scope.topicId} AND answer_mode = ${scope.answerMode} AND difficulty = ${scope.difficulty}
      ) x WHERE rn <= ${cfg.pool.recentPerTopic}`;
    topic.forEach(add);
  }
  return out;
}

export interface PlannedQuestion {
  candidate: Candidate;
  optionOrder: string[] | null;
  fallbackReason: string | null;
}

async function optionIdsFor(sql: AnySql, variantIds: string[]): Promise<Map<string, string[]>> {
  const m = new Map<string, string[]>();
  if (!variantIds.length) return m;
  const rows = await sql<{ variant_id: string; option_id: string }[]>`
    SELECT variant_id, option_id FROM content.variant_options WHERE variant_id = ANY(${variantIds}::uuid[]) ORDER BY option_id`;
  for (const r of rows) m.set(r.variant_id, [...(m.get(r.variant_id) ?? []), r.option_id]);
  return m;
}

async function withOptions(
  sql: AnySql,
  picks: Candidate[],
  answerMode: AnswerMode,
  rng: Rng,
  fallbackReason: string | null,
): Promise<PlannedQuestion[]> {
  const opts =
    answerMode === 'MULTIPLE_CHOICE'
      ? await optionIdsFor(
          sql,
          picks.map((p) => p.variantId),
        )
      : new Map<string, string[]>();
  return picks.map((p) => ({
    candidate: p,
    optionOrder: answerMode === 'MULTIPLE_CHOICE' ? shuffleOptions(rng, opts.get(p.variantId) ?? []) : null,
    fallbackReason,
  }));
}

/** Topic: exactly N questions from the chosen difficulty; never cross topic or difficulty. */
export async function planTopic(
  sql: AnySql,
  cfg: GameConfig,
  rng: Rng,
  p: {
    releaseId: string;
    userId: string;
    topicId: string;
    answerMode: AnswerMode;
    difficulty: Difficulty;
    at?: number;
  },
) {
  const candidates = await loadCandidates(sql, {
    at: p.at,
    verificationDays: cfg.pool.verificationDays,
    releaseId: p.releaseId,
    answerMode: p.answerMode,
    locale: cfg.global.locales[0]!,
    region: cfg.global.regions[0]!,
    topicIds: [p.topicId],
    difficulty: p.difficulty,
  });
  const recent = await recentExposure(sql, cfg, [p.userId], {
    topicId: p.topicId,
    answerMode: p.answerMode,
    difficulty: p.difficulty,
  });
  try {
    const r = selectQuestions({
      candidates,
      count: cfg.topic.questionCount,
      difficultyQuota: { [p.difficulty]: cfg.topic.questionCount },
      recentExposure: recent,
      rng,
    });
    return withOptions(sql, r.picks, p.answerMode, rng, r.fallbackReason);
  } catch (e) {
    if (e instanceof PoolUnavailableError)
      throw new ApiError('POOL_UNAVAILABLE', 'not enough approved questions for this tier', e.detail);
    throw e;
  }
}

/**
 * Classic: one level at a time from the general pool, using the stage quota, category cap and
 * no-3-in-a-row ordering. Approved adjacent-difficulty fallback only (recorded). Returns null when exhausted.
 */
export async function planClassicLevel(
  sql: AnySql,
  cfg: GameConfig,
  rng: Rng,
  p: {
    releaseId: string;
    userId: string;
    answerMode: AnswerMode;
    level: number;
    excludeQuestionIds: Set<string>;
    excludeFamilies: Set<string>;
    precedingCategories: string[];
    at?: number;
  },
): Promise<PlannedQuestion[] | null> {
  const candidates = await loadCandidates(sql, {
    at: p.at,
    verificationDays: cfg.pool.verificationDays,
    releaseId: p.releaseId,
    answerMode: p.answerMode,
    locale: cfg.global.locales[0]!,
    region: cfg.global.regions[0]!,
  });
  const recent = await recentExposure(sql, cfg, [p.userId]);
  const base = stageForLevel(cfg.classic, p.level).quota;
  const attempt = (quota: Record<Difficulty, number>) =>
    selectQuestions({
      candidates,
      count: cfg.classic.questionsPerLevel,
      difficultyQuota: quota,
      maxPerCategory: cfg.pool.classicCategoryCap,
      maxConsecutiveSameCategory: cfg.pool.classicMaxConsecutive,
      precedingCategories: p.precedingCategories,
      excludeQuestionIds: p.excludeQuestionIds,
      excludeFamilies: p.excludeFamilies,
      recentExposure: recent,
      rng,
    });
  try {
    const r = attempt(base);
    return withOptions(sql, r.picks, p.answerMode, rng, r.fallbackReason);
  } catch (e) {
    if (!(e instanceof PoolUnavailableError)) throw e;
  }
  if (!cfg.pool.classicAdjacentFallback) return null;
  // shift shortfall to adjacent tiers using availability counts (families not yet used in this run)
  const avail: Record<Difficulty, number> = { EASY: 0, NORMAL: 0, HARD: 0 };
  const seen = new Set<string>();
  for (const c of candidates) {
    if (p.excludeFamilies.has(c.factFamilyId) || seen.has(c.factFamilyId)) continue;
    seen.add(c.factFamilyId);
    avail[c.difficulty]++;
  }
  const quota = { ...base };
  for (const d of DIFFICULTIES) {
    let short = quota[d] - avail[d];
    if (short <= 0) continue;
    quota[d] -= short;
    for (const alt of CLASSIC_ADJACENT_FALLBACK[d]) {
      const room = avail[alt] - quota[alt];
      const move = Math.min(room, short);
      if (move > 0) {
        quota[alt] += move;
        short -= move;
      }
    }
    if (short > 0) return null;
  }
  try {
    const r = attempt(quota);
    return withOptions(
      sql,
      r.picks,
      p.answerMode,
      rng,
      'ADJACENT_DIFFICULTY' + (r.fallbackReason ? `+${r.fallbackReason}` : ''),
    );
  } catch (e) {
    if (e instanceof PoolUnavailableError) return null;
    throw e;
  }
}

/** Ranked/room plan for a whole match — same questions and option order for every player. */
export async function planMatch(
  sql: AnySql,
  cfg: GameConfig,
  rng: Rng,
  p: {
    releaseId: string;
    kind: 'RANKED' | 'ROOM';
    answerMode: AnswerMode;
    userIds: string[];
    questionCount: number;
    topicIds?: string[];
    difficulty?: Difficulty | 'MIXED';
    at?: number;
  },
) {
  const locale = cfg.global.locales[0]!;
  const region = cfg.global.regions[0]!;
  const recent = await recentExposure(sql, cfg, p.userIds);
  try {
    if (p.kind === 'RANKED') {
      const candidates = await loadCandidates(sql, {
        at: p.at,
        verificationDays: cfg.pool.verificationDays,
        releaseId: p.releaseId,
        answerMode: p.answerMode,
        locale,
        region,
        rankedOnly: true,
        categories: Object.keys(cfg.ranked.categoryWeights),
      });
      const r = selectQuestions({
        candidates,
        count: p.questionCount,
        difficultyQuota: largestRemainder(p.questionCount, cfg.ranked.difficultyWeights, rng),
        categoryQuota: largestRemainder(p.questionCount, cfg.ranked.categoryWeights, rng),
        recentExposure: recent,
        rng,
      });
      return withOptions(sql, r.picks, p.answerMode, rng, r.fallbackReason);
    }
    const candidates = await loadCandidates(sql, {
      at: p.at,
      verificationDays: cfg.pool.verificationDays,
      releaseId: p.releaseId,
      answerMode: p.answerMode,
      locale,
      region,
      topicIds: p.topicIds,
      difficulty: p.difficulty && p.difficulty !== 'MIXED' ? p.difficulty : undefined,
    });
    const quota =
      p.difficulty && p.difficulty !== 'MIXED'
        ? { [p.difficulty]: p.questionCount }
        : largestRemainder(p.questionCount, { EASY: 40, NORMAL: 45, HARD: 15 }, rng);
    const r = selectQuestions({
      candidates,
      count: p.questionCount,
      difficultyQuota: quota,
      recentExposure: recent,
      rng,
    });
    return withOptions(sql, r.picks, p.answerMode, rng, r.fallbackReason);
  } catch (e) {
    if (e instanceof PoolUnavailableError)
      throw new ApiError('POOL_UNAVAILABLE', 'not enough approved questions for these settings', e.detail);
    throw e;
  }
}

/** Pool health per topic × answer mode × difficulty (distinct fact families, revocations excluded). */
export async function poolHealth(
  sql: AnySql,
  cfg: GameConfig,
  releaseId: string,
  topicId: string,
  atMs: number = Date.now(),
) {
  const at = new Date(atMs);
  const rows = await sql<{ answer_mode: AnswerMode; difficulty: Difficulty; families: number }[]>`
    SELECT rv.answer_mode, rv.difficulty, count(DISTINCT rv.fact_family_id)::int AS families
    FROM content.release_topic_variants tv
    JOIN content.release_variants rv ON rv.release_id = tv.release_id AND rv.variant_id = tv.variant_id
    WHERE tv.release_id = ${releaseId} AND tv.topic_id = ${topicId}
      AND (rv.valid_from IS NULL OR rv.valid_from <= ${at})
      AND (rv.valid_to IS NULL OR rv.valid_to > ${at})
      ${verifiedRecently(sql, at, cfg.pool.verificationDays)}
      AND NOT EXISTS (SELECT 1 FROM content.revoked_questions rq WHERE rq.question_id = rv.question_id)
    GROUP BY rv.answer_mode, rv.difficulty`;
  const need = minPoolPerTier(cfg.topic.questionCount, cfg.pool.minPerTierFloor, cfg.pool.minPerTierFactor);
  return { need, rows };
}
