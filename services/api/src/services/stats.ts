/**
 * Server-authoritative player statistics, achievements and milestones (handoff D, NEW-PROF-01..05).
 *
 * - recordStats() runs inside the settlement transaction of a solo run or a match, and only there. A game never counts
 *   twice because those callers settle once: a solo run checks solo_runs.settled_at under its row lock, a match checks
 *   ops.settlement_inbox under its row lock (both permanent). stat_events is a second, short-lived guard inside the
 *   transaction; it is pruned after 30 days (DBL-05, docs/DATA_RETENTION_POLICY.md).
 * - Only finished, settled solo runs and COMPLETED matches count. Cancelled runs, aborted / no-contest matches and room
 *   leavers do not. A ranked leaver counts as a game and a loss, as the rating does.
 * - evaluateAwards() unlocks achievements and milestone tiers whose whitelisted condition is met. The primary key
 *   (user_id, award_id) is the grant key. Rewards are not granted (definitions carry reward: null pending approval).
 * - Accuracy and win rate are derived on read; with no questions or games they are null ("no record"), never 0.
 */
import type { AnySql, TxSql } from '@ka/db';
import {
  ACHIEVEMENTS,
  ApiError,
  SHOWCASE_SLOTS,
  MILESTONES,
  milestoneAwardId,
  type AchievementDef,
  type Metric,
  type StatScope,
} from '@ka/shared';

import { DIFFICULTIES, MODES } from './topics';

interface TopicAwardProgress {
  scope: string;
  tiers: number;
  masteries: number;
}

/** Count each earned tier once, regardless of how many ruleset versions recorded it. */
function topicAwardProgress(sql: AnySql, userId: string) {
  return sql`
    SELECT 'TOPIC:' || answer_mode AS scope, sum(tiers)::int AS tiers,
           count(*) FILTER (WHERE mastery)::int AS masteries
    FROM (
      SELECT answer_mode, topic_id, count(DISTINCT difficulty)::int AS tiers,
             answer_mode = ANY(${MODES}::text[])
               AND count(DISTINCT difficulty) FILTER (WHERE difficulty = ANY(${DIFFICULTIES}::text[]))
                   = ${DIFFICULTIES.length} AS mastery
      FROM game.topic_progress
      WHERE user_id = ${userId} AND best_stars = 3
      GROUP BY answer_mode, topic_id
    ) AS by_topic
    GROUP BY answer_mode
  `;
}

export interface StatDelta {
  userId: string;
  /** dedup key: 'run:<runId>' or 'match:<matchId>:<userId>' */
  eventKey: string;
  mode: 'CLASSIC' | 'TOPIC' | 'RANKED' | 'ROOM';
  answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  questions: number;
  correct: number;
  outcome?: 'WIN' | 'LOSS' | 'DRAW' | null;
  score?: number | null;
  levels?: number | null;
  /** longest run of consecutive correct answers in this game; solo only (null for matches) */
  bestStreak?: number | null;
  playMs?: number;
}

interface StatRow {
  scope: string;
  games: number;
  questions: number;
  correct: number;
  wins: number;
  losses: number;
  draws: number;
  best_score: string | number | null;
  best_levels: number | null;
  best_streak: number | null;
  play_ms: string | number;
}

/**
 * Apply one settled game to the ALL, mode and mode:answerMode rows. Returns award ids newly unlocked.
 *
 * One statement claims the event, upserts the three scope rows and reads back everything evaluateAwards() needs (every
 * stats row, three-star tier counts, awards already held); a second statement inserts any newly met awards. Same rows,
 * same guards and same results as the claim, three upserts and reads it replaces.
 */
export async function recordStats(tx: TxSql, d: StatDelta, now: number): Promise<string[]> {
  const correct = Math.min(Math.max(0, d.correct), Math.max(0, d.questions));
  const questions = Math.max(0, d.questions);
  const w = d.outcome === 'WIN' ? 1 : 0;
  const l = d.outcome === 'LOSS' ? 1 : 0;
  const dr = d.outcome === 'DRAW' ? 1 : 0;
  const playMs = Math.max(0, Math.round(d.playMs ?? 0));
  const scopes = ['ALL', d.mode, `${d.mode}:${d.answerMode}`];
  const at = new Date(now);
  const [r] = await tx<{ fresh: number; stats: StatRow[]; stars: TopicAwardProgress[]; have: string[] }[]>`
    WITH ev AS (
      INSERT INTO game.stat_events (event_key, user_id, applied_at) VALUES (${d.eventKey}, ${d.userId}, ${at})
      ON CONFLICT DO NOTHING RETURNING event_key
    ), up AS (
      INSERT INTO game.player_stats AS s (user_id, scope, games, questions, correct, wins, losses, draws, best_score, best_levels, best_streak, play_ms, updated_at)
      SELECT ${d.userId}::uuid, x.scope, 1, ${questions}::int, ${correct}::int, ${w}::int, ${l}::int, ${dr}::int,
             ${d.score ?? null}::bigint, ${d.levels ?? null}::int, ${d.bestStreak ?? null}::int, ${playMs}::bigint, ${at}::timestamptz
      FROM unnest(${scopes}::text[]) AS x(scope)
      WHERE EXISTS (SELECT 1 FROM ev)
      ON CONFLICT (user_id, scope) DO UPDATE SET
        games = s.games + 1,
        questions = s.questions + EXCLUDED.questions,
        correct = s.correct + EXCLUDED.correct,
        wins = s.wins + EXCLUDED.wins,
        losses = s.losses + EXCLUDED.losses,
        draws = s.draws + EXCLUDED.draws,
        best_score = greatest(s.best_score, EXCLUDED.best_score),
        best_levels = greatest(s.best_levels, EXCLUDED.best_levels),
        best_streak = greatest(s.best_streak, EXCLUDED.best_streak),
        play_ms = s.play_ms + EXCLUDED.play_ms,
        updated_at = EXCLUDED.updated_at
      RETURNING s.*
    )
    SELECT (SELECT count(*) FROM ev)::int AS fresh,
      (SELECT coalesce(json_agg(row_to_json(t)), '[]'::json) FROM (
         SELECT * FROM up
         UNION ALL
         SELECT * FROM game.player_stats p WHERE p.user_id = ${d.userId} AND NOT (p.scope = ANY(${scopes}::text[]))
       ) t) AS stats,
      (SELECT coalesce(json_agg(st), '[]'::json) FROM (${topicAwardProgress(tx, d.userId)}) st) AS stars,
      (SELECT coalesce(json_agg(award_id), '[]'::json) FROM game.player_awards WHERE user_id = ${d.userId}) AS have`;
  if (!r || r.fresh === 0) return [];
  return grantMetAwards(tx, d.userId, now, d.eventKey, readerOf(r.stats, r.stars), new Set(r.have));
}

const COLUMN: Record<Exclude<Metric, 'threeStarTiers' | 'nineStarMasteries'>, keyof StatRow> = {
  games: 'games',
  questions: 'questions',
  correct: 'correct',
  wins: 'wins',
  bestScore: 'best_score',
  bestLevels: 'best_levels',
};

type Reader = (metric: Metric, scope: StatScope) => number;

function readerOf(rows: StatRow[], stars: TopicAwardProgress[]): Reader {
  const byScope = new Map(rows.map((r) => [r.scope, r]));
  const starBy = new Map(stars.map((s) => [s.scope, s]));
  return (metric: Metric, scope: StatScope): number => {
    if (metric === 'threeStarTiers' || metric === 'nineStarMasteries') {
      const field = metric === 'threeStarTiers' ? 'tiers' : 'masteries';
      if (scope === 'ALL' || scope === 'TOPIC') return stars.reduce((n, s) => n + s[field], 0);
      return starBy.get(scope)?.[field] ?? 0;
    }
    const v = byScope.get(scope)?.[COLUMN[metric]];
    return v === null || v === undefined ? 0 : Number(v);
  };
}

/** Read every metric the definitions use, in two bounded queries. */
export async function metricReader(sql: AnySql, userId: string) {
  const rows = await sql<StatRow[]>`SELECT * FROM game.player_stats WHERE user_id = ${userId}`;
  const stars = await sql<TopicAwardProgress[]>`${topicAwardProgress(sql, userId)}`;
  return readerOf(rows, stars);
}

export async function evaluateAwards(tx: TxSql, userId: string, now: number, source: string | null) {
  const read = await metricReader(tx, userId);
  const have = new Set(
    (await tx<{ award_id: string }[]>`SELECT award_id FROM game.player_awards WHERE user_id = ${userId}`).map(
      (r) => r.award_id,
    ),
  );
  return grantMetAwards(tx, userId, now, source, read, have);
}

/** Insert every award whose condition is met and not yet held, in one statement; returns the ids newly unlocked. */
async function grantMetAwards(
  tx: TxSql,
  userId: string,
  now: number,
  source: string | null,
  read: Reader,
  have: Set<string>,
): Promise<string[]> {
  const due: { id: string; kind: 'ACHIEVEMENT' | 'MILESTONE'; version: number }[] = [];
  for (const a of ACHIEVEMENTS)
    if (!have.has(a.id) && read(a.condition.metric, a.condition.scope) >= a.condition.target)
      due.push({ id: a.id, kind: 'ACHIEVEMENT', version: a.version });
  for (const m of MILESTONES) {
    const v = read(m.metric, m.scope);
    for (let i = 0; i < m.tiers.length; i++) {
      const id = milestoneAwardId(m.id, i);
      if (!have.has(id) && v >= m.tiers[i]!) due.push({ id, kind: 'MILESTONE', version: m.version });
    }
  }
  if (due.length === 0) return [];
  const rows = await tx<{ award_id: string }[]>`
    INSERT INTO game.player_awards (user_id, award_id, kind, definition_version, unlocked_at, source_event)
    SELECT ${userId}::uuid, a.id, a.kind, a.v, ${new Date(now)}::timestamptz, ${source}::text
    FROM unnest(${due.map((x) => x.id)}::text[], ${due.map((x) => x.kind)}::text[], ${due.map((x) => x.version)}::int[])
      WITH ORDINALITY AS a(id, kind, v, ord)
    ORDER BY a.ord
    ON CONFLICT DO NOTHING RETURNING award_id`;
  const got = new Set(rows.map((x) => x.award_id));
  return due.filter((x) => got.has(x.id)).map((x) => x.id);
}

const ratio = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

/** Player-facing stats DTO: one entry per scope that has a record. */
/**
 * Collection progress (NEW-PROF-01): cosmetics of the active release the player owns, out of all of them. Bundles and
 * default items are left out (a bundle is a way to buy items, a default item is everyone's). Items from retired
 * releases stay in the inventory but do not count toward the current collection.
 */
async function collectionView(sql: AnySql, userId: string, releaseId: string | null) {
  if (!releaseId) return { owned: 0, total: 0, byType: [] };
  const rows = await sql<{ item_type: string; owned: number; total: number }[]>`
    SELECT s.item_type, count(i.item_id)::int AS owned, count(*)::int AS total
    FROM content.release_shop_items s
    LEFT JOIN economy.inventory i ON i.user_id = ${userId} AND i.item_id = s.item_id
    WHERE s.release_id = ${releaseId} AND s.item_type <> 'bundle' AND NOT s.is_default
    GROUP BY s.item_type ORDER BY s.item_type`;
  return {
    owned: rows.reduce((n, r) => n + r.owned, 0),
    total: rows.reduce((n, r) => n + r.total, 0),
    byType: rows.map((r) => ({ type: r.item_type, owned: r.owned, total: r.total })),
  };
}

export async function statsView(sql: AnySql, userId: string, activeReleaseId: string | null = null) {
  const rows = await sql<StatRow[]>`SELECT * FROM game.player_stats WHERE user_id = ${userId} ORDER BY scope`;
  const read = await metricReader(sql, userId);
  const collection = await collectionView(sql, userId, activeReleaseId);
  return {
    scopes: rows.map((r) => {
      const pvp = r.scope.startsWith('RANKED');
      const decided = r.wins + r.losses + r.draws;
      return {
        scope: r.scope,
        games: r.games,
        questions: r.questions,
        correct: r.correct,
        accuracyPct: ratio(r.correct, r.questions),
        playMinutes: Math.floor(Number(r.play_ms) / 60_000),
        bestScore: r.best_score === null ? null : Number(r.best_score),
        bestLevels: r.best_levels,
        bestStreak: r.best_streak,
        ...(pvp ? { wins: r.wins, losses: r.losses, draws: r.draws, winRatePct: ratio(r.wins, decided) } : {}),
      };
    }),
    threeStarTiers: read('threeStarTiers', 'ALL'),
    collection,
  };
}

function achievementDto(a: AchievementDef, value: number, unlockedAt: Date | undefined) {
  const unlocked = !!unlockedAt;
  const secret = a.hidden && !unlocked;
  return {
    id: a.id,
    category: a.category,
    rarity: a.rarity,
    hidden: a.hidden,
    title: secret ? '???' : a.title,
    description: secret ? '繼續遊玩來解鎖這個隱藏成就。' : a.description,
    iconAssetId: secret ? '' : a.iconAssetId,
    state: unlocked ? 'UNLOCKED' : value > 0 ? 'IN_PROGRESS' : 'LOCKED',
    progress: secret ? null : { value: Math.min(value, a.condition.target), target: a.condition.target },
    unlockedAt: unlockedAt?.toISOString() ?? null,
  };
}

/** Achievements and milestones for the profile: progress, unlock time, next milestone tier. */
export async function awardsView(sql: AnySql, userId: string) {
  const read = await metricReader(sql, userId);
  const rows = await sql<{ award_id: string; unlocked_at: Date }[]>`
    SELECT award_id, unlocked_at FROM game.player_awards WHERE user_id = ${userId}`;
  const at = new Map(rows.map((r) => [r.award_id, r.unlocked_at]));
  const [profile] = await sql<{ showcase: string[] }[]>`SELECT showcase FROM game.profiles WHERE user_id = ${userId}`;
  const achievements = ACHIEVEMENTS.map((a) =>
    achievementDto(a, read(a.condition.metric, a.condition.scope), at.get(a.id)),
  );
  const milestones = MILESTONES.map((m) => {
    const value = read(m.metric, m.scope);
    const reached = m.tiers.filter((_, i) => at.has(milestoneAwardId(m.id, i))).length;
    const next = m.tiers[reached];
    return {
      id: m.id,
      title: m.title,
      value,
      tiersReached: reached,
      tiers: m.tiers,
      next: next === undefined ? null : { tier: reached + 1, target: next, remaining: Math.max(0, next - value) },
    };
  });
  return {
    achievements,
    showcase: showcaseIds(profile?.showcase ?? [], at),
    showcaseSlots: SHOWCASE_SLOTS,
    unlockedCount: achievements.filter((a) => a.state === 'UNLOCKED').length,
    total: achievements.length,
    milestones,
  };
}

const isAchievement = (id: string) => ACHIEVEMENTS.some((a) => a.id === id);

/** Stored ids the player can still show: defined achievements they have unlocked, in their order, no repeats. */
function showcaseIds(stored: string[], unlocked: Map<string, Date>): string[] {
  return [...new Set(stored)].filter((id) => isAchievement(id) && unlocked.has(id)).slice(0, SHOWCASE_SLOTS);
}

/**
 * NEW-PROF-06: replace the profile showcase. Only the player's own unlocked achievements can be picked; milestone
 * awards, locked or unknown ids are refused with the offending ids in details.invalid.
 */
export async function setShowcase(tx: TxSql, userId: string, awardIds: string[]): Promise<string[]> {
  if (new Set(awardIds).size !== awardIds.length)
    throw new ApiError('VALIDATION_FAILED', 'each achievement can be shown once');
  if (awardIds.length > SHOWCASE_SLOTS)
    throw new ApiError('VALIDATION_FAILED', `at most ${SHOWCASE_SLOTS} achievements`, { max: SHOWCASE_SLOTS });
  const owned = await tx<{ award_id: string }[]>`
    SELECT award_id FROM game.player_awards
    WHERE user_id = ${userId} AND kind = 'ACHIEVEMENT' AND award_id = ANY(${awardIds})`;
  const have = new Set(owned.map((r) => r.award_id));
  const invalid = awardIds.filter((id) => !isAchievement(id) || !have.has(id));
  if (invalid.length) throw new ApiError('VALIDATION_FAILED', 'only unlocked achievements can be shown', { invalid });
  const [profile] = await tx`
    UPDATE game.profiles SET showcase = ${awardIds} WHERE user_id = ${userId} AND deleted_at IS NULL
    RETURNING user_id`;
  if (!profile) throw new ApiError('UNAUTHORIZED', 'account unavailable');
  return awardIds;
}
