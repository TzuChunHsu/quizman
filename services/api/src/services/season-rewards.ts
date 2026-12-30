/**
 * Ranked season rewards. At the rollover every player who played enough gets one reward for the highest tier they
 * reached, in the better of the two modes; the top of GRANDMASTER at the end of the season is LEGEND. Consumer of
 * config.rewards.season. Rows are written in the rollover transaction and opened by the player once.
 */
import { legendModes } from './leaderboards';
import type { AnySql, TxSql } from '@ka/db';
import { SEASON_START_CAP, tierFor, tierIndex, TIERS, type Tier } from '@ka/game-engine';
import { ApiError, dayKey, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { seasonRewardsPresent } from './schema-caps';
import { describeItems, grantItems } from './reward-grant';
import { credit, ensureWallets } from './wallet';

export function seasonPrize(cfg: GameConfig, tier: Tier) {
  const s = cfg.rewards.season;
  return {
    BRONZE: s.BRONZE,
    SILVER: s.SILVER,
    GOLD: s.GOLD,
    PLATINUM: s.PLATINUM,
    DIAMOND: s.DIAMOND,
    MASTER: s.MASTER,
    GRANDMASTER: s.GRANDMASTER,
    LEGEND: s.LEGEND,
  }[tier];
}

interface RatingRow {
  user_id: string;
  answer_mode: string;
  rating: number;
  peak_rating: number | null;
  games: number;
  wins: number;
}

/** One reward per player: their best mode by tier, then by peak rating. */
export function seasonResults(cfg: GameConfig, rows: readonly RatingRow[]) {
  const legends = new Set<string>();
  for (const mode of new Set(rows.map((r) => r.answer_mode))) {
    rows
      .filter(
        (r) =>
          r.answer_mode === mode &&
          r.games >= cfg.tiers.legendMinGames &&
          tierFor(cfg.tiers, r.rating) === 'GRANDMASTER',
      )
      .sort((a, b) => b.rating - a.rating || (a.user_id < b.user_id ? -1 : 1))
      .forEach((r, i) => {
        const place = { rankAmongGrandmasters: i + 1, validGames: r.games };
        if (tierFor(cfg.tiers, r.rating, place) === 'LEGEND') legends.add(`${mode}:${r.user_id}`);
      });
  }
  const best = new Map<string, { row: RatingRow; tier: Tier; peak: number }>();
  for (const row of rows) {
    if (row.games < cfg.rewards.season.minGames) continue;
    const peak = Math.max(row.rating, row.peak_rating ?? row.rating);
    const tier: Tier = legends.has(`${row.answer_mode}:${row.user_id}`) ? 'LEGEND' : tierFor(cfg.tiers, peak);
    const prior = best.get(row.user_id);
    if (!prior || tierIndex(tier) > tierIndex(prior.tier) || (tier === prior.tier && peak > prior.peak))
      best.set(row.user_id, { row, tier, peak });
  }
  return [...best.values()];
}

const CHUNK = 2000;

/** Called by the rollover, inside its transaction, for the season that just ended. */
export async function writeSeasonRewards(tx: TxSql, cfg: GameConfig, seasonId: string): Promise<number> {
  if (!(await seasonRewardsPresent(tx))) return 0;
  // Drive the scan from this season. The scalar lookup uses profiles' unique
  // user_id even when fresh bulk loads leave the planner with stale estimates.
  // A join could scan ratings_board once per profile (user_id is its last key).
  const rows = await tx<RatingRow[]>`
    SELECT r.user_id, r.answer_mode, r.rating, r.peak_rating, r.games, r.wins
    FROM game.ratings r
    WHERE r.season_id = ${seasonId} AND r.games > 0
      AND (SELECT p.deleted_at IS NULL AND NOT p.is_guest AND (p.banned_until IS NULL OR p.banned_until < now()) FROM game.profiles p WHERE p.user_id = r.user_id)`;
  const results = seasonResults(cfg, rows);
  let written = 0;
  for (let i = 0; i < results.length; i += CHUNK) {
    const part = results.slice(i, i + CHUNK).map(({ row, tier, peak }) => {
      const prize = seasonPrize(cfg, tier);
      return {
        season_id: seasonId,
        user_id: row.user_id,
        answer_mode: row.answer_mode,
        tier,
        peak_rating: peak,
        final_rating: row.rating,
        games: row.games,
        wins: row.wins,
        coins: prize.coins,
        gems: prize.gems,
        items: prize.items,
      };
    });
    written += (await tx`INSERT INTO game.season_rewards ${tx(part)} ON CONFLICT DO NOTHING`).count;
  }
  return written;
}

/** What waits to be opened, where the player stands now, and what every tier pays. */
export async function seasonRewardView(sql: AnySql, cfg: GameConfig, releaseId: string, userId: string) {
  const live = await seasonRewardsPresent(sql);
  const open = !live
    ? []
    : await sql<
        {
          season_id: string;
          name: string;
          answer_mode: string;
          tier: Tier;
          peak_rating: number;
          games: number;
          wins: number;
          coins: number;
          gems: number;
          items: string[];
        }[]
      >`
    SELECT r.season_id, s.name, r.answer_mode, r.tier, r.peak_rating, r.games, r.wins, r.coins, r.gems, r.items
    FROM game.season_rewards r JOIN game.seasons s ON s.season_id = r.season_id
    WHERE r.user_id = ${userId} AND r.claimed_at IS NULL ORDER BY s.starts_at`;
  const [season] = await sql<{ season_id: string; name: string; ends_at: Date }[]>`
    SELECT season_id, name, ends_at FROM game.seasons WHERE status = 'ACTIVE'`;
  const mine = season
    ? await sql<RatingRow[]>`
        SELECT user_id, answer_mode, rating, peak_rating, games, wins FROM game.ratings
        WHERE season_id = ${season.season_id} AND user_id = ${userId} AND games > 0`
    : [];
  const legends = await legendModes(sql, cfg.tiers, season?.season_id, userId, mine);
  const minGames = cfg.rewards.season.minGames;
  const peaks = mine.map((r) => {
    const peak = Math.max(r.rating, r.peak_rating ?? r.rating);
    return {
      tier: legends.has(r.answer_mode) ? ('LEGEND' as const) : tierFor(cfg.tiers, peak),
      games: r.games,
      qualified: r.games >= minGames,
    };
  });
  const best = [...peaks].sort(
    (a, b) => Number(b.qualified) - Number(a.qualified) || tierIndex(b.tier) - tierIndex(a.tier) || b.games - a.games,
  )[0];
  const ids = [...new Set(TIERS.flatMap((t) => seasonPrize(cfg, t).items))];
  const names = new Map(
    (await describeItems(sql, releaseId, ids)).filter((i) => i.type !== 'unknown').map((i) => [i.itemId, i.name]),
  );
  const prize = (p: { coins: number; gems: number; items: readonly string[] }) => ({
    coins: p.coins,
    gems: p.gems,
    items: p.items.flatMap((id) => (names.has(id) ? [names.get(id)!] : [])),
  });
  return {
    ready: open.map((r) => ({
      seasonId: r.season_id,
      seasonName: r.name,
      answerMode: r.answer_mode,
      tier: r.tier,
      peakRating: r.peak_rating,
      games: r.games,
      wins: r.wins,
      ...prize(r),
    })),
    season: live && season ? { name: season.name, endsAt: season.ends_at.toISOString() } : null,
    minGames,
    /** the highest tier so far; `qualified` once enough games are played */
    current: best ?? null,
    legendTopN: cfg.tiers.legendTopN,
    legendMinGames: cfg.tiers.legendMinGames,
    legendFloor: cfg.tiers.thresholds[5],
    resetPct: Math.round(cfg.rating.softResetFactor * 100),
    initial: cfg.rating.initial,
    resetCap: SEASON_START_CAP,
    tiers: TIERS.map((tier, i) => ({
      tier,
      from: i === 0 ? cfg.rating.floor : (cfg.tiers.thresholds[i - 1] ?? null),
      ...prize(seasonPrize(cfg, tier)),
    })),
  };
}

export async function claimSeasonReward(
  tx: TxSql,
  cfg: GameConfig,
  releaseId: string,
  userId: string,
  seasonId: string,
  now: number,
) {
  if (!(await seasonRewardsPresent(tx))) throw new ApiError('NOT_FOUND', 'no season reward');
  const [row] = await tx<{ tier: Tier; coins: number; gems: number; items: string[] }[]>`
    UPDATE game.season_rewards SET claimed_at = ${new Date(now)}
    WHERE season_id = ${seasonId} AND user_id = ${userId} AND claimed_at IS NULL
    RETURNING tier, coins, gems, items`;
  if (!row) {
    const [seen] = await tx`SELECT 1 FROM game.season_rewards WHERE season_id = ${seasonId} AND user_id = ${userId}`;
    if (!seen) throw new ApiError('NOT_FOUND', 'no season reward');
    return { alreadyClaimed: true, coins: 0, gems: 0, items: [] as string[] };
  }
  await ensureWallets(tx, userId);
  const source = {
    sourceType: 'SEASON_REWARD',
    sourceId: seasonId,
    transactionGroup: newId(),
    dayKey: dayKey(now, cfg.global.rewardTimezone),
  };
  if (row.coins) await credit(tx, userId, 'coins', row.coins, source);
  if (row.gems) await credit(tx, userId, 'gems', row.gems, source);
  const given = await grantItems(tx, releaseId, userId, row.items, 'REWARD');
  const names = new Map((await describeItems(tx, releaseId, given.granted)).map((i) => [i.itemId, i.name]));
  return {
    alreadyClaimed: false,
    tier: row.tier,
    coins: row.coins,
    gems: row.gems,
    items: given.granted.map((id) => names.get(id) ?? id),
  };
}
