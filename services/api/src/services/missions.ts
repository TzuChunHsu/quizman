/**
 * Daily and weekly missions (operations-ready §3, docs/MISSIONS.md, migration 0060).
 *
 * - Boards: each player is dealt missions.dailyCount missions per Taipei day and missions.weeklyCount per ISO week from
 *   the active release's pool (CMS ka_missions), by weight, from a hash of (player, period, seed). The board stores the
 *   dealt definitions, so a later release never changes a board in progress.
 * - Progress comes only from server events: a settled game (stats.recordStats, inside the settlement transaction), a
 *   finished 逛三園 game, a verified rewarded ad. game.mission_events makes each event count once, so a retried
 *   settlement adds nothing.
 * - Rewards are claimed: each mission once, then the period's chest once missions.chestNeeds of them are done. Every
 *   ledger dedupes on a per-player source id (MISSION / MISSION_CHEST), so a retry or a second device pays nothing
 *   twice. A completed mission or chest can still be claimed during the next period, then it lapses.
 * - Guests play missions (guest policy C) and receive 柯基幣, 靈感 and cosmetics; 汪鑽 are paid to linked accounts only.
 * - The weekly chest adds a designated cosmetic from a fixed rotation (missions.weeklyDesignatedItems, week number
 *   modulo the list), never a lottery; a player who owns that week's item gets missions.weeklyDuplicateCoins.
 * - The daily chest has luck (missions.dailyChestLuck): its 柯基幣 may be paid twice or five times over. It is free, cannot
 *   be bought or repeated, and the page shows the chances. The draw is a hash of the player and the day, so a retry
 *   pays the same.
 */
import type { AnySql, TxSql } from '@ka/db';
import {
  ApiError,
  dailyPeriodKey,
  dayKey,
  dealMissions,
  isoWeekKey,
  missionCounts,
  luckyTimes,
  missionDoable,
  missionNeedsFriend,
  nextLocalMidnight,
  nextLocalMonday,
  previousDayKey,
  seededRandom,
  sha256,
  weeklyPeriodKey,
  type BoardMission,
  type ChestLuck,
  type GameConfig,
  type MissionDef,
  type MissionEvent,
  type MissionPeriod,
  type RewardPaid,
  type RewardSpec,
} from '@ka/shared';
import { missionPool } from './catalogs';
import { bumpCounter, touchActiveDay } from './player-counters';
import type { ProfileRow } from './profiles';
import { payReward } from './reward-payout';
import { activeReleaseId } from './reward-grant';

export const MISSION_SOURCE = 'MISSION';
export const MISSION_CHEST_SOURCE = 'MISSION_CHEST';

interface Chest {
  reward: RewardSpec;
  /** finished missions that open it; a board dealt before this was stored needs all of them */
  needs?: number;
  /** daily only: the chances of a multiple, as they were when the board was dealt */
  luck?: ChestLuck[];
  /** weekly only: the designated cosmetic of the week */
  designatedItem?: string;
}

interface BoardRow {
  period_key: string;
  release_id: string;
  missions: BoardMission[];
  chest: Chest;
  chest_claimed_at: Date | null;
}

interface ProgressRow {
  period_key: string;
  mission_id: string;
  progress: number;
  completed_at: Date | null;
  claimed_at: Date | null;
}

function periods(cfg: GameConfig, now: number) {
  const day = dayKey(now, cfg.global.rewardTimezone);
  const week = isoWeekKey(day);
  return {
    daily: dailyPeriodKey(day),
    weekly: weeklyPeriodKey(week),
    previousDaily: dailyPeriodKey(previousDayKey(day)),
    previousWeekly: weeklyPeriodKey(isoWeekKey(previousDayKey(`${weekStart(day)}`))),
    week,
  };
}

/** The Monday (YYYY-MM-DD) of the ISO week of `day`. */
function weekStart(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Missions are open: the flag, migration 0060 and a release with a pool. */
export async function missionsOpen(sql: AnySql, cfg: GameConfig, release?: string): Promise<string | null> {
  if (!cfg.flags.missions) return null;
  const releaseId = release ?? (await activeReleaseId(sql));
  if (!releaseId || !(await missionPool(sql, releaseId)).length) return null;
  return releaseId;
}

async function seedOf(userId: string, periodKey: string, seed: number): Promise<number> {
  return parseInt((await sha256(`missions:${seed}:${userId}:${periodKey}`)).slice(0, 8), 16);
}

function designatedItem(cfg: GameConfig, isoWeek: string): string | undefined {
  const list = cfg.missions.weeklyDesignatedItems;
  if (!list.length) return undefined;
  const n = Number(isoWeek.slice(-2));
  return list[n % list.length];
}

/** Deal the boards of the current day and week when missing; returns all of the player's boards of both periods. */
async function ensureBoards(
  tx: TxSql,
  cfg: GameConfig,
  releaseId: string,
  user: { userId: string; isGuest: boolean },
  now: number,
) {
  const p = periods(cfg, now);
  const pool = await missionPool(tx, releaseId);
  // the boards are dealt once a day and once a week; every other look finds both and writes nothing
  const have = await tx<{ period_key: string; missions: BoardMission[]; done: string[] }[]>`
    SELECT b.period_key, b.missions, coalesce((SELECT array_agg(g.mission_id) FROM game.mission_progress g
        WHERE g.user_id = b.user_id AND g.period_key = b.period_key AND g.completed_at IS NOT NULL), '{}') AS done
    FROM game.mission_boards b WHERE b.user_id = ${user.userId} AND b.period_key IN (${p.daily}, ${p.weekly})`;
  let friends: boolean | undefined;
  for (const [period, key, count] of [
    ['DAILY', p.daily, cfg.missions.dailyCount],
    ['WEEKLY', p.weekly, cfg.missions.weeklyCount],
  ] as const) {
    const board = have.find((b) => b.period_key === key);
    if (board && !stuck(board, cfg).length) continue;
    // somebody without friends in the game could never finish a mission that needs one
    friends ??= await hasFriend(tx, user.userId);
    const candidates = pool.filter(
      (m) =>
        m.period === period &&
        (m.guests || !user.isGuest) &&
        missionDoable(m, cfg) &&
        (friends || !missionNeedsFriend(m)),
    );
    if (!candidates.length) continue;
    if (board) {
      await replaceImpossible(tx, cfg, user.userId, key, candidates);
      continue;
    }
    const dealt = dealMissions(candidates, count, seededRandom(await seedOf(user.userId, key, cfg.missions.seed)));
    const missions = dealt.map(onBoard);
    const chest: Chest =
      period === 'DAILY'
        ? { reward: cfg.missions.dailyChest, luck: cfg.missions.dailyChestLuck, needs: cfg.missions.chestNeeds }
        : {
            reward: cfg.missions.weeklyChest,
            designatedItem: designatedItem(cfg, p.week),
            needs: cfg.missions.chestNeeds,
          };
    const made = await tx`
      INSERT INTO game.mission_boards (user_id, period_key, release_id, missions, chest)
      VALUES (${user.userId}, ${key}, ${releaseId}, ${tx.json(missions as never)}, ${tx.json(chest as never)})
      ON CONFLICT DO NOTHING RETURNING period_key`;
    if (made.length)
      await tx`
        INSERT INTO game.mission_progress (user_id, period_key, mission_id)
        SELECT ${user.userId}::uuid, ${key}, unnest(${missions.map((m) => m.missionId)}::text[])
        ON CONFLICT DO NOTHING`;
  }
  return p;
}

async function hasFriend(tx: AnySql, userId: string): Promise<boolean> {
  const [row] = await tx<{ yes: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM game.friendships WHERE user_lo = ${userId} OR user_hi = ${userId}) AS yes`;
  return !!row?.yes;
}

const onBoard = (m: MissionDef): BoardMission => ({
  missionId: m.missionId,
  title: m.title,
  description: m.description,
  metric: m.metric,
  scope: m.scope,
  target: m.target,
  reward: m.reward,
});

/** Missions of a board nobody can finish any more, and that were not finished before. */
const stuck = (b: { missions: BoardMission[]; done: string[] }, cfg: GameConfig) =>
  b.missions.filter((m) => !missionDoable(m, cfg) && !b.done.includes(m.missionId));

/**
 * A board dealt before something was switched off (ads, 逛三園, ranked) can hold a mission nobody can finish, and its
 * chest would never open. Such a mission, if it was not completed, gives way to one that can be played.
 */
async function replaceImpossible(
  tx: TxSql,
  cfg: GameConfig,
  userId: string,
  periodKey: string,
  candidates: readonly MissionDef[],
) {
  const [board] = await tx<{ missions: BoardMission[]; done: string[] }[]>`
    SELECT b.missions, coalesce((SELECT array_agg(p.mission_id) FROM game.mission_progress p
        WHERE p.user_id = b.user_id AND p.period_key = b.period_key AND p.completed_at IS NOT NULL), '{}') AS done
    FROM game.mission_boards b WHERE b.user_id = ${userId} AND b.period_key = ${periodKey}
    FOR UPDATE OF b`;
  const gone = board ? stuck(board, cfg) : [];
  if (!board || !gone.length) return;
  const kept = board.missions.filter((m) => !gone.includes(m));
  const free = candidates.filter((c) => !kept.some((m) => m.metric === c.metric && m.scope === c.scope));
  const extra = dealMissions(free, gone.length, seededRandom(await seedOf(userId, periodKey, cfg.missions.seed + 1)));
  const missions = [...kept, ...extra.map(onBoard)];
  await tx`UPDATE game.mission_boards SET missions = ${tx.json(missions as never)}
           WHERE user_id = ${userId} AND period_key = ${periodKey}`;
  if (extra.length)
    await tx`
      INSERT INTO game.mission_progress (user_id, period_key, mission_id)
      SELECT ${userId}::uuid, ${periodKey}, unnest(${extra.map((m) => m.missionId)}::text[])
      ON CONFLICT DO NOTHING`;
}

async function isGuest(tx: AnySql, userId: string): Promise<boolean> {
  const [row] = await tx<{ is_guest: boolean }[]>`SELECT is_guest FROM game.profiles WHERE user_id = ${userId}`;
  return row?.is_guest ?? true;
}

/**
 * Count one server event toward the player's current boards (inside the caller's transaction). The event key makes
 * it count once. Returns the missions it completed.
 */
export async function progressMissions(
  tx: TxSql,
  cfg: GameConfig,
  userId: string,
  eventKey: string,
  event: MissionEvent,
  now: number,
): Promise<string[]> {
  const releaseId = await missionsOpen(tx, cfg);
  if (!releaseId) return [];
  const fresh = await tx`
    INSERT INTO game.mission_events (user_id, event_key, applied_at) VALUES (${userId}, ${eventKey}, ${new Date(now)})
    ON CONFLICT DO NOTHING RETURNING event_key`;
  if (!fresh.length) return [];
  const p = await ensureBoards(tx, cfg, releaseId, { userId, isGuest: await isGuest(tx, userId) }, now);
  const boards = await tx<BoardRow[]>`
    SELECT period_key, release_id, missions, chest, chest_claimed_at FROM game.mission_boards
    WHERE user_id = ${userId} AND period_key IN (${p.daily}, ${p.weekly})
    ORDER BY period_key FOR UPDATE`;
  const completed: string[] = [];
  for (const b of boards) {
    for (const m of b.missions) {
      const inc = missionCounts(m, event);
      if (!inc) continue;
      const [row] = await tx<{ done: boolean }[]>`
        UPDATE game.mission_progress
        SET progress = least(${m.target}, progress + ${inc}),
            completed_at = CASE WHEN progress + ${inc} >= ${m.target} THEN ${new Date(now)}::timestamptz END
        WHERE user_id = ${userId} AND period_key = ${b.period_key} AND mission_id = ${m.missionId}
          AND completed_at IS NULL
        RETURNING completed_at IS NOT NULL AS done`;
      if (row?.done) {
        completed.push(`${b.period_key}:${m.missionId}`);
        await bumpCounter(tx, userId, 'missionsCompleted');
        if (b.period_key.startsWith('W:')) await bumpCounter(tx, userId, 'weeklyMissionsCompleted');
      }
    }
  }
  return completed;
}

/** A server event that is not a settled game (逛三園, a verified rewarded ad): progress plus the active day. */
export async function recordMissionEvent(
  tx: TxSql,
  cfg: GameConfig,
  userId: string,
  eventKey: string,
  event: MissionEvent,
  now: number,
): Promise<string[]> {
  return progressMissions(tx, cfg, userId, eventKey, event, now);
}

const needsOf = (b: Pick<BoardRow, 'chest' | 'missions'>) =>
  Math.min(b.chest.needs ?? b.missions.length, b.missions.length);

function boardDto(b: BoardRow | undefined, rows: ProgressRow[], endsAt: string, guest: boolean) {
  if (!b) return null;
  const missions = b.missions.map((m) => {
    const r = rows.find((x) => x.period_key === b.period_key && x.mission_id === m.missionId);
    const completed = !!r?.completed_at;
    return {
      missionId: m.missionId,
      title: m.title,
      description: m.description,
      metric: m.metric,
      scope: m.scope,
      target: m.target,
      progress: Math.min(m.target, r?.progress ?? 0),
      completed,
      claimed: !!r?.claimed_at,
      claimable: completed && !r?.claimed_at,
      reward: m.reward,
    };
  });
  const needs = needsOf(b);
  const open = missions.length > 0 && missions.filter((m) => m.completed).length >= needs;
  return {
    periodKey: b.period_key,
    endsAt,
    missions,
    chest: {
      reward: b.chest.reward,
      designatedItem: b.chest.designatedItem ?? null,
      luck: b.chest.luck ?? [],
      needs,
      unlocked: open,
      claimed: !!b.chest_claimed_at,
      claimable: open && !b.chest_claimed_at,
    },
    /** 汪鑽 on this board are paid to linked accounts only */
    gemsLinkedOnly: guest,
  };
}

/**
 * The player's boards (dealt on first look) and claim state. Opening the board counts the day as active (the
 * play-streak achievements), once per Taipei day.
 */
export async function missionsView(
  tx: TxSql,
  cfg: GameConfig,
  p: Pick<ProfileRow, 'user_id' | 'is_guest'>,
  now: number,
  /** the active release, when the caller has just read it */
  release?: string,
) {
  const releaseId = await missionsOpen(tx, cfg, release);
  if (!releaseId) return { enabled: false as const };
  const per = await ensureBoards(tx, cfg, releaseId, { userId: p.user_id, isGuest: p.is_guest }, now);
  await touchActiveDay(tx, p.user_id, dayKey(now, cfg.global.rewardTimezone));
  const keys = [per.daily, per.weekly, per.previousDaily, per.previousWeekly];
  const boards = await tx<BoardRow[]>`
    SELECT period_key, release_id, missions, chest, chest_claimed_at FROM game.mission_boards
    WHERE user_id = ${p.user_id} AND period_key = ANY(${keys}::text[])`;
  const rows = await tx<ProgressRow[]>`
    SELECT period_key, mission_id, progress, completed_at, claimed_at FROM game.mission_progress
    WHERE user_id = ${p.user_id} AND period_key = ANY(${keys}::text[])`;
  const tz = cfg.global.rewardTimezone;
  const dailyEnds = new Date(nextLocalMidnight(now, tz)).toISOString();
  const weeklyEnds = new Date(nextLocalMonday(now, tz)).toISOString();
  const by = (k: string) => boards.find((b) => b.period_key === k);
  const daily = boardDto(by(per.daily), rows, dailyEnds, p.is_guest);
  const weekly = boardDto(by(per.weekly), rows, weeklyEnds, p.is_guest);
  // last period's completed but unclaimed rewards stay claimable until this period ends
  const previous = [
    boardDto(by(per.previousDaily), rows, dailyEnds, p.is_guest),
    boardDto(by(per.previousWeekly), rows, weeklyEnds, p.is_guest),
  ].filter((b) => b && (b.missions.some((m) => m.claimable) || b.chest.claimable));
  const claimable = [daily, weekly, ...previous].reduce(
    (n, b) => n + (b ? b.missions.filter((m) => m.claimable).length + (b.chest.claimable ? 1 : 0) : 0),
    0,
  );
  return { enabled: true as const, daily, weekly, previous, claimable };
}

/** Light count for the home red dot. */
export async function missionsBadge(
  tx: TxSql,
  cfg: GameConfig,
  p: Pick<ProfileRow, 'user_id' | 'is_guest'>,
  now: number,
) {
  const v = await missionsView(tx, cfg, p, now);
  return v.enabled ? { enabled: true, claimable: v.claimable } : { enabled: false, claimable: 0 };
}

function assertClaimablePeriod(cfg: GameConfig, periodKey: string, now: number) {
  const p = periods(cfg, now);
  if (![p.daily, p.weekly, p.previousDaily, p.previousWeekly].includes(periodKey))
    throw new ApiError('EXPIRED', 'this mission period has ended');
}

export interface MissionClaim extends RewardPaid {
  periodKey: string;
  missionId: string;
  alreadyClaimed: boolean;
}

export async function claimMission(
  tx: TxSql,
  cfg: GameConfig,
  p: Pick<ProfileRow, 'user_id' | 'is_guest'>,
  periodKey: string,
  missionId: string,
  now: number,
): Promise<MissionClaim> {
  if (!(await missionsOpen(tx, cfg))) throw new ApiError('FEATURE_UNAVAILABLE', 'missions are off');
  assertClaimablePeriod(cfg, periodKey, now);
  const [board] = await tx<BoardRow[]>`
    SELECT period_key, release_id, missions, chest, chest_claimed_at FROM game.mission_boards
    WHERE user_id = ${p.user_id} AND period_key = ${periodKey} FOR UPDATE`;
  const m = board?.missions.find((x) => x.missionId === missionId);
  if (!board || !m) throw new ApiError('NOT_FOUND', 'no such mission on your board');
  const [row] = await tx<ProgressRow[]>`
    SELECT period_key, mission_id, progress, completed_at, claimed_at FROM game.mission_progress
    WHERE user_id = ${p.user_id} AND period_key = ${periodKey} AND mission_id = ${missionId} FOR UPDATE`;
  if (!row?.completed_at) throw new ApiError('INVALID_STATE', 'this mission is not complete yet');
  if (row.claimed_at) return { periodKey, missionId, alreadyClaimed: true, ...echo(m.reward, p.is_guest) };
  await tx`UPDATE game.mission_progress SET claimed_at = ${new Date(now)}
           WHERE user_id = ${p.user_id} AND period_key = ${periodKey} AND mission_id = ${missionId}`;
  const paid = await payReward(
    tx,
    cfg,
    p,
    m.reward,
    { sourceType: MISSION_SOURCE, sourceId: `${periodKey}:${missionId}:${p.user_id}` },
    now,
  );
  return { periodKey, missionId, alreadyClaimed: false, ...paid };
}

export interface ChestClaim extends RewardPaid {
  periodKey: string;
  alreadyClaimed: boolean;
  designatedItem: string | null;
  duplicateCoins: number;
  /** how many times over the 柯基幣 were paid (1 = as shown) */
  times: number;
}

export async function claimChest(
  tx: TxSql,
  cfg: GameConfig,
  p: Pick<ProfileRow, 'user_id' | 'is_guest'>,
  periodKey: string,
  now: number,
): Promise<ChestClaim> {
  if (!(await missionsOpen(tx, cfg))) throw new ApiError('FEATURE_UNAVAILABLE', 'missions are off');
  assertClaimablePeriod(cfg, periodKey, now);
  const [board] = await tx<BoardRow[]>`
    SELECT period_key, release_id, missions, chest, chest_claimed_at FROM game.mission_boards
    WHERE user_id = ${p.user_id} AND period_key = ${periodKey} FOR UPDATE`;
  if (!board) throw new ApiError('NOT_FOUND', 'no board for this period');
  const designated = board.chest.designatedItem ?? null;
  const times = luckyTimes(board.chest.luck, await seedOf(p.user_id, `${periodKey}:luck`, cfg.missions.seed));
  const won: RewardSpec = { ...board.chest.reward };
  if (won.coins) won.coins *= times;
  if (board.chest_claimed_at)
    return {
      periodKey,
      alreadyClaimed: true,
      designatedItem: designated,
      duplicateCoins: 0,
      times,
      ...echo(won, p.is_guest),
    };
  const [done] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.mission_progress
    WHERE user_id = ${p.user_id} AND period_key = ${periodKey} AND completed_at IS NOT NULL
      AND mission_id = ANY(${board.missions.map((m) => m.missionId)}::text[])`;
  if (!done || done.n < needsOf(board))
    throw new ApiError('INVALID_STATE', 'finish more missions of this period first');
  await tx`UPDATE game.mission_boards SET chest_claimed_at = ${new Date(now)}
           WHERE user_id = ${p.user_id} AND period_key = ${periodKey}`;
  let reward = won;
  let duplicateCoins = 0;
  if (designated) {
    const [owned] = await tx`SELECT 1 FROM economy.inventory WHERE user_id = ${p.user_id} AND item_id = ${designated}`;
    if (owned) {
      duplicateCoins = cfg.missions.weeklyDuplicateCoins;
      reward = { ...reward, coins: (reward.coins ?? 0) + duplicateCoins };
    } else reward = { ...reward, items: [...(reward.items ?? []), designated] };
  }
  const paid = await payReward(
    tx,
    cfg,
    p,
    reward,
    { sourceType: MISSION_CHEST_SOURCE, sourceId: `${periodKey}:${p.user_id}` },
    now,
  );
  if (periodKey.startsWith('D:')) await bumpCounter(tx, p.user_id, 'dailyChests');
  return { periodKey, alreadyClaimed: false, designatedItem: designated, duplicateCoins, times, ...paid };
}

/** The reward as defined, for a replayed claim (the ledgers already hold what was paid). */
const echo = (r: RewardSpec, guest: boolean): RewardPaid => ({
  coins: r.coins ?? 0,
  credits: r.credits ?? 0,
  gems: guest ? 0 : (r.gems ?? 0),
  items: { granted: [], duplicates: r.items ?? [], skipped: [] },
});

export type { MissionPeriod };
