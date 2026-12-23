/**
 * Server-only question planning (plan §02.2 抽題流程, §03.1, §03.3). Consumer of config.pool and config.ranked.
 * Candidates come from the immutable release pool index; revoked questions and disabled tiers are excluded.
 * Plans are stored server-side; clients only ever see the current question.
 */
import { sampleBoundedPool, tryBoundedDraw } from './bounded-pool';
import { membershipRelease } from './bank-membership';
import { int16At, int64At, unpackBase64, uuidAt } from '../lib/packed';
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
  type SelectionResult,
  type SelectionRequest,
  DIFFICULTIES,
} from '@ka/game-engine';
import { ApiError, type GameConfig } from '@ka/shared';
import { prefetchVariants, variantContent } from './variant-cache';
import { WeightedCache } from './weighted-cache';
import { loadLongTermSelectionInputs } from './exposure-v2';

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

/**
 * One row of a release's pool index, with the validity facts needed to filter it at serving time. A release's
 * content.release_variants rows are written once at publish and never change, so the rows for one filter can be kept
 * in memory per isolate (docs/DATABASE_SCALABILITY_AUDIT.md F-QP-01). What CAN change after publish is checked on
 * every call and is never cached: emergency revocations (content.revoked_questions), the serving time and the review
 * age. Rows carry ids, difficulty and category only: no prompt, option or answer text.
 */
interface PoolRow extends Candidate {
  validFrom: number | null;
  validTo: number | null;
  verifiedAt: number | null;
  volatile: boolean;
}

/** Per-isolate limit for immutable pool metadata. Estimate UTF-16 data plus decoded record and index overhead. */
export const POOL_CACHE_MAX_ROWS = 60_000;
export const POOL_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const poolCache = new WeightedCache<PoolRow[]>(POOL_CACHE_MAX_ROWS, POOL_CACHE_MAX_BYTES);

export function clearPoolCache() {
  poolCache.clear();
}

function poolKey(f: PoolFilter) {
  return JSON.stringify([
    f.releaseId,
    f.answerMode,
    f.locale,
    f.region,
    f.topicIds ? [...f.topicIds].sort() : null,
    f.difficulty ?? null,
    f.rankedOnly ?? false,
    f.categories ? [...f.categories].sort() : null,
  ]);
}

export async function poolRows(sql: AnySql, f: PoolFilter): Promise<PoolRow[]> {
  const key = poolKey(f);
  const hit = poolCache.get(key);
  if (hit) return hit;
  // One row back, not one per variant: each variant is a 62-byte binary record (three uuids, difficulty and category
  // as indexes into a dictionary, the volatile flag, verified_at in epoch ms or -1), base64 packed; the rare validity
  // windows come as a short sparse list. Same rows and values as the column-per-field read it replaces, about a third
  // of the bytes (docs/PERFORMANCE_BENCHMARK.md §solo, cold Classic start).
  const [packed] = await sql<
    { dict: string[] | null; recs: string; windows: [number, number | null, number | null][] }[]
  >`
    WITH p AS (
      SELECT DISTINCT rv.question_id, rv.variant_id, rv.fact_family_id, rv.difficulty, rv.category,
             rv.valid_from, rv.valid_to, rv.verified_at, rv.volatile
      FROM content.release_variants rv
      ${f.topicIds ? sql`JOIN content.release_topic_variants tv ON tv.release_id = rv.release_id AND tv.variant_id = rv.variant_id AND tv.topic_id = ANY(${f.topicIds}::uuid[])` : sql``}
      WHERE rv.release_id = ${membershipRelease(sql, f.releaseId)}
        AND rv.answer_mode = ${f.answerMode}
        AND rv.locale = ${f.locale} AND rv.region = ${f.region}
        ${f.difficulty ? sql`AND rv.difficulty = ${f.difficulty}` : sql``}
        ${f.rankedOnly ? sql`AND rv.ranked_eligible` : sql``}
        ${f.categories ? sql`AND rv.category = ANY(${f.categories}::text[])` : sql``}
    ), d AS (
      SELECT array_agg(s ORDER BY s) AS a FROM (SELECT difficulty AS s FROM p UNION SELECT category FROM p) x
    ), n AS (
      SELECT p.*, row_number() OVER (ORDER BY p.variant_id) - 1 AS i FROM p
    )
    SELECT (SELECT a FROM d) AS dict,
      coalesce((SELECT string_agg(encode(
                 uuid_send(n.question_id) || uuid_send(n.variant_id) || uuid_send(n.fact_family_id)
                 || int2send((array_position(d.a, n.difficulty) - 1)::int2)
                 || int2send((array_position(d.a, n.category) - 1)::int2)
                 || int2send((CASE WHEN n.volatile THEN 1 ELSE 0 END)::int2)
                 || int8send(coalesce(floor(extract(epoch FROM n.verified_at) * 1000)::bigint, -1)), 'base64'), '' ORDER BY n.i)
                FROM n, d), '') AS recs,
      (SELECT coalesce(json_agg(json_build_array(n.i,
                 floor(extract(epoch FROM n.valid_from) * 1000)::bigint,
                 floor(extract(epoch FROM n.valid_to) * 1000)::bigint) ORDER BY n.i), '[]'::json)
       FROM n WHERE n.valid_from IS NOT NULL OR n.valid_to IS NOT NULL) AS windows`;
  const dict = packed?.dict ?? [];
  const out: PoolRow[] = unpackBase64(packed?.recs ?? '', 62).map((b) => {
    const verified = int64At(b, 54);
    return {
      questionId: uuidAt(b, 0),
      variantId: uuidAt(b, 16),
      factFamilyId: uuidAt(b, 32),
      difficulty: dict[int16At(b, 48)] as Difficulty,
      category: dict[int16At(b, 50)]!,
      validFrom: null,
      validTo: null,
      verifiedAt: verified === -1 ? null : verified,
      volatile: int16At(b, 52) === 1,
    };
  });
  for (const [i, from, to] of packed?.windows ?? []) {
    out[i]!.validFrom = from === null ? null : Number(from);
    out[i]!.validTo = to === null ? null : Number(to);
  }
  // An overlapping request can finish its fill first. Cache only resolved data and never share SQL I/O.
  const filled = poolCache.get(key);
  if (filled) return filled;
  const bytes =
    128 +
    key.length * 2 +
    out.reduce(
      (sum, row) =>
        sum +
        240 +
        2 *
          (row.questionId.length +
            row.variantId.length +
            row.factFamilyId.length +
            row.category.length +
            row.difficulty.length),
      0,
    );
  poolCache.set(key, out, out.length, bytes);
  return out;
}

const DAY_MS = 86_400_000;

/** Same rules as the SQL this replaced: validity window at `at`, review age, and no revoked question. */
function servable(r: PoolRow, at: number, days: PoolFilter['verificationDays'], revoked: Set<string>) {
  if (r.validFrom !== null && r.validFrom > at) return false;
  if (r.validTo !== null && r.validTo <= at) return false;
  if (days) {
    if (r.verifiedAt === null) return false;
    if (!(r.verifiedAt > at - (r.volatile ? days.volatile : days.stable) * DAY_MS)) return false;
  }
  return !revoked.has(r.questionId);
}

/**
 * Emergency takedowns apply at once: the denylist is read on every planning call and never cached. It is a short list
 * (a handful of rows in normal operation), so reading it whole is cheaper than sending every candidate id.
 */
async function revokedQuestionIds(sql: AnySql): Promise<Set<string>> {
  const rows = await sql<{ question_id: string }[]>`SELECT question_id FROM content.revoked_questions`;
  return new Set(rows.map((r) => r.question_id));
}

/**
 * `revoked` lets a caller pass the denylist it has just read in the same round trip as the player's recent exposure
 * (recentExposureAndRevoked); without it the list is read here. Either way it is read fresh on every planning call.
 */
export async function loadCandidates(sql: AnySql, f: PoolFilter, revoked?: Set<string>): Promise<Candidate[]> {
  const at = f.at ?? Date.now();
  const rows = await poolRows(sql, f);
  revoked ??= await revokedQuestionIds(sql);
  return rows
    .filter((r) => servable(r, at, f.verificationDays, revoked))
    .map((r) => ({
      questionId: r.questionId,
      variantId: r.variantId,
      factFamilyId: r.factFamilyId,
      difficulty: r.difficulty,
      category: r.category,
    }));
}

/**
 * Recent exposure for one or many players (multiplayer uses the UNION). Bounded by config.pool: per player, the newest
 * recentGlobal exposures overall plus, with a topic scope, the newest recentPerTopic in that topic × mode × difficulty.
 * Each part is a LIMIT on an index walk per player (exposures_recent / exposures_recent_topic), so the cost does not
 * grow with a player's history (F-QP-02); one round trip for both parts.
 */
export async function recentExposure(
  sql: AnySql,
  cfg: GameConfig,
  userIds: string[],
  scope?: { topicId?: string; answerMode: AnswerMode; difficulty?: Difficulty },
): Promise<Map<string, number>> {
  return (await recentExposureAndRevoked(sql, cfg, userIds, scope, false)).recent;
}

/**
 * recentExposure() and, in the same round trip, the emergency denylist (content.revoked_questions, read whole and
 * fresh, exactly as revokedQuestionIds() reads it). Planning needs both, so this saves one round trip per plan.
 */
export async function recentExposureAndRevoked(
  sql: AnySql,
  cfg: GameConfig,
  userIds: string[],
  scope?: { topicId?: string; answerMode: AnswerMode; difficulty?: Difficulty },
  withRevoked = true,
): Promise<{ recent: Map<string, number>; revoked: Set<string> }> {
  const recent = new Map<string, number>();
  const revoked = new Set<string>();
  if (!userIds.length && !withRevoked) return { recent, revoked };
  const topic = scope?.topicId && scope.difficulty ? scope : null;
  const users = userIds.length ? userIds : [];
  const rows = await sql<{ question_id: string; fact_family_id: string | null; at: Date | null }[]>`
    SELECT e.question_id, e.fact_family_id, e.exposed_at AS at
    FROM unnest(${users}::uuid[]) AS u(user_id)
    CROSS JOIN LATERAL (
      SELECT x.question_id, x.fact_family_id, x.exposed_at FROM game.question_exposures x
      WHERE x.user_id = u.user_id ORDER BY x.exposed_at DESC LIMIT ${cfg.pool.recentGlobal}) e
    ${
      topic
        ? sql`UNION ALL
    SELECT e.question_id, e.fact_family_id, e.exposed_at AS at
    FROM unnest(${users}::uuid[]) AS u(user_id)
    CROSS JOIN LATERAL (
      SELECT x.question_id, x.fact_family_id, x.exposed_at FROM game.question_exposures x
      WHERE x.user_id = u.user_id AND x.topic_id = ${topic.topicId!} AND x.answer_mode = ${topic.answerMode}
        AND x.difficulty = ${topic.difficulty!}
      ORDER BY x.exposed_at DESC LIMIT ${cfg.pool.recentPerTopic}) e`
        : sql``
    }
    ${withRevoked ? sql`UNION ALL SELECT rq.question_id, NULL, NULL FROM content.revoked_questions rq` : sql``}`;
  for (const r of rows) {
    if (r.at === null) {
      revoked.add(r.question_id);
      continue;
    }
    const t = r.at.getTime();
    recent.set(r.question_id, Math.max(recent.get(r.question_id) ?? 0, t));
    recent.set(r.fact_family_id!, Math.max(recent.get(r.fact_family_id!) ?? 0, t));
  }
  return { recent, revoked };
}

export interface PlannedQuestion {
  candidate: Candidate;
  optionOrder: string[] | null;
  fallbackReason: string | null;
}

/**
 * Option ids per variant, ordered by option id. The variant cache holds each variant's immutable options, and the
 * caller (insertPlan) loads the planned variants into it anyway, so the options come from that one read instead of a
 * separate variant_options query.
 */
async function optionIdsFor(sql: AnySql, variantIds: string[]): Promise<Map<string, string[]>> {
  const m = new Map<string, string[]>();
  if (!variantIds.length) return m;
  await prefetchVariants(sql, variantIds);
  for (const id of variantIds) {
    const opts = (await variantContent(sql, id)).options;
    if (opts.length) m.set(id, opts.map((o) => o.id).sort(byCodepoint));
  }
  return m;
}

/** Same order as ORDER BY option_id: option ids are [a-z0-9] (0002), which every collation orders by code point. */
const byCodepoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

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

async function selectBounded(
  sql: AnySql,
  cfg: GameConfig,
  filter: PoolFilter,
  users: string[],
  rules: Omit<SelectionRequest, 'candidates'>,
) {
  if (cfg.pool.selectionAlgorithm !== 'v2') return null;
  return tryBoundedDraw(
    rules,
    () => sampleBoundedPool(sql, filter, rules),
    (sample) =>
      loadLongTermSelectionInputs(
        sql,
        cfg,
        users,
        sample.map((candidate) => candidate.factFamilyId),
      ),
  );
}

async function selectOrLoad(
  sql: AnySql,
  cfg: GameConfig,
  filter: PoolFilter,
  users: string[],
  rules: Omit<SelectionRequest, 'candidates'>,
  revoked: Set<string>,
  mixedRoom = false,
) {
  const fast = await selectBounded(sql, cfg, filter, users, rules);
  if (fast) return fast;
  const candidates = await loadCandidates(sql, filter, revoked);
  const longTerm = await loadLongTermSelectionInputs(
    sql,
    cfg,
    users,
    candidates.map((candidate) => candidate.factFamilyId),
  );
  const request = { ...rules, ...longTerm, candidates };
  try {
    return selectQuestions(request);
  } catch (e) {
    if (!mixedRoom || !(e instanceof PoolUnavailableError)) throw e;
    // Only the difficulty distribution is flexible in an ordinary mixed room.
    // Keep the original topic, approval, exposure, distinct-family and size constraints.
    const families = new Set<string>();
    const capacity = { EASY: 0, NORMAL: 0, HARD: 0 };
    for (const c of candidates) {
      if (
        families.has(c.factFamilyId) ||
        rules.excludeFamilies?.has(c.factFamilyId) ||
        rules.excludeQuestionIds?.has(c.questionId)
      )
        continue;
      families.add(c.factFamilyId);
      capacity[c.difficulty]++;
    }
    if (families.size < rules.count) throw e;
    const quota = { EASY: 0, NORMAL: 0, HARD: 0 };
    let left = rules.count;
    for (const d of DIFFICULTIES) {
      quota[d] = Math.min(capacity[d], rules.difficultyQuota[d] ?? 0);
      left -= quota[d];
    }
    if (!left) throw e;
    for (const d of ['NORMAL', 'EASY', 'HARD'] as const) {
      const add = Math.min(left, capacity[d] - quota[d]);
      quota[d] += add;
      left -= add;
    }
    return selectQuestions({ ...request, difficultyQuota: quota });
  }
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
    onSelection?: (result: SelectionResult, adjacentDifficulty?: boolean) => void;
  },
) {
  const { recent, revoked } = await recentExposureAndRevoked(sql, cfg, [p.userId], {
    topicId: p.topicId,
    answerMode: p.answerMode,
    difficulty: p.difficulty,
  });
  const filter: PoolFilter = {
    at: p.at,
    verificationDays: cfg.pool.verificationDays,
    releaseId: p.releaseId,
    answerMode: p.answerMode,
    locale: cfg.global.locales[0]!,
    region: cfg.global.regions[0]!,
    topicIds: [p.topicId],
    difficulty: p.difficulty,
  };
  const rules = {
    count: cfg.topic.questionCount,
    difficultyQuota: { [p.difficulty]: cfg.topic.questionCount },
    recentExposure: recent,
    rng,
  };
  try {
    const r = await selectOrLoad(sql, cfg, filter, [p.userId], rules, revoked);
    const plan = await withOptions(sql, r.picks, p.answerMode, rng, r.fallbackReason);
    p.onSelection?.(r);
    return plan;
  } catch (e) {
    if (e instanceof PoolUnavailableError)
      throw new ApiError('POOL_UNAVAILABLE', 'not enough approved questions for this tier', e.detail);
    throw e;
  }
}

/** A topic with this tag is played on its own page only: its questions are too specialised for the general run. */
export const NOT_CLASSIC_TAG = 'not-classic';
const classicTopicsOf = new Map<string, string[] | null>();

/** Topics classic draws from, or null for the whole pool when no topic opts out. A release never changes, so it is kept. */
async function classicTopics(sql: AnySql, releaseId: string): Promise<string[] | null> {
  const known = classicTopicsOf.get(releaseId);
  if (known !== undefined) return known;
  const rows = await sql<{ topic_id: string; out: boolean }[]>`
    SELECT topic_id, ${NOT_CLASSIC_TAG} = ANY(tags) AS out FROM content.release_topics WHERE release_id = ${releaseId}`;
  const list = rows.some((r) => r.out) ? rows.filter((r) => !r.out).map((r) => r.topic_id) : null;
  if (classicTopicsOf.size > 20) classicTopicsOf.clear();
  classicTopicsOf.set(releaseId, list);
  return list;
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
    onSelection?: (result: SelectionResult, adjacentDifficulty?: boolean) => void;
  },
  /** the player's recent exposure and the denylist when the caller read them already (solo-hot.ts) */
  pre?: { recent: Map<string, number>; revoked: Set<string> },
): Promise<PlannedQuestion[] | null> {
  const { recent, revoked } = pre ?? (await recentExposureAndRevoked(sql, cfg, [p.userId]));
  const filter: PoolFilter = {
    at: p.at,
    verificationDays: cfg.pool.verificationDays,
    releaseId: p.releaseId,
    answerMode: p.answerMode,
    locale: cfg.global.locales[0]!,
    region: cfg.global.regions[0]!,
  };
  if (cfg.rewards.classicV2) filter.topicIds = [cfg.rewards.classicV2.topicId];
  else filter.topicIds = (await classicTopics(sql, p.releaseId)) ?? undefined;
  const base = stageForLevel(cfg.classic, p.level).quota;
  const rules = {
    count: cfg.classic.questionsPerLevel,
    difficultyQuota: base,
    maxPerCategory: cfg.pool.classicCategoryCap,
    maxConsecutiveSameCategory: cfg.pool.classicMaxConsecutive,
    precedingCategories: p.precedingCategories,
    excludeQuestionIds: p.excludeQuestionIds,
    excludeFamilies: p.excludeFamilies,
    recentExposure: recent,
    rng,
  };
  const fast = await selectBounded(sql, cfg, filter, [p.userId], rules);
  if (fast) {
    const plan = await withOptions(sql, fast.picks, p.answerMode, rng, fast.fallbackReason);
    p.onSelection?.(fast);
    return plan;
  }
  const candidates = await loadCandidates(sql, filter, revoked);
  const longTerm = await loadLongTermSelectionInputs(
    sql,
    cfg,
    [p.userId],
    candidates.map((candidate) => candidate.factFamilyId),
  );
  const attempt = (quota: Record<Difficulty, number>) =>
    selectQuestions({
      ...rules,
      ...longTerm,
      candidates,
      difficultyQuota: quota,
    });
  try {
    const r = attempt(base);
    const plan = await withOptions(sql, r.picks, p.answerMode, rng, r.fallbackReason);
    p.onSelection?.(r);
    return plan;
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
    const fallbackReason = 'ADJACENT_DIFFICULTY' + (r.fallbackReason ? `+${r.fallbackReason}` : '');
    const plan = await withOptions(sql, r.picks, p.answerMode, rng, fallbackReason);
    p.onSelection?.(r, true);
    return plan;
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
    /** 極限攻防: difficulty mix for the plan (otherwise ranked or the friend-room default) */
    difficultyWeights?: Record<Difficulty, number>;
    /** 極限攻防 topic legs: questions and fact families already used by an earlier leg of the same match */
    excludeQuestionIds?: Set<string>;
    excludeFamilies?: Set<string>;
    /**
     * 極限攻防: when the pool cannot fill `questionCount`, try smaller plans down to this size (a duel needs a budget,
     * not an exact count; a used-up stream ends the match on the clocks)
     */
    minQuestions?: number;
    at?: number;
    onSelection?: (selection: SelectionResult) => void;
  },
): Promise<Awaited<ReturnType<typeof withOptions>>> {
  try {
    return await planMatchOnce(sql, cfg, rng, p);
  } catch (e) {
    const smaller = p.minQuestions ? Math.max(p.minQuestions, Math.floor(p.questionCount / 2)) : p.questionCount;
    if (e instanceof ApiError && e.code === 'POOL_UNAVAILABLE' && smaller < p.questionCount)
      return planMatch(sql, cfg, rng, { ...p, questionCount: smaller });
    throw e;
  }
}

async function planMatchOnce(sql: AnySql, cfg: GameConfig, rng: Rng, p: Parameters<typeof planMatch>[3]) {
  const locale = cfg.global.locales[0]!;
  const region = cfg.global.regions[0]!;
  const { recent, revoked } = await recentExposureAndRevoked(sql, cfg, p.userIds);
  try {
    const ranked = p.kind === 'RANKED';
    const filter: PoolFilter = {
      at: p.at,
      verificationDays: cfg.pool.verificationDays,
      releaseId: p.releaseId,
      answerMode: p.answerMode,
      locale,
      region,
      ...(ranked && p.topicIds
        ? // a ranked 極限攻防 leg plays one picked topic: ranked-eligible questions of that topic, no category quota
          { rankedOnly: true, topicIds: p.topicIds }
        : ranked
          ? { rankedOnly: true, categories: Object.keys(cfg.ranked.categoryWeights) }
          : { topicIds: p.topicIds, difficulty: p.difficulty && p.difficulty !== 'MIXED' ? p.difficulty : undefined }),
    };
    const difficultyQuota = p.difficultyWeights
      ? largestRemainder(p.questionCount, p.difficultyWeights, rng)
      : ranked
        ? largestRemainder(p.questionCount, cfg.ranked.difficultyWeights, rng)
        : p.difficulty && p.difficulty !== 'MIXED'
          ? { [p.difficulty]: p.questionCount }
          : largestRemainder(p.questionCount, { EASY: 40, NORMAL: 45, HARD: 15 }, rng);
    const r = await selectOrLoad(
      sql,
      cfg,
      filter,
      p.userIds,
      {
        count: p.questionCount,
        difficultyQuota,
        categoryQuota:
          ranked && !p.topicIds ? largestRemainder(p.questionCount, cfg.ranked.categoryWeights, rng) : undefined,
        recentExposure: recent,
        ...(p.excludeQuestionIds ? { excludeQuestionIds: p.excludeQuestionIds } : {}),
        ...(p.excludeFamilies ? { excludeFamilies: p.excludeFamilies } : {}),
        rng,
      },
      revoked,
      !ranked && p.difficulty === 'MIXED' && !p.difficultyWeights && !p.minQuestions,
    );
    const plan = await withOptions(sql, r.picks, p.answerMode, rng, r.fallbackReason);
    p.onSelection?.(r);
    return plan;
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
    WHERE tv.release_id = ${membershipRelease(sql, releaseId)} AND tv.topic_id = ${topicId}
      AND (rv.valid_from IS NULL OR rv.valid_from <= ${at})
      AND (rv.valid_to IS NULL OR rv.valid_to > ${at})
      ${verifiedRecently(sql, at, cfg.pool.verificationDays)}
      AND NOT EXISTS (SELECT 1 FROM content.revoked_questions rq WHERE rq.question_id = rv.question_id)
    GROUP BY rv.answer_mode, rv.difficulty`;
  const need = minPoolPerTier(cfg.topic.questionCount, cfg.pool.minPerTierFloor, cfg.pool.minPerTierFactor);
  return { need, rows };
}
