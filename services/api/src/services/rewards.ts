/**
 * Reward settlement helpers (plan §04, §04.1, §19.4). Consumer of config.xp and config.rewards.
 * Every grant has a unique business key; caps are reserved atomically via daily counters (Asia/Taipei day).
 */
import type { TxSql } from '@ka/db';
import { cappedCheckpointAward, levelForXp, milestonesCrossed, type CheckpointBreakdown } from '@ka/game-engine';
import { dayKey, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { addCounter, readCounter, takeWithinCap } from './counters';
import { grantCredits, policyFrom } from './credits';
import { credit } from './wallet';

export async function grantXp(
  tx: TxSql,
  cfg: GameConfig,
  userId: string,
  requested: number,
  now: number,
  sourceKey: string,
): Promise<{ granted: number; level: number; milestones: number[] }> {
  const dk = dayKey(now, cfg.global.rewardTimezone);
  // de-duplicate XP per source via a 1-valued counter (source keys are unique per run/match/level)
  const already = await readCounter(tx, userId, 'once', `xp:${sourceKey}`);
  if (already > 0 || requested <= 0) {
    const [p] = await tx<{ level: number }[]>`SELECT level FROM game.profiles WHERE user_id = ${userId}`;
    return { granted: 0, level: p?.level ?? 1, milestones: [] };
  }
  await addCounter(tx, userId, 'once', `xp:${sourceKey}`, 1);
  const granted = await takeWithinCap(tx, userId, dk, 'xp', requested, cfg.xp.dailyCap);
  const [p] = await tx<
    { xp_total: number; level: number }[]
  >`SELECT xp_total, level FROM game.profiles WHERE user_id = ${userId} FOR UPDATE`;
  if (!p) return { granted: 0, level: 1, milestones: [] };
  const total = p.xp_total + granted;
  const { level } = levelForXp(cfg.xp, total);
  await tx`UPDATE game.profiles SET xp_total = ${total}, level = ${level} WHERE user_id = ${userId}`;
  const milestones = milestonesCrossed(cfg.xp, p.level, level);
  // 升級 +靈感 (2026Q4): each level reached once (unique source per level); guests hold no 靈感
  const levelUpGrant = cfg.credits.levelUpGrant ?? 0;
  if (levelUpGrant > 0 && level > p.level) {
    const [acct] = await tx<{ is_guest: boolean }[]>`SELECT is_guest FROM game.profiles WHERE user_id = ${userId}`;
    if (acct && !acct.is_guest)
      for (let l = p.level + 1; l <= level; l++)
        await grantCredits(
          tx,
          userId,
          policyFrom(cfg),
          levelUpGrant,
          { sourceType: 'LEVEL_UP', sourceId: `${userId}:${l}`, lotSource: 'FREE_GRANT' },
          now,
        );
  }
  for (const m of milestones) {
    const ins =
      await tx`INSERT INTO game.level_claims (user_id, level, coins) VALUES (${userId}, ${m}, ${cfg.xp.milestoneCoins}) ON CONFLICT DO NOTHING RETURNING level`;
    if (ins.length && cfg.xp.milestoneCoins > 0) {
      await credit(tx, userId, 'coins', cfg.xp.milestoneCoins, {
        sourceType: 'LEVEL_MILESTONE',
        sourceId: `${userId}:${m}`,
        transactionGroup: newId(),
        dayKey: dk,
      });
    }
  }
  return { granted, level, milestones };
}

/** Deterministic checkpoint chest: auto-credited, unique (run, checkpoint), shared daily caps. */
export async function awardCheckpoint(
  tx: TxSql,
  cfg: GameConfig,
  userId: string,
  runId: string,
  checkpointIndex: number,
  breakdown: CheckpointBreakdown,
  now: number,
) {
  const [prior] = await tx<
    { awarded: number }[]
  >`SELECT awarded FROM economy.chest_awards WHERE run_id = ${runId} AND checkpoint_index = ${checkpointIndex}`;
  if (prior) return { awarded: prior.awarded, replayed: true };
  const dk = dayKey(now, cfg.global.rewardTimezone);
  const chests = await readCounter(tx, userId, dk, 'chests');
  const coins = await readCounter(tx, userId, dk, 'chest_coins');
  const awarded = cappedCheckpointAward(
    breakdown.raw,
    { chests, coins },
    { dailyChests: cfg.rewards.dailyChests, dailyCoins: cfg.rewards.dailyChestCoins },
  );
  await addCounter(tx, userId, dk, 'chests', 1);
  if (awarded > 0) {
    await addCounter(tx, userId, dk, 'chest_coins', awarded);
    await credit(tx, userId, 'coins', awarded, {
      sourceType: 'CHECKPOINT',
      sourceId: runId,
      componentId: String(checkpointIndex),
      transactionGroup: newId(),
      dayKey: dk,
    });
  }
  await tx`INSERT INTO economy.chest_awards (run_id, checkpoint_index, user_id, raw, awarded, breakdown, day_key)
           VALUES (${runId}, ${checkpointIndex}, ${userId}, ${breakdown.raw}, ${awarded}, ${tx.json(breakdown as never)}, ${dk})`;
  return { awarded, replayed: false, capped: awarded < breakdown.raw };
}

/** Topic first-clear / first-3★ coins (lifetime unique per user/topic/mode/difficulty/campaign). */
export async function awardTopicFirst(
  tx: TxSql,
  cfg: GameConfig,
  p: {
    userId: string;
    topicId: string;
    answerMode: string;
    difficulty: string;
    runId: string;
    kind: 'FIRST_CLEAR' | 'FIRST_THREE_STAR';
    amount: number;
  },
  now: number,
): Promise<number> {
  if (p.amount <= 0) return 0;
  const ins = await tx`
    INSERT INTO game.topic_rewards (user_id, topic_id, answer_mode, difficulty, reward_kind, campaign_id, run_id, amount)
    VALUES (${p.userId}, ${p.topicId}, ${p.answerMode}, ${p.difficulty}, ${p.kind}, 'base', ${p.runId}, ${p.amount})
    ON CONFLICT DO NOTHING RETURNING run_id`;
  if (!ins.length) return 0;
  await credit(tx, p.userId, 'coins', p.amount, {
    sourceType: `TOPIC_${p.kind}`,
    sourceId: `${p.userId}:${p.topicId}:${p.answerMode}:${p.difficulty}`,
    transactionGroup: newId(),
    dayKey: dayKey(now, cfg.global.rewardTimezone),
  });
  return p.amount;
}

/** First-ever 3★ refill of 1 愛的小手 (plan §19.4): lifetime unique + shared daily cap; pending if full. */
export async function awardThreeStarRefill(
  tx: TxSql,
  cfg: GameConfig,
  p: { userId: string; topicId: string; answerMode: string; difficulty: string },
  now: number,
) {
  const r = cfg.rewards.firstThreeStarCredit;
  if (!r.enabled) return null;
  const sourceId = `${p.userId}:${p.topicId}:${p.answerMode}:${p.difficulty}`;
  const once = await readCounter(tx, p.userId, 'once', `3star:${sourceId}`);
  if (once > 0) return null;
  await addCounter(tx, p.userId, 'once', `3star:${sourceId}`, 1);
  const dk = dayKey(now, cfg.global.rewardTimezone);
  const allowed = await takeWithinCap(tx, p.userId, dk, 'three_star_credit', r.amount, r.dailyCap);
  if (allowed <= 0) return { granted: 0, reason: 'DAILY_CAP' as const };
  const g = await grantCredits(
    tx,
    p.userId,
    policyFrom(cfg),
    allowed,
    { sourceType: 'THREE_STAR_REFILL', sourceId, lotSource: 'THREE_STAR_REFILL' },
    now,
  );
  return { granted: allowed, ...g };
}

/** Ranked W/D/L coins (cap 600/day, abandoners 0). */
export async function awardMatchCoins(
  tx: TxSql,
  cfg: GameConfig,
  p: {
    userId: string;
    matchId: string;
    amount: number;
    counter: 'ranked_coins' | 'friend_coins';
    cap: number;
    endedAt: number;
  },
) {
  if (p.amount <= 0) return 0;
  const dk = dayKey(p.endedAt, cfg.global.rewardTimezone);
  const [prior] = await tx<
    { delta: number }[]
  >`SELECT delta FROM economy.ledger WHERE source_type = 'MATCH_REWARD' AND source_id = ${p.matchId} AND user_id = ${p.userId} AND currency = 'coins' AND component_id = ''`;
  if (prior) return prior.delta;
  const granted = await takeWithinCap(tx, p.userId, dk, p.counter, p.amount, p.cap);
  if (granted > 0)
    await credit(tx, p.userId, 'coins', granted, {
      sourceType: 'MATCH_REWARD',
      sourceId: p.matchId,
      transactionGroup: newId(),
      dayKey: dk,
    });
  return granted;
}
