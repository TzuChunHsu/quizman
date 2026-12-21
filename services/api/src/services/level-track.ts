/**
 * Level rewards (Owner decision 2026-12-21). Every level pays 柯基幣 and every fifth level pays more, with 汪鑽. The
 * player opens each reward; game.level_claims (user_id, level) makes every level pay once. Guests keep their levels and
 * can open the 汪鑽 levels after linking an account. Consumer of config.xp levelCoins, milestoneEvery, milestoneCoins
 * and milestoneGems.
 */
import type { AnySql, TxSql } from '@ka/db';
import { ApiError, dayKey, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import type { ProfileRow } from './profiles';
import { credit, ensureWallets } from './wallet';

type Player = Pick<ProfileRow, 'user_id' | 'is_guest' | 'level'>;

export function levelReward(cfg: GameConfig, level: number) {
  const milestone = level % cfg.xp.milestoneEvery === 0;
  return {
    level,
    milestone,
    coins: milestone ? cfg.xp.milestoneCoins : cfg.xp.levelCoins,
    gems: milestone ? cfg.xp.milestoneGems : 0,
  };
}

const claimedLevels = async (sql: AnySql, userId: string) =>
  new Set(
    (await sql<{ level: number }[]>`SELECT level FROM game.level_claims WHERE user_id = ${userId}`).map((r) => r.level),
  );

/** Unopened rewards, oldest first, and the next few levels to look forward to. */
export async function levelTrack(sql: AnySql, cfg: GameConfig, p: Player) {
  const claimed = await claimedLevels(sql, p.user_id);
  const ready = [];
  for (let l = 2; l <= p.level; l++) if (!claimed.has(l)) ready.push(levelReward(cfg, l));
  const upcoming = [];
  for (let l = p.level + 1; l <= Math.min(cfg.xp.maxLevel, p.level + 5); l++) upcoming.push(levelReward(cfg, l));
  return {
    level: p.level,
    ready: ready.map((r) => ({ ...r, needsLink: p.is_guest && r.gems > 0 })),
    upcoming,
  };
}

/** Open every reward this player can receive now. Repeating it pays nothing more. */
export async function claimLevels(tx: TxSql, cfg: GameConfig, p: Player, now: number) {
  const { ready } = await levelTrack(tx, cfg, p);
  const open = ready.filter((r) => !r.needsLink);
  if (!open.length) {
    if (ready.length) throw new ApiError('GUEST_NOT_ALLOWED', 'link an account to open 汪鑽 rewards');
    return { levels: [], coins: 0, gems: 0 };
  }
  const paid = { levels: [] as number[], coins: 0, gems: 0 };
  await ensureWallets(tx, p.user_id);
  for (const r of open) {
    const [won] = await tx`
      INSERT INTO game.level_claims (user_id, level, coins) VALUES (${p.user_id}, ${r.level}, ${r.coins})
      ON CONFLICT DO NOTHING RETURNING level`;
    if (!won) continue;
    const source = {
      sourceType: 'LEVEL_MILESTONE',
      sourceId: `${p.user_id}:${r.level}`,
      transactionGroup: newId(),
      dayKey: dayKey(now, cfg.global.rewardTimezone),
    };
    if (r.coins) await credit(tx, p.user_id, 'coins', r.coins, source);
    if (r.gems) await credit(tx, p.user_id, 'gems', r.gems, source);
    paid.levels.push(r.level);
    paid.coins += r.coins;
    paid.gems += r.gems;
  }
  return paid;
}
