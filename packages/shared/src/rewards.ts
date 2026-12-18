/**
 * One reward bundle, shared by achievements, missions and their chests (docs/OPERATIONS_READY.md). The API pays it in
 * one transaction: 柯基幣 and 汪鑽 through the wallet ledger, 靈感 through the play-credit ledger, cosmetics into the
 * inventory, each with a unique source id so a retry pays nothing twice. 汪鑽 go to linked accounts only (guest
 * policy C). The limits are hard bounds on what any definition may carry; the amounts themselves are CMS settings.
 */
import { z } from 'zod';

export const REWARD_LIMITS = { coins: 5_000, credits: 50, gems: 100, items: 5 } as const;

export const ITEM_ID_RE = /^[a-z0-9_-]{1,64}$/;

export const RewardSpecZ = z.strictObject({
  coins: z.number().int().min(0).max(REWARD_LIMITS.coins).optional(),
  /** 靈感 (play credits) */
  credits: z.number().int().min(0).max(REWARD_LIMITS.credits).optional(),
  /** 汪鑽; never paid to guests */
  gems: z.number().int().min(0).max(REWARD_LIMITS.gems).optional(),
  /** cosmetic item ids of the release (titles are items of type title) */
  items: z.array(z.string().regex(ITEM_ID_RE)).max(REWARD_LIMITS.items).optional(),
});
export type RewardSpec = z.infer<typeof RewardSpecZ>;

export const isEmptyReward = (r: RewardSpec | null | undefined) =>
  !r || (!(r.coins ?? 0) && !(r.credits ?? 0) && !(r.gems ?? 0) && !(r.items ?? []).length);

/** What a claim paid, for the response and the claim record. */
export interface RewardPaid {
  coins: number;
  credits: number;
  gems: number;
  items: { granted: string[]; duplicates: string[]; skipped: string[] };
  /** 汪鑽 the definition carried that a guest did not receive */
  gemsWithheld?: number;
}
