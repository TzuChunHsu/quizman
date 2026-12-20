/**
 * Pay one reward bundle (operations-ready: achievement rewards, missions, mission chests) inside the caller's
 * transaction. Everything is paid or nothing is: 柯基幣 and 汪鑽 through wallet.credit, 靈感 through grantCredits (over
 * the caps it waits in pending entitlements, as every credit grant), cosmetics through grantItems.
 *
 * - The source id must be unique per player and reward: every ledger dedupes on it, so a retry, a second device or a
 *   lost response can never pay twice. economy.pending_entitlements and play_credit_lots are unique across players,
 *   so callers put the player id into the source id.
 * - 汪鑽 go to linked accounts only (guest policy C, AGENTS.md invariant 10). A guest's share is reported as
 *   gemsWithheld; the caller decides whether that is allowed (missions) or refused (achievements, claimable later).
 */
import type { TxSql } from '@ka/db';
import { dayKey, type GameConfig, type RewardPaid, type RewardSpec } from '@ka/shared';
import { newId } from '../lib/ids';
import { ensureCreditState, grantCredits, policyFrom } from './credits';
import type { ProfileRow } from './profiles';
import { activeReleaseId, grantItems } from './reward-grant';
import { credit, ensureWallets } from './wallet';

export interface PayoutSource {
  sourceType: string;
  /** unique per player and reward */
  sourceId: string;
}

export async function payReward(
  tx: TxSql,
  cfg: GameConfig,
  p: Pick<ProfileRow, 'user_id' | 'is_guest'>,
  reward: RewardSpec,
  src: PayoutSource,
  now: number,
  itemReleaseId?: string,
): Promise<RewardPaid> {
  const coins = reward.coins ?? 0;
  const credits = reward.credits ?? 0;
  const gemsWanted = reward.gems ?? 0;
  const gems = p.is_guest ? 0 : gemsWanted;
  const day = dayKey(now, cfg.global.rewardTimezone);
  if (coins > 0 || gems > 0) await ensureWallets(tx, p.user_id);
  if (coins > 0) await credit(tx, p.user_id, 'coins', coins, { ...src, transactionGroup: newId(), dayKey: day });
  if (gems > 0) await credit(tx, p.user_id, 'gems', gems, { ...src, transactionGroup: newId(), dayKey: day });
  let creditsPaid = 0;
  if (credits > 0) {
    const policy = policyFrom(cfg);
    // guests made before policy C have no credit state yet; creating it is idempotent and grants the start only once
    if (p.is_guest) await ensureCreditState(tx, p.user_id, policy, now);
    const g = await grantCredits(tx, p.user_id, policy, credits, { ...src, lotSource: 'FREE_GRANT' }, now);
    creditsPaid = g.toFree + g.toReserve + g.pending;
  }
  let items: RewardPaid['items'] = { granted: [], duplicates: [], skipped: [] };
  if (reward.items?.length) {
    const releaseId = itemReleaseId ?? (await activeReleaseId(tx));
    items = releaseId
      ? await grantItems(tx, releaseId, p.user_id, reward.items, 'REWARD')
      : { granted: [], duplicates: [], skipped: [...reward.items] };
  }
  return {
    coins,
    credits: creditsPaid,
    gems,
    items,
    ...(gemsWanted > gems ? { gemsWithheld: gemsWanted - gems } : {}),
  };
}
