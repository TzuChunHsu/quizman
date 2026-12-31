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
 *   (user_id, award_id) is the grant key. The achievements in force are the active release's catalog (migration
 *   0060, CMS ka_achievements) or the built-in ones.
 * - Achievement rewards are claimed by the player (claimAchievement): once per achievement, from the definition and item catalog frozen at unlock.
 * - From migration 0060 a settled game also counts the active day, the 終結連勝 counter and mission progress, in the
 *   same transaction and under the same once-per-game guard.
 * - Accuracy and win rate are derived on read; with no questions or games they are null ("no record"), never 0.
 */
import type { AnySql, TxSql } from '@ka/db';
import {
  ApiError,
  COUNTER_METRICS,
  STAT_MODES,
  SHOWCASE_SLOTS,
  MILESTONES,
  dayKey,
  isEmptyReward,
  milestoneAwardId,
  type AchievementDef,
  type GameConfig,
  type Metric,
  type MissionMetric,
  type RewardPaid,
  type RewardSpec,
  type StatScope,
} from '@ka/shared';

import { achievementCatalog } from './catalogs';
import { progressMissions } from './missions';
import { bumpCounter, counterValues, touchActiveDay } from './player-counters';
import type { ProfileRow } from './profiles';
import { payReward } from './reward-payout';
import { activeReleaseId } from './reward-grant';

import { DIFFICULTIES, MODES } from './topics';

export const ACHIEVEMENT_SOURCE = 'ACHIEVEMENT';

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
  /** operations-ready: this ranked win ended the opponent's win streak (終結連勝) */
  streakBreaker?: boolean;
  /** operations-ready: further mission increments of this game (topic stars, free revives) */
  missionExtras?: Partial<Record<MissionMetric, number>>;
  /** operations-ready §3: told which missions ("<periodKey>:<missionId>") this game completed */
  onMissions?: (completed: string[]) => void;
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
export async function recordStats(tx: TxSql, d: StatDelta, now: number, cfg?: GameConfig): Promise<string[]> {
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
  let counters: Record<string, number> = {};
  {
    await touchActiveDay(tx, d.userId, dayKey(now, cfg?.global.rewardTimezone ?? 'Asia/Taipei'));
    if ((d.mode === 'CLASSIC' || d.mode === 'TOPIC') && questions >= 10 && correct === questions)
      await bumpCounter(tx, d.userId, 'perfectSolo');
    if (d.streakBreaker) await bumpCounter(tx, d.userId, 'streakBreaks');
    if (cfg) {
      const done = await progressMissions(tx, cfg, d.userId, d.eventKey, missionEventOf(d, correct), now);
      if (done.length) d.onMissions?.(done);
    }
    counters = await counterValues(tx, d.userId);
  }
  return grantMetAwards(tx, d.userId, now, d.eventKey, readerOf(r.stats, r.stars, counters), new Set(r.have));
}

/** The mission increments of one settled game. */
function missionEventOf(d: StatDelta, correct: number) {
  return {
    mode: d.mode,
    increments: {
      games: 1,
      correct,
      typedCorrect: d.answerMode === 'TEXT_ENTRY' ? correct : 0,
      rankedWins: d.mode === 'RANKED' && d.outcome === 'WIN' ? 1 : 0,
      roomGames: d.mode === 'ROOM' ? 1 : 0,
      streakBreaks: d.streakBreaker ? 1 : 0,
      ...d.missionExtras,
    },
  };
}

const COLUMN: Record<
  'games' | 'questions' | 'correct' | 'wins' | 'bestScore' | 'bestLevels' | 'bestStreak',
  keyof StatRow
> = {
  games: 'games',
  questions: 'questions',
  correct: 'correct',
  wins: 'wins',
  bestScore: 'best_score',
  bestLevels: 'best_levels',
  bestStreak: 'best_streak',
};

type Reader = (metric: Metric, scope: StatScope) => number;

const isCounterMetric = (m: Metric) => (COUNTER_METRICS as readonly string[]).includes(m) || m === 'ownedCosmetics';

function readerOf(rows: StatRow[], stars: TopicAwardProgress[], counters: Record<string, number> = {}): Reader {
  const byScope = new Map(rows.map((r) => [r.scope, r]));
  const starBy = new Map(stars.map((s) => [s.scope, s]));
  return (metric: Metric, scope: StatScope): number => {
    if (metric === 'soloGames') return (byScope.get('CLASSIC')?.games ?? 0) + (byScope.get('TOPIC')?.games ?? 0);
    if (metric === 'typedCorrect')
      return STAT_MODES.reduce((sum, m) => sum + (byScope.get(`${m}:TEXT_ENTRY`)?.correct ?? 0), 0);
    if (isCounterMetric(metric)) return scope === 'ALL' ? (counters[metric] ?? 0) : 0;
    if (metric === 'threeStarTiers' || metric === 'nineStarMasteries') {
      const field = metric === 'threeStarTiers' ? 'tiers' : 'masteries';
      if (scope === 'ALL' || scope === 'TOPIC') return stars.reduce((n, s) => n + s[field], 0);
      return starBy.get(scope)?.[field] ?? 0;
    }
    const v = byScope.get(scope)?.[COLUMN[metric as keyof typeof COLUMN]];
    return v === null || v === undefined ? 0 : Number(v);
  };
}

/** Read every metric the definitions use, in three bounded queries. */
export async function metricReader(sql: AnySql, userId: string) {
  const rows = await sql<StatRow[]>`SELECT * FROM game.player_stats WHERE user_id = ${userId}`;
  const stars = await sql<TopicAwardProgress[]>`${topicAwardProgress(sql, userId)}`;
  return readerOf(rows, stars, await counterValues(sql, userId));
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
  const due: { id: string; kind: 'ACHIEVEMENT' | 'MILESTONE'; version: number; definition?: AchievementDef }[] = [];
  const rid = await activeReleaseId(tx);
  const defs = await achievementCatalog(tx, rid);
  for (const a of defs)
    if (!have.has(a.id) && read(a.condition.metric, a.condition.scope) >= a.condition.target)
      due.push({ id: a.id, kind: 'ACHIEVEMENT', version: a.version, definition: a });
  for (const m of MILESTONES) {
    const v = read(m.metric, m.scope);
    for (let i = 0; i < m.tiers.length; i++) {
      const id = milestoneAwardId(m.id, i);
      if (!have.has(id) && v >= m.tiers[i]!) due.push({ id, kind: 'MILESTONE', version: m.version });
    }
  }
  if (due.length === 0) return [];
  const rows = await tx<{ award_id: string }[]>`
    INSERT INTO game.player_awards (user_id, award_id, kind, definition_version, unlocked_at, source_event,unlock_release_id,definition_snapshot)
    SELECT ${userId}::uuid, a.id, a.kind, a.v, ${new Date(now)}::timestamptz, ${source}::text,
      CASE WHEN a.kind='ACHIEVEMENT' THEN ${rid}::text END,
      CASE WHEN a.kind='ACHIEVEMENT' THEN ${tx.json(due.map((x) => x.definition ?? null) as never)}::jsonb -> (a.ord::int-1) END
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

interface ClaimState {
  claimedAt?: Date;
  /** claiming is open: flags.achievementRewards on and migration 0060 applied */
  open: boolean;
}

function achievementDto(a: AchievementDef, value: number, unlockedAt: Date | undefined, claim: ClaimState) {
  const unlocked = !!unlockedAt;
  const secret = a.hidden && !unlocked;
  const reward = secret || isEmptyReward(a.reward) ? null : a.reward;
  return {
    id: a.id,
    category: a.category,
    rarity: a.rarity,
    hidden: a.hidden,
    title: secret ? '???' : a.title,
    description: secret ? '繼續遊玩來解鎖這個隱藏成就。' : a.description,
    iconAssetId: secret ? '' : a.iconAssetId,
    state: unlocked ? 'UNLOCKED' : value > 0 ? 'IN_PROGRESS' : 'LOCKED',
    progress: secret
      ? null
      : { value: unlocked ? a.condition.target : Math.min(value, a.condition.target), target: a.condition.target },
    unlockedAt: unlockedAt?.toISOString() ?? null,
    reward,
    claimedAt: claim.claimedAt?.toISOString() ?? null,
    claimable: unlocked && !!reward && !claim.claimedAt && claim.open,
  };
}

async function claimedAt(sql: AnySql, userId: string): Promise<Map<string, Date>> {
  const rows = await sql<{ award_id: string; claimed_at: Date }[]>`
    SELECT award_id, claimed_at FROM game.achievement_claims WHERE user_id = ${userId}`;
  return new Map(rows.map((r) => [r.award_id, r.claimed_at]));
}

/** Achievements and milestones for the profile: progress, unlock time, reward and claim state, next milestone tier. */
export async function awardsView(
  sql: AnySql,
  userId: string,
  cfg?: GameConfig,
  releaseId?: string | null,
  compact = false,
) {
  const read = await metricReader(sql, userId);
  const rows = await sql<
    {
      award_id: string;
      kind: string;
      unlocked_at: Date;
      definition_snapshot: AchievementDef | null;
      unlock_release_id: string | null;
    }[]
  >`
    SELECT award_id,kind, unlocked_at, definition_snapshot,unlock_release_id FROM game.player_awards WHERE user_id = ${userId}`;
  const at = new Map(rows.map((r) => [r.award_id, r.unlocked_at]));
  const [profile] = await sql<{ showcase: string[] }[]>`SELECT showcase FROM game.profiles WHERE user_id = ${userId}`;
  const rid = releaseId === undefined ? await activeReleaseId(sql) : releaseId;
  const catalog = new Map((await achievementCatalog(sql, rid)).map((d) => [d.id, d]));
  const releases = new Set<string>();
  if (rid) releases.add(rid);
  for (const row of rows)
    if (row.definition_snapshot) {
      catalog.set(row.award_id, row.definition_snapshot);
      if (row.unlock_release_id) releases.add(row.unlock_release_id);
    }
  const payable = new Set(
    rows
      .filter((r) => r.definition_snapshot?.id === r.award_id && r.unlock_release_id && r.kind === 'ACHIEVEMENT')
      .map((r) => r.award_id),
  );
  const defs = [...catalog.values()];
  const claims = compact ? new Map<string, Date>() : await claimedAt(sql, userId);
  const open = !!cfg?.flags.achievementRewards;
  const achievements = [...defs]
    .sort((x, y) => (x.sort ?? 0) - (y.sort ?? 0))
    .map((a) =>
      achievementDto(a, read(a.condition.metric, a.condition.scope), at.get(a.id), {
        claimedAt: claims.get(a.id),
        open: open && payable.has(a.id),
      }),
    );
  // display names for reward cosmetics, so the app can say what a reward gives without the whole catalog
  const rewardIds = compact ? [] : [...new Set(achievements.flatMap((a) => a.reward?.items ?? []))];
  const itemRows =
    rewardIds.length && releases.size
      ? await sql<{ item_id: string; name: string; item_type: string }[]>`
          SELECT DISTINCT ON (item_id) item_id, name, item_type FROM content.release_shop_items
          WHERE release_id = ANY(${[...releases]}::text[]) AND item_id = ANY(${rewardIds}::text[]) ORDER BY item_id,(release_id=${rid}) DESC,release_id`
      : [];
  const rewardItems = Object.fromEntries(itemRows.map((r) => [r.item_id, { name: r.name, type: r.item_type }]));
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
    showcase: showcaseIds(profile?.showcase ?? [], at, new Set(defs.map((d) => d.id))),
    showcaseSlots: SHOWCASE_SLOTS,
    unlockedCount: achievements.filter((a) => a.state === 'UNLOCKED').length,
    achievementRewardsEnabled: open,
    claimableCount: achievements.filter((a) => a.claimable).length,
    rewardItems,
    total: achievements.length,
    milestones,
  };
}

// Compact views never carry claim state. Match the mobile preview order and preserve
// showcase selections even when a pinned achievement falls outside the first four.
export function compactAwards(
  view: Awaited<ReturnType<typeof awardsView>>,
  kind: 'profile' | 'unlocked',
  ids?: string,
) {
  type Row = (typeof view.achievements)[number];
  const card = ({ reward: _reward, claimedAt: _at, claimable: _claim, ...rest }: Row) => rest;
  if (kind === 'unlocked') {
    const wanted = ids === undefined ? null : new Set(ids.split(','));
    return {
      achievements: view.achievements.filter((a) => a.state === 'UNLOCKED' && (!wanted || wanted.has(a.id))).map(card),
    };
  }
  const score = (a: Row) =>
    a.state === 'UNLOCKED'
      ? 2
      : a.state === 'IN_PROGRESS'
        ? 1 + (a.progress ? a.progress.value / a.progress.target : 0) / 2
        : 0;
  const top = [...view.achievements]
    .sort((a, b) => score(b) - score(a) || (b.unlockedAt ?? '').localeCompare(a.unlockedAt ?? ''))
    .slice(0, 4);
  const selected = new Set([...view.showcase, ...top.map((a) => a.id)]);
  const { showcase, unlockedCount, total, milestones } = view;
  return {
    showcase,
    unlockedCount,
    total,
    milestones,
    achievements: view.achievements.filter((a) => selected.has(a.id)).map(card),
  };
}

/** Stored ids the player can still show: defined achievements they have unlocked, in their order, no repeats. */
function showcaseIds(stored: string[], unlocked: Map<string, Date>, defined: Set<string>): string[] {
  return [...new Set(stored)].filter((id) => defined.has(id) && unlocked.has(id)).slice(0, SHOWCASE_SLOTS);
}

export interface AchievementClaim extends RewardPaid {
  awardId: string;
  alreadyClaimed: boolean;
}

/**
 * Claim the reward of one unlocked achievement (operations-ready §1). Once per player and achievement: the claim row
 * is written first (primary key), and every ledger dedupes on (ACHIEVEMENT, award id:player id). The reward is the one
 * frozen with its release when unlocked. A reward with 汪鑽 waits until a guest links an account (guests never
 * receive 汪鑽, and an achievement does not expire, so nothing is lost by waiting).
 */
export async function claimAchievement(
  tx: TxSql,
  cfg: GameConfig,
  p: Pick<ProfileRow, 'user_id' | 'is_guest'>,
  awardId: string,
  now: number,
): Promise<AchievementClaim> {
  if (!cfg.flags.achievementRewards) throw new ApiError('FEATURE_UNAVAILABLE', 'achievement rewards are off');

  const [award] = await tx<
    { definition_snapshot: AchievementDef | null; unlock_release_id: string | null; prior: RewardSpec | null }[]
  >`
    SELECT a.definition_snapshot,a.unlock_release_id,c.reward AS prior
    FROM game.player_awards a LEFT JOIN game.achievement_claims c
      ON c.user_id = a.user_id AND c.award_id = a.award_id
    WHERE a.user_id = ${p.user_id} AND a.award_id = ${awardId} AND a.kind = 'ACHIEVEMENT' FOR UPDATE OF a`;
  if (award?.definition_snapshot?.id !== awardId || !award.unlock_release_id)
    throw new ApiError('INVALID_STATE', 'this achievement is not unlocked in a release');
  const { definition_snapshot: def, unlock_release_id: releaseId } = award;
  if (award.prior) return { awardId, alreadyClaimed: true, ...paidOf(award.prior) };
  const reward = def.reward;
  if (!reward || isEmptyReward(reward)) throw new ApiError('INVALID_STATE', 'this achievement has no reward');
  if (p.is_guest && (reward.gems ?? 0) > 0)
    throw new ApiError('GUEST_NOT_ALLOWED', 'link your account to claim a reward with gems');
  const inserted = await tx`
    INSERT INTO game.achievement_claims (user_id, award_id, release_id, reward, claimed_at)
    VALUES (${p.user_id}, ${awardId}, ${releaseId}, ${tx.json(reward as never)}, ${new Date(now)})
    ON CONFLICT DO NOTHING RETURNING award_id`;
  if (!inserted.length) return { awardId, alreadyClaimed: true, ...paidOf(reward) };
  const paid = await payReward(
    tx,
    cfg,
    p,
    reward,
    { sourceType: ACHIEVEMENT_SOURCE, sourceId: `${awardId}:${p.user_id}` },
    now,
    releaseId,
  );
  if (paid.items.skipped.length)
    throw new ApiError('INVALID_STATE', 'achievement item unavailable', { reason: 'ITEM_UNAVAILABLE' });
  if (paid.items.granted.length) await evaluateAwards(tx, p.user_id, now, 'achievement:' + awardId);
  return { awardId, alreadyClaimed: false, ...paid };
}

/** Claim every claimable achievement reward; a reward a guest cannot take yet is left for later. */
export async function claimAllAchievements(
  tx: TxSql,
  cfg: GameConfig,
  p: Pick<ProfileRow, 'user_id' | 'is_guest'>,
  now: number,
): Promise<{ claimed: AchievementClaim[]; waiting: string[]; unavailable?: string[] }> {
  if (!cfg.flags.achievementRewards) throw new ApiError('FEATURE_UNAVAILABLE', 'achievement rewards are off');
  // Listing the full profile DTO here fetched progress counters, showcase, milestones and item display names
  // even when nothing was claimable. Find the unpaid, earned snapshots directly and keep payout validation
  // in the same path as a single claim.
  const eligible = await tx<{ award_id: string; definition_snapshot: AchievementDef }[]>`
    SELECT a.award_id, a.definition_snapshot
    FROM game.player_awards a
    WHERE a.user_id = ${p.user_id} AND a.kind = 'ACHIEVEMENT' AND a.unlock_release_id IS NOT NULL
      AND a.definition_snapshot->>'id' = a.award_id
      AND NOT EXISTS (
        SELECT 1 FROM game.achievement_claims c
        WHERE c.user_id = a.user_id AND c.award_id = a.award_id
      )
    ORDER BY a.award_id`;
  const claimed: AchievementClaim[] = [];
  const unavailable: string[] = [];
  const waiting: string[] = [];
  for (const {
    award_id,
    definition_snapshot: { reward },
  } of eligible) {
    if (isEmptyReward(reward)) continue;
    if (p.is_guest && (reward?.gems ?? 0) > 0) {
      waiting.push(award_id);
      continue;
    }
    // A missing cosmetic must roll back the entire individual grant, but not unrelated claims.
    try {
      const pay = (sql: TxSql) => claimAchievement(sql, cfg, p, award_id, now);
      claimed.push(reward?.items?.length ? await tx.savepoint((sp) => pay(sp as unknown as TxSql)) : await pay(tx));
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'INVALID_STATE' || e.details?.reason !== 'ITEM_UNAVAILABLE') throw e;
      unavailable.push(award_id);
    }
  }
  return { claimed, waiting, ...(unavailable.length ? { unavailable } : {}) };
}

const paidOf = (r: RewardSpec): RewardPaid => ({
  coins: r.coins ?? 0,
  credits: r.credits ?? 0,
  gems: r.gems ?? 0,
  items: { granted: r.items ?? [], duplicates: [], skipped: [] },
});

/**
 * NEW-PROF-06: replace the profile showcase. Only the player's own unlocked achievements can be picked; milestone
 * awards, locked or unknown ids are refused with the offending ids in details.invalid.
 */
export async function setShowcase(tx: TxSql, userId: string, awardIds: string[]): Promise<string[]> {
  if (new Set(awardIds).size !== awardIds.length)
    throw new ApiError('VALIDATION_FAILED', 'each achievement can be shown once');
  if (awardIds.length > SHOWCASE_SLOTS)
    throw new ApiError('VALIDATION_FAILED', `at most ${SHOWCASE_SLOTS} achievements`, { max: SHOWCASE_SLOTS });
  const owned = await tx<{ award_id: string; frozen: boolean }[]>`
    SELECT award_id,definition_snapshot IS NOT NULL AS frozen FROM game.player_awards
    WHERE user_id = ${userId} AND kind = 'ACHIEVEMENT' AND award_id = ANY(${awardIds})`;
  const have = new Set(owned.map((r) => r.award_id));
  const defined = new Set((await achievementCatalog(tx, await activeReleaseId(tx))).map((a) => a.id));
  for (const row of owned) if (row.frozen) defined.add(row.award_id);
  const invalid = awardIds.filter((id) => !defined.has(id) || !have.has(id));
  if (invalid.length) throw new ApiError('VALIDATION_FAILED', 'only unlocked achievements can be shown', { invalid });
  const [profile] = await tx`
    UPDATE game.profiles SET showcase = ${awardIds} WHERE user_id = ${userId} AND deleted_at IS NULL
    RETURNING user_id`;
  if (!profile) throw new ApiError('UNAUTHORIZED', 'account unavailable');
  return awardIds;
}
