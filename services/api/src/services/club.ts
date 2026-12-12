/**
 * QuizMan 俱樂部月卡 (club pass), 每週補給 (weekly supply) and 每日場次獎勵 (daily plays), 2026Q4 economy rework.
 *
 * Club pass: NT$120 store product, 30 days, does NOT auto-renew. Bought through the store only (RevenueCat → iap.ts
 * calls grantClubPass); a second purchase extends from the current end. While active: 12 汪鑽 a day (claimed), 靈感
 * natural cap +5 (credits.effectivePolicy), 3 ad-free tickets a day (ads.ts), and a club badge from the pass status.
 *
 * Every grant writes a unique ledger source, so a retried request never pays twice.
 */
import type { AnySql, TxSql } from '@ka/db';
import { ApiError, dayKey, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { addCounter, readCounter } from './counters';
import { grantCredits, policyFrom } from './credits';
import { liveOpsAvailable } from './schema-caps';
import { credit, ensureWallets } from './wallet';

export interface ActivePass {
  passId: string;
  startsAt: Date;
  endsAt: Date;
}

/** The pass in force now (the one ending last, when purchases overlap). */
export async function activePass(sql: AnySql, userId: string, now: number): Promise<ActivePass | null> {
  if (!(await liveOpsAvailable(sql))) return null;
  const [p] = await sql<{ pass_id: string; starts_at: Date; ends_at: Date }[]>`
    SELECT pass_id, starts_at, ends_at FROM economy.club_passes
    WHERE user_id = ${userId} AND status = 'ACTIVE' AND starts_at <= ${new Date(now)} AND ends_at > ${new Date(now)}
    ORDER BY ends_at DESC LIMIT 1`;
  return p ? { passId: p.pass_id, startsAt: p.starts_at, endsAt: p.ends_at } : null;
}

/**
 * Record a purchased pass (called once per store transaction, inside the IAP grant transaction). Back to back
 * purchases chain: the new pass starts when the latest active one ends, so no day is lost.
 */
export async function grantClubPass(
  tx: TxSql,
  userId: string,
  sourceId: string,
  days: number,
  now: number,
): Promise<{ passId: string; startsAt: Date; endsAt: Date; replayed: boolean }> {
  const [prior] = await tx<{ pass_id: string; starts_at: Date; ends_at: Date }[]>`
    SELECT pass_id, starts_at, ends_at FROM economy.club_passes WHERE source_id = ${sourceId}`;
  if (prior) return { passId: prior.pass_id, startsAt: prior.starts_at, endsAt: prior.ends_at, replayed: true };
  // serialise passes per player: lock their wallet row set via the latest pass
  const [latest] = await tx<{ ends_at: Date }[]>`
    SELECT ends_at FROM economy.club_passes WHERE user_id = ${userId} AND status = 'ACTIVE' AND ends_at > ${new Date(now)}
    ORDER BY ends_at DESC LIMIT 1 FOR UPDATE`;
  const start = latest ? latest.ends_at.getTime() : now;
  const passId = newId();
  const startsAt = new Date(start);
  const endsAt = new Date(start + days * 86_400_000);
  await tx`INSERT INTO economy.club_passes (pass_id, user_id, source_id, starts_at, ends_at)
           VALUES (${passId}, ${userId}, ${sourceId}, ${startsAt}, ${endsAt})`;
  return { passId, startsAt, endsAt, replayed: false };
}

/** Refund: the pass stops at once (its daily gems and cap bonus end); gems already claimed are reversed by iap.ts. */
export async function refundClubPass(tx: TxSql, passId: string, now: number): Promise<void> {
  await tx`UPDATE economy.club_passes SET status = 'REFUNDED', refunded_at = ${new Date(now)}
           WHERE pass_id = ${passId} AND status = 'ACTIVE'`;
}

export async function clubStatus(sql: AnySql, cfg: GameConfig, userId: string, now: number) {
  if (!cfg.flags.clubPass) return null;
  const pass = await activePass(sql, userId, now);
  if (!pass) return { active: false as const };
  const day = dayKey(now, cfg.global.rewardTimezone);
  const [claimed] = await sql`
    SELECT 1 FROM economy.ledger WHERE source_type = 'PASS_DAILY' AND source_id = ${`${pass.passId}:${day}`} AND user_id = ${userId}`;
  const [t] = await sql<{ value: number }[]>`
    SELECT value FROM economy.daily_counters WHERE user_id = ${userId} AND day_key = ${day} AND counter = 'ad:ticket'`;
  return {
    active: true as const,
    endsAt: pass.endsAt.toISOString(),
    daysLeft: Math.max(1, Math.ceil((pass.endsAt.getTime() - now) / 86_400_000)),
    dailyGems: cfg.shop.clubPass.dailyGems,
    dailyClaimed: Boolean(claimed),
    sparksCapBonus: cfg.shop.clubPass.sparksCapBonus,
    adFreeTickets: { perDay: cfg.shop.clubPass.adFreeTicketsPerDay, usedToday: Number(t?.value ?? 0) },
    badge: true,
  };
}

/** Claim today's club gems. Missed days are not paid later (the store page says so). */
export async function claimPassDaily(tx: TxSql, cfg: GameConfig, userId: string, now: number) {
  if (!cfg.flags.clubPass) throw new ApiError('MODE_DISABLED', 'QuizMan 俱樂部月卡 is off');
  if (!(await liveOpsAvailable(tx))) throw new ApiError('FEATURE_UNAVAILABLE', 'club pass is not set up yet');
  const pass = await activePass(tx, userId, now);
  if (!pass) throw new ApiError('FORBIDDEN', 'no active QuizMan 俱樂部月卡');
  const day = dayKey(now, cfg.global.rewardTimezone);
  await ensureWallets(tx, userId);
  const e = await credit(tx, userId, 'gems', cfg.shop.clubPass.dailyGems, {
    sourceType: 'PASS_DAILY',
    sourceId: `${pass.passId}:${day}`,
    transactionGroup: newId(),
    dayKey: day,
  });
  return { gems: cfg.shop.clubPass.dailyGems, replayed: e.replayed, balance: e.balanceAfter };
}

// ------------------------------------------------------------------ 每週補給

interface Supply {
  cycle: number;
  claimed_days: number;
  last_day_key: string | null;
}

export async function supplyStatus(sql: AnySql, cfg: GameConfig, userId: string, now: number) {
  if (!cfg.flags.weeklySupply) return null;
  if (!(await liveOpsAvailable(sql))) return null;
  const day = dayKey(now, cfg.global.rewardTimezone);
  const [s] = await sql<
    Supply[]
  >`SELECT cycle, claimed_days, last_day_key FROM economy.supply_progress WHERE user_id = ${userId}`;
  const claimedToday = s?.last_day_key === day;
  const done = s?.claimed_days ?? 0;
  // after day 7 a new week starts on the next day
  const shown = claimedToday ? done : done >= 7 ? 0 : done;
  return {
    days: cfg.rewards.weeklySupply.days,
    claimedDays: shown,
    claimedToday,
    nextDay: claimedToday ? null : shown + 1,
  };
}

/** Claim today's 每週補給 (one claim per day; seven claims complete a week, missed days don't reset progress). */
export async function claimSupply(tx: TxSql, cfg: GameConfig, user: { userId: string; isGuest: boolean }, now: number) {
  if (!cfg.flags.weeklySupply) throw new ApiError('MODE_DISABLED', '每週補給 is off');
  if (!(await liveOpsAvailable(tx))) throw new ApiError('FEATURE_UNAVAILABLE', '每週補給 is not set up yet');
  if (user.isGuest) throw new ApiError('GUEST_NOT_ALLOWED', 'link Google, Facebook or Apple to collect 每週補給');
  const { userId } = user;
  const day = dayKey(now, cfg.global.rewardTimezone);
  await tx`INSERT INTO economy.supply_progress (user_id) VALUES (${userId}) ON CONFLICT DO NOTHING`;
  const [s] = await tx<Supply[]>`
    SELECT cycle, claimed_days, last_day_key FROM economy.supply_progress WHERE user_id = ${userId} FOR UPDATE`;
  if (s!.last_day_key === day) throw new ApiError('DAILY_LIMIT', 'already collected today');
  const cycle = s!.claimed_days >= 7 ? s!.cycle + 1 : s!.cycle;
  const index = s!.claimed_days >= 7 ? 0 : s!.claimed_days;
  const reward = cfg.rewards.weeklySupply.days[index]!;
  const sourceId = `${userId}:${cycle}:${index + 1}`;
  const group = newId();
  await ensureWallets(tx, userId);
  if (reward.coins > 0)
    await credit(tx, userId, 'coins', reward.coins, {
      sourceType: 'WEEKLY_SUPPLY',
      sourceId,
      transactionGroup: group,
      dayKey: day,
    });
  if (reward.gems > 0)
    await credit(tx, userId, 'gems', reward.gems, {
      sourceType: 'WEEKLY_SUPPLY',
      sourceId,
      transactionGroup: group,
      dayKey: day,
    });
  if (reward.credits > 0)
    await grantCredits(
      tx,
      userId,
      policyFrom(cfg),
      reward.credits,
      { sourceType: 'WEEKLY_SUPPLY', sourceId, lotSource: 'FREE_GRANT' },
      now,
    );
  await tx`UPDATE economy.supply_progress SET cycle = ${cycle}, claimed_days = ${index + 1}, last_day_key = ${day}, updated_at = now()
           WHERE user_id = ${userId}`;
  return { day: index + 1, cycle, reward };
}

// ------------------------------------------------------------------ 每日場次獎勵 (1 / 3 / 5 plays)

export const PLAYS_COUNTER = 'plays';

/** Count one finished game (classic run, topic challenge or match) for today's play rewards. */
export async function countPlay(tx: TxSql, cfg: GameConfig, userId: string, at: number): Promise<void> {
  if (!cfg.flags.dailyPlays) return;
  await addCounter(tx, userId, dayKey(at, cfg.global.rewardTimezone), PLAYS_COUNTER, 1);
}

export async function dailyPlaysStatus(sql: AnySql, cfg: GameConfig, userId: string, now: number) {
  if (!cfg.flags.dailyPlays) return null;
  const day = dayKey(now, cfg.global.rewardTimezone);
  const [c] = await sql<{ value: number }[]>`
    SELECT value FROM economy.daily_counters WHERE user_id = ${userId} AND day_key = ${day} AND counter = ${PLAYS_COUNTER}`;
  const claimed = await sql<{ source_id: string }[]>`
    SELECT DISTINCT source_id FROM economy.ledger WHERE user_id = ${userId} AND source_type = 'DAILY_PLAYS' AND day_key = ${day}`;
  const claimedCredit = await sql<{ source_id: string }[]>`
    SELECT DISTINCT source_id FROM economy.play_credit_ledger WHERE user_id = ${userId} AND source_type = 'DAILY_PLAYS'
      AND source_id LIKE ${`${userId}:${day}:%`}`;
  const done = new Set([...claimed, ...claimedCredit].map((r) => r.source_id));
  const plays = Number(c?.value ?? 0);
  return {
    plays,
    tiers: cfg.rewards.dailyPlays.tiers.map((t) => ({
      ...t,
      reached: plays >= t.plays,
      claimed: done.has(`${userId}:${day}:${t.plays}`),
    })),
  };
}

/** Claim one reached tier (guests too: guest policy C gives them the normal wallet and 靈感). */
export async function claimDailyPlays(
  tx: TxSql,
  cfg: GameConfig,
  user: { userId: string; isGuest: boolean },
  tierPlays: number,
  now: number,
) {
  if (!cfg.flags.dailyPlays) throw new ApiError('MODE_DISABLED', 'daily play rewards are off');
  const tier = cfg.rewards.dailyPlays.tiers.find((t) => t.plays === tierPlays);
  if (!tier) throw new ApiError('VALIDATION_FAILED', 'unknown tier');
  const { userId } = user;
  const day = dayKey(now, cfg.global.rewardTimezone);
  if ((await readCounter(tx, userId, day, PLAYS_COUNTER)) < tier.plays)
    throw new ApiError('INVALID_STATE', `play ${tier.plays} games today first`);
  const sourceId = `${userId}:${day}:${tier.plays}`;
  const group = newId();
  let coins = 0;
  let credits = 0;
  let replayed = false;
  if (tier.coins > 0) {
    await ensureWallets(tx, userId);
    const e = await credit(tx, userId, 'coins', tier.coins, {
      sourceType: 'DAILY_PLAYS',
      sourceId,
      transactionGroup: group,
      dayKey: day,
    });
    coins = tier.coins;
    replayed = e.replayed;
  }
  if (tier.credits > 0) {
    const g = await grantCredits(
      tx,
      userId,
      policyFrom(cfg),
      tier.credits,
      { sourceType: 'DAILY_PLAYS', sourceId, lotSource: 'FREE_GRANT' },
      now,
    );
    credits = tier.credits;
    if (g.toFree + g.toReserve + g.pending === 0) replayed = true;
  }
  return { plays: tier.plays, coins, credits, replayed };
}
