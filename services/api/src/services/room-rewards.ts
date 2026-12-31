/**
 * What a friend room pays (config.rewards.friend*, xp.friendMatch), for every game a room can play. A player is paid
 * when they took part and another registered player did too; a pair of accounts is paid only rematchRewardLimit times a
 * day (plan §03.1 有效獎勵). A shared first place pays nobody the win bonus.
 */
import type { TxSql } from '@ka/db';
import { dayKey, type GameConfig } from '@ka/shared';
import { addCounter, readCounter } from './counters';
import { awardMatchCoins, grantXp } from './rewards';

export interface RoomPlayerResult {
  userId: string;
  rank: number;
  /** stayed to the end and really played */
  tookPart: boolean;
}

export async function payRoomPlayers(
  tx: TxSql,
  cfg: GameConfig,
  game: { matchId: string; endedAt: number; players: RoomPlayerResult[] },
) {
  const { matchId, endedAt, players } = game;
  const rows = await tx<{ user_id: string }[]>`
    SELECT user_id FROM game.profiles
    WHERE user_id = ANY(${players.map((p) => p.userId)}::uuid[]) AND NOT is_guest AND deleted_at IS NULL`;
  const registered = new Set(rows.map((r) => r.user_id));
  const valid = players.filter((p) => p.tookPart && registered.has(p.userId));
  const day = dayKey(endedAt, cfg.global.rewardTimezone);
  const soleWinner = players.filter((p) => p.rank === 1).length === 1;
  const pairKey = (a: string, b: string) => `room_pair:${[a, b].sort().join(':')}`;
  const paid = [];
  for (const { userId, rank } of players) {
    const others = valid.filter((o) => o.userId !== userId);
    const validForReward = others.length > 0 && valid.some((p) => p.userId === userId);
    let coins = 0;
    let xp = 0;
    let pairOk = false;
    if (validForReward)
      for (const o of others)
        if ((await readCounter(tx, userId, day, pairKey(userId, o.userId))) < cfg.pvp.rematchRewardLimit) pairOk = true;
    if (pairOk) {
      coins = await awardMatchCoins(tx, cfg, {
        userId,
        matchId,
        amount: rank === 1 && soleWinner ? cfg.rewards.friendWin : cfg.rewards.friendMatch,
        counter: 'friend_coins',
        cap: cfg.rewards.friendDailyCap,
        endedAt,
      });
      xp = (await grantXp(tx, cfg, userId, cfg.xp.friendMatch, endedAt, `match:${matchId}`)).granted;
      for (const o of others) await addCounter(tx, userId, day, pairKey(userId, o.userId), 1);
    }
    paid.push({ userId, rank, coins, xp, validForReward });
  }
  return paid;
}
