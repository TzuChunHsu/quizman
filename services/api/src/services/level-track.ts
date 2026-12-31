/**
 * Level rewards (Owner decision 2026-12-21). Every level pays 柯基幣 and every fifth level pays more, with 汪鑽. The
 * player opens each reward; game.level_claims (user_id, level) makes every level pay once. Guests keep their levels and
 * can open the 汪鑽 levels after linking an account. Every `itemEvery` levels also pays a cosmetic that is never sold; a level
 * opened before that cosmetic was published pays it later. Consumer of config.xp levelCoins, milestoneEvery,
 * milestoneCoins, milestoneGems, itemEvery and itemRewards.
 */
import type { AnySql, TxSql } from '@ka/db';
import { levelItem } from '@ka/game-engine';
import { ApiError, dayKey, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import type { ProfileRow } from './profiles';
import { describeItems, grantItems } from './reward-grant';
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
export async function levelTrack(sql: AnySql, cfg: GameConfig, releaseId: string, p: Player) {
  const claimed = await claimedLevels(sql, p.user_id);
  const top = Math.min(cfg.xp.maxLevel, p.level + 5);
  // every cosmetic still to come: the next one not owned yet is always shown, so there is something to work towards
  const last = Math.min(cfg.xp.maxLevel, cfg.xp.itemEvery * cfg.xp.itemRewards.length);
  const ids = [...new Set(cfg.xp.itemRewards)];
  const published = new Map(
    (ids.length ? await describeItems(sql, releaseId, ids) : [])
      .filter((i) => i.type !== 'unknown')
      .map((i) => [i.itemId, i]),
  );
  const owned = new Set(
    published.size
      ? (
          await sql<{ item_id: string }[]>`
            SELECT item_id FROM economy.inventory
            WHERE user_id = ${p.user_id} AND item_id = ANY(${[...published.keys()]}::text[])`
        ).map((r) => r.item_id)
      : [],
  );
  const reward = (l: number) => {
    const item = published.get(levelItem(cfg.xp, l) ?? '');
    return { ...levelReward(cfg, l), item: item && !owned.has(item.itemId) ? item : null };
  };
  const ready = [];
  for (let l = 2; l <= p.level; l++) {
    const r = reward(l);
    if (!claimed.has(l)) ready.push(r);
    else if (r.item) ready.push({ ...r, coins: 0, gems: 0 });
  }
  const upcoming = [];
  for (let l = p.level + 1; l <= top; l++) upcoming.push(reward(l));
  let nextItem = null;
  for (let l = p.level + 1; l <= last && !nextItem; l++) {
    const { item } = reward(l);
    if (item) nextItem = { level: l, ...item };
  }
  return {
    level: p.level,
    schedule: {
      max: cfg.xp.maxLevel,
      normal: cfg.xp.levelCoins,
      every: cfg.xp.milestoneEvery,
      coins: cfg.xp.milestoneCoins,
      gems: cfg.xp.milestoneGems,
      items: cfg.xp.itemRewards.flatMap((id, i) => {
        const item = published.get(id);
        const level = (i + 1) * cfg.xp.itemEvery;
        return item && level <= last ? [{ level, ...item }] : [];
      }),
    },
    ready: ready.map((r) => ({ ...r, needsLink: p.is_guest && r.gems > 0 })),
    upcoming,
    nextItem,
  };
}

/** Open every reward this player can receive now. Repeating it pays nothing more. */
export async function claimLevels(tx: TxSql, cfg: GameConfig, releaseId: string, p: Player, now: number) {
  const { ready } = await levelTrack(tx, cfg, releaseId, p);
  const open = ready.filter((r) => !r.needsLink);
  if (!open.length) {
    if (ready.length) throw new ApiError('GUEST_NOT_ALLOWED', 'link an account to open 汪鑽 rewards');
    return { levels: [], coins: 0, gems: 0, items: [] };
  }
  const paid = { levels: [] as number[], coins: 0, gems: 0, items: [] as string[] };
  await ensureWallets(tx, p.user_id);
  for (const r of open) {
    if (r.item) {
      const { granted } = await grantItems(tx, releaseId, p.user_id, [r.item.itemId], 'REWARD');
      if (granted.length) paid.items.push(r.item.name);
    }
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
