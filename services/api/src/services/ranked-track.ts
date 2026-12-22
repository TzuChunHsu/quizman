import type { AnySql, TxSql } from '@ka/db';
import { isoWeekKey, type GameConfig } from '@ka/shared';
import { addCounter, claimOnce } from './counters';
import { credit, ensureWallets } from './wallet';
import { newId } from '../lib/ids';

const thresholds = [10, 25, 50];
const names = ['bronze', 'silver', 'gold', 'repeat'] as const;
type Policy = NonNullable<GameConfig['rewards']['rankedChests']>;
type Chest = (typeof names)[number];

function rewardFor(policy: Policy, chest: Chest) {
  switch (chest) {
    case 'bronze':
      return policy.bronze;
    case 'silver':
      return policy.silver;
    case 'gold':
      return policy.gold;
    case 'repeat':
      return policy.repeat;
  }
}

function view(policy: Policy, weekly: number, overflow: number, won: boolean) {
  const tier = thresholds.findIndex((n) => weekly < n);
  const index = tier < 0 ? 3 : tier;
  return {
    weekly,
    won,
    firstWinCoins: policy.firstWinCoins,
    tiers: names.map((name, i) => ({ name, goal: thresholds[i] ?? 10, ...rewardFor(policy, name) })),
    index,
    remaining: tier < 0 ? 10 - (overflow % 10) : thresholds[index]! - weekly,
  };
}
export async function rankedView(sql: AnySql, policy: Policy, user: string, day: string) {
  const rows = await sql<
    { counter: string; value: number }[]
  >`SELECT counter,value FROM economy.daily_counters WHERE user_id=${user} AND (day_key,counter) IN ((${isoWeekKey(day)},'rank_week'),('once','rank_overflow'),(${day},'rank_first'))`;
  const get = (name: string) => Number(rows.find((r) => r.counter === name)?.value ?? 0);
  return view(policy, get('rank_week'), get('rank_overflow'), !!get('rank_first'));
}
// Called inside the idempotent match transaction, after the match lock.
export async function rankedGrant(
  tx: TxSql,
  policy: Policy,
  user: string,
  other: string,
  day: string,
  match: string,
  outcome: string,
) {
  if ((await addCounter(tx, user, day, 'rank_pair:' + other, 1)) > 3) return null;
  const medals = outcome === 'WIN' ? 3 : outcome === 'DRAW' ? 2 : 1;
  const week = isoWeekKey(day);
  const total = await addCounter(tx, user, week, 'rank_week', medals);
  const extra = Math.min(medals, Math.max(0, total - 50));
  const overflow = extra ? await addCounter(tx, user, 'once', 'rank_overflow', extra) : 0;
  const tier = thresholds.findIndex((n) => total >= n && total - medals < n);
  const repeat = extra > 0 && overflow % 10 < extra;
  const chest = tier >= 0 ? names[tier] : repeat ? 'repeat' : undefined;
  const both = tier >= 0 && repeat;
  const first = outcome === 'WIN' && (await claimOnce(tx, user, day, 'rank_first'));
  const reward = chest ? rewardFor(policy, chest) : undefined;
  const repeatReward = both ? rewardFor(policy, 'repeat') : undefined;
  const coins = (reward?.coins ?? 0) + (repeatReward?.coins ?? 0) + (first ? policy.firstWinCoins : 0);
  const gems = (reward?.gems ?? 0) + (repeatReward?.gems ?? 0);
  if (coins || gems) {
    await ensureWallets(tx, user);
    const source = { sourceType: 'RANKED_TRACK', sourceId: match, transactionGroup: newId(), dayKey: day };
    if (coins) await credit(tx, user, 'coins', coins, source);
    if (gems) await credit(tx, user, 'gems', gems, source);
  }
  return {
    medals,
    first,
    chest,
    both,
    coins,
    gems,
    remaining:
      total === 50
        ? (await rankedView(tx, policy, user, day)).remaining
        : view(policy, total, overflow, first).remaining,
  };
}
