/**
 * Single-owner operation (V7 §3, docs/SINGLE_OPERATOR_APPROVALS.md). Pure rules only; the database flow is in admin.ts.
 *
 * SINGLE_OWNER is the default mode (V7): QuizMan is run by one Owner, so no action on the single-owner path waits for a
 * second person, and no fake approver or approval record is ever created. Three levels:
 *
 * - Level 1, routine editing (drafts, text, schedules): no admin request at all.
 * - Level 2, CONFIRM: publication and ordinary operations. Server-built preview plus a typed confirmation phrase,
 *   within 24 hours. No waiting period.
 * - Level 3, PROTECTED: anything that hands out or takes back value, or starts a redemption campaign. Fresh TOTP at
 *   confirmation, impact preview, confirmation, immutable audit, inside a rolling 24-hour budget. No waiting period.
 * - Level 3 over the budget, TIMELOCK: the exceptionally risky cases. A reward mail over the budget takes the
 *   large-payout path (LARGE_GRANT); a compensation over the budget takes the over-budget path (OVER_BUDGET). Both need
 *   TOTP when proposing and when executing, have hard maxima validated twice, and wait a short time lock.
 *
 * Kill switches (disable, pause, withdraw, cancel) need no approval and run at once in both modes.
 * In MULTI_APPROVER mode nothing here applies: approvals come from staff other than the requester, as before.
 */
import { ApiError, type AdminActionReq } from '@ka/shared';

export type OperatingMode = 'SINGLE_OWNER' | 'MULTI_APPROVER';
export const OPERATING_MODES: readonly OperatingMode[] = ['SINGLE_OWNER', 'MULTI_APPROVER'];

export function parseOperatingMode(v: string | undefined): OperatingMode {
  if (v === undefined || v === '') return 'SINGLE_OWNER'; // V7 §3: the default unless a deploy says otherwise
  if ((OPERATING_MODES as readonly string[]).includes(v)) return v as OperatingMode;
  throw new Error(`OPERATING_MODE must be one of ${OPERATING_MODES.join(', ')}`);
}

/** Single-owner limits. Raising one is a code change, reviewed like any other. */
export const SOLO_LIMITS = {
  /** coins handed out alone in any 24 hours: compensation plus targeted reward mail (coins × recipients) */
  coinsPerDay: 10_000,
  /** play credits handed out alone in any 24 hours */
  creditsPerDay: 60,
  /** 汪鑽 handed out alone in any 24 hours (V8): compensation plus targeted reward mail (gems × recipients) */
  gemsPerDay: 1_000,
  /** reward mail to every player: at most this many campaigns in any 24 hours, and these per-player amounts */
  broadcastRewardsPerDay: 1,
  broadcastCoinsPerPlayer: 1_000,
  broadcastCreditsPerPlayer: 5,
  broadcastGemsPerPlayer: 50,
  /** minutes between the request and the earliest confirmation of a PROTECTED action (V7: none, TOTP instead) */
  protectedCooldownMinutes: 0,
  /** a confirmation must arrive within this many hours, or the request expires */
  confirmWindowHours: 24,
  /** the CMS re-authentication must be this fresh when a PROTECTED action is confirmed */
  reauthMaxAgeSeconds: 300,
  /** a second identical value-handing request within this many minutes is refused as a duplicate */
  duplicateWindowMinutes: 10,
  /** minutes between a clawback request and the earliest confirmation (multi-approver review window only) */
  clawbackCooldownMinutes: 60,
} as const;

/**
 * Compensation over the daily single-owner budget (V7 §3): no second admin, but TOTP when proposing and executing, a
 * one-hour time lock, and a hard ceiling on what may go out this way in any 24 hours. Raising one is a code change.
 */
export const OVER_BUDGET = {
  coinsPerDay: 50_000,
  creditsPerDay: 300,
  gemsPerDay: 5_000,
  lockMinutes: 60,
  confirmWindowHours: 24,
} as const;

/** Whether an over-budget compensation still fits the over-budget ceiling. */
export function overBudgetProblem(usedAll: SoloCost, cost: SoloCost): string | null {
  if (usedAll.coins + cost.coins > SOLO_LIMITS.coinsPerDay + OVER_BUDGET.coinsPerDay)
    return `24 小時內單人發出的金幣（含超額）會超過 ${SOLO_LIMITS.coinsPerDay + OVER_BUDGET.coinsPerDay}`;
  if (usedAll.credits + cost.credits > SOLO_LIMITS.creditsPerDay + OVER_BUDGET.creditsPerDay)
    return `24 小時內單人發出的遊玩次數（含超額）會超過 ${SOLO_LIMITS.creditsPerDay + OVER_BUDGET.creditsPerDay}`;
  if (usedAll.gems + cost.gems > SOLO_LIMITS.gemsPerDay + OVER_BUDGET.gemsPerDay)
    return `24 小時內單人發出的汪鑽（含超額）會超過 ${SOLO_LIMITS.gemsPerDay + OVER_BUDGET.gemsPerDay}`;
  return null;
}

export const isCompensation = (action: string) =>
  action === 'coin_compensation' || action === 'credit_compensation' || action === 'gem_compensation';

/**
 * Large official rewards (Owner decision 2026-12-11): a reward mail over the daily single-owner limits, alone, under a
 * time lock. Per-player amounts are the mail's hard limits; the whole payout (players × amount) has its own caps.
 * Raising one is a code change, reviewed like any other.
 */
export const LARGE_GRANT = {
  perPlayerCoins: 5_000,
  perPlayerCredits: 20,
  perPlayerGems: 500,
  /** coins across every player of one large payout */
  totalCoins: 1_000_000,
  /** play credits across every player of one large payout */
  totalCredits: 4_000,
  /** 汪鑽 across every player of one large payout */
  totalGems: 100_000,
  cooldownHours: 24,
  /** after the cooldown ends, the Owner has this long to confirm, or the request expires */
  confirmWindowHours: 24,
  /** at most one large payout executed or waiting in any this many days */
  everyDays: 7,
} as const;

export type SoloTier = 'CONFIRM' | 'PROTECTED' | 'TIMELOCK';

export interface SoloCost {
  coins: number;
  credits: number;
  /** 汪鑽 (V8) */
  gems: number;
  broadcasts: number;
}

export type SoloPlan =
  | { tier: SoloTier; cooldownMinutes: number; cost: SoloCost; undo: string }
  | { blocked: string; largeGrant?: boolean };

// COHORT (migration 0050) is counted like a broadcast: its size is only known when it is counted
const BROADCAST = ['ALL_REGISTERED', 'ALL_PLAYERS', 'COHORT'];
const n = (p: AdminActionReq['params'], k: string) => Number(p[k] ?? 0);
const none: SoloCost = { coins: 0, credits: 0, gems: 0, broadcasts: 0 };

/**
 * How the Owner may carry out an action alone. Only called for actions that need at least one approval; actions
 * that need none (kill switches, small fixes) run at once in both modes, as before.
 */
export function soloPlan(action: AdminActionReq['action'], p: AdminActionReq['params']): SoloPlan {
  const confirm = (undo: string): SoloPlan => ({ tier: 'CONFIRM', cooldownMinutes: 0, cost: none, undo });
  switch (action) {
    case 'ban':
      return confirm('以 unban 解除停權');
    case 'unban':
      return confirm('以 ban 重新停權');
    case 'set_flag':
      return confirm('以 set_flag（enabled=false）立即關閉，不需核准');
    case 'analytics_exclude':
      return confirm('以 analytics_include 恢復統計');
    case 'analytics_include':
      return confirm('以 analytics_exclude 再次排除');
    case 'credit_compensation':
      return {
        tier: 'CONFIRM',
        cooldownMinutes: 0,
        cost: { coins: 0, credits: n(p, 'amount'), gems: 0, broadcasts: 0 },
        undo: '已發出的遊玩次數無法收回；請在確認前核對預覽',
      };
    case 'coin_compensation': {
      const coins = n(p, 'amount');
      return {
        tier: coins > 500 ? 'PROTECTED' : 'CONFIRM',
        cooldownMinutes: coins > 500 ? SOLO_LIMITS.protectedCooldownMinutes : 0,
        cost: { coins, credits: 0, gems: 0, broadcasts: 0 },
        undo: '已發出的金幣無法收回；請在確認前核對預覽',
      };
    }
    case 'gem_compensation':
      // 汪鑽 are the paid currency: always level 3 (fresh TOTP, preview, confirmation) inside the daily gem budget
      return {
        tier: 'PROTECTED',
        cooldownMinutes: SOLO_LIMITS.protectedCooldownMinutes,
        cost: { coins: 0, credits: 0, gems: n(p, 'amount'), broadcasts: 0 },
        undo: '以 grant_clawback 回收尚未花掉的汪鑽；請在確認前核對預覽',
      };
    case 'mail_publish': {
      const coins = n(p, 'coins');
      const credits = n(p, 'credits');
      const gems = n(p, 'gems');
      if (coins === 0 && credits === 0 && gems === 0) return confirm('以 mail_cancel 撤回信件，不需核准');
      const undo = '以 mail_cancel 撤回信件，尚未領取的附件不再能領；已領取的無法收回';
      if (BROADCAST.includes(String(p.audience))) {
        if (
          coins > SOLO_LIMITS.broadcastCoinsPerPlayer ||
          credits > SOLO_LIMITS.broadcastCreditsPerPlayer ||
          gems > SOLO_LIMITS.broadcastGemsPerPlayer
        )
          return {
            blocked: `全體獎勵信每人上限為 ${SOLO_LIMITS.broadcastCoinsPerPlayer} 金幣、${SOLO_LIMITS.broadcastCreditsPerPlayer} 次遊玩次數、${SOLO_LIMITS.broadcastGemsPerPlayer} 汪鑽；超過時走大額發放（24 小時冷卻）`,
            largeGrant: true,
          };
        return {
          tier: 'PROTECTED',
          cooldownMinutes: SOLO_LIMITS.protectedCooldownMinutes,
          cost: { coins: 0, credits: 0, gems: 0, broadcasts: 1 },
          undo,
        };
      }
      const r = n(p, 'recipients');
      return {
        tier: 'PROTECTED',
        cooldownMinutes: SOLO_LIMITS.protectedCooldownMinutes,
        cost: { coins: coins * r, credits: credits * r, gems: gems * r, broadcasts: 0 },
        undo,
      };
    }
    case 'grant_clawback':
      // takes value back, so nothing counts against the budget; the dry-run preview and TOTP replace a waiting period
      return {
        tier: 'PROTECTED',
        cooldownMinutes: 0,
        cost: none,
        undo: '回收後無法自動復原；收錯時以補償發還',
      };
    case 'redeem_activate':
      // V7 §3/§5: level 3 for the Owner alone (TOTP, preview of rewards, limits, budget and platforms); the campaign's
      // own budget caps what it can hand out, so it does not count against the daily mail and compensation budget
      return {
        tier: 'PROTECTED',
        cooldownMinutes: 0,
        cost: none,
        undo: '以 redeem_pause 立即暫停，或 redeem_cancel 結束活動；已兌換的獎勵用 grant_clawback 回收未使用的部分',
      };
    case 'redeem_resume':
      return confirm('以 redeem_pause 立即暫停，不需核准');
    case 'referral_activate':
      // like redeem_activate: level 3 with a preview of the stored draft and its reward mails; the reward mails carry
      // their own budgets, so the campaign does not count against the daily mail and compensation budget
      return {
        tier: 'PROTECTED',
        cooldownMinutes: 0,
        cost: none,
        undo: '以 referral_suspend 立即暫停，或 referral_end 結束活動；已寄出的獎勵信用 mail_cancel 撤回未領取的部分',
      };
    case 'referral_resume':
      return confirm('以 referral_suspend 立即暫停，不需核准');
    case 'referral_review_approve':
      return confirm('核准後立即發出邀請獎勵信；已領取的用 grant_clawback 回收未使用的部分');
    case 'announcement_restore':
      return confirm('以 announcement_withdraw 立即撤回公告，不需核准');
    case 'cosmetic_revoke':
      return confirm('以 cosmetic_unrevoke 恢復；封存的檔案會複製回 CDN，玩家擁有的道具不受影響');
    case 'cosmetic_unrevoke':
      return confirm('以 cosmetic_revoke 再次下架');
    case 'iap_tester_add':
      return confirm('以 iap_tester_remove 立即移除，不需核准；之後這個帳號的 Sandbox 購買會被保留待查');
    default:
      return { blocked: `${action} 不需要核准，不走單人確認` };
  }
}

/** The remaining budget check: the cost of this request on top of what was handed out or is waiting. */
export function budgetProblem(used: SoloCost, cost: SoloCost): string | null {
  if (used.coins + cost.coins > SOLO_LIMITS.coinsPerDay)
    return `24 小時內單人發出的金幣會超過 ${SOLO_LIMITS.coinsPerDay}（已用或待確認 ${used.coins}，這次 ${cost.coins}）`;
  if (used.credits + cost.credits > SOLO_LIMITS.creditsPerDay)
    return `24 小時內單人發出的遊玩次數會超過 ${SOLO_LIMITS.creditsPerDay}（已用或待確認 ${used.credits}，這次 ${cost.credits}）`;
  if (used.gems + cost.gems > SOLO_LIMITS.gemsPerDay)
    return `24 小時內單人發出的汪鑽會超過 ${SOLO_LIMITS.gemsPerDay}（已用或待確認 ${used.gems}，這次 ${cost.gems}）`;
  if (used.broadcasts + cost.broadcasts > SOLO_LIMITS.broadcastRewardsPerDay)
    return `24 小時內最多 ${SOLO_LIMITS.broadcastRewardsPerDay} 封全體獎勵信`;
  return null;
}

/** The time-locked plan for a reward mail over the daily limits; null when it cannot take that path either. */
export function largeGrantPlan(
  p: AdminActionReq['params'],
): { tier: 'TIMELOCK'; cooldownMinutes: number; cost: SoloCost; undo: string } | { blocked: string } {
  const coins = n(p, 'coins');
  const credits = n(p, 'credits');
  const gems = n(p, 'gems');
  if (coins === 0 && credits === 0 && gems === 0) return { blocked: '沒有附件的信不是大額發放' };
  if (coins > LARGE_GRANT.perPlayerCoins || credits > LARGE_GRANT.perPlayerCredits || gems > LARGE_GRANT.perPlayerGems)
    return {
      blocked: `大額發放每人上限為 ${LARGE_GRANT.perPlayerCoins} 金幣、${LARGE_GRANT.perPlayerCredits} 次遊玩次數、${LARGE_GRANT.perPlayerGems} 汪鑽`,
    };
  return {
    tier: 'TIMELOCK',
    cooldownMinutes: LARGE_GRANT.cooldownHours * 60,
    cost: none, // has its own caps (totalProblem), outside the daily budget
    undo: '確認前可隨時取消；發出後以 mail_cancel 撤回未領取的部分，已領取的用 grant_clawback 回收未使用的部分',
  };
}

/** The whole-payout caps of a large grant, for a given number of players. */
export function totalProblem(players: number, coins: number, credits: number, gems = 0): string | null {
  if (players < 1) return '名單裡沒有符合資格的玩家';
  if (players * coins > LARGE_GRANT.totalCoins)
    return `這次總共會發出 ${players * coins} 金幣，超過大額發放的總量上限 ${LARGE_GRANT.totalCoins}`;
  if (players * credits > LARGE_GRANT.totalCredits)
    return `這次總共會發出 ${players * credits} 次遊玩次數，超過大額發放的總量上限 ${LARGE_GRANT.totalCredits}`;
  if (players * gems > LARGE_GRANT.totalGems)
    return `這次總共會發出 ${players * gems} 汪鑽，超過大額發放的總量上限 ${LARGE_GRANT.totalGems}`;
  return null;
}

/** A TOTP re-authentication the CMS reported, fresh enough to count. Throws ApiError otherwise. */
export function reauthProblem(reauth: ConfirmInput['reauth'], now: number, what: string): void {
  const at = reauth ? Date.parse(reauth.at) : NaN;
  if (!reauth || reauth.method !== 'TOTP' || !Number.isFinite(at))
    throw new ApiError('FORBIDDEN', `${what} needs re-authentication (TOTP) in the CMS`);
  if (at > now + 60_000 || now - at > SOLO_LIMITS.reauthMaxAgeSeconds * 1000)
    throw new ApiError('FORBIDDEN', 're-authentication is too old; enter a new code');
}

/** Six characters the Owner types to confirm: read from the preview, so confirming means having opened it. */
export const confirmPhrase = (requestId: string) => requestId.replace(/-/g, '').slice(0, 6).toUpperCase();

export interface ConfirmInput {
  phrase?: string | undefined;
  reauth?: { method: 'TOTP'; at: string } | undefined;
}

/** Checks on a confirmation, given the stored request. Throws ApiError; returns nothing when it may run. */
export function confirmProblem(
  r: { solo_tier: SoloTier; confirm_phrase: string; not_before: Date | null },
  input: ConfirmInput,
  now: number,
): void {
  if ((input.phrase ?? '').trim().toUpperCase() !== r.confirm_phrase)
    throw new ApiError('VALIDATION_FAILED', 'confirmation phrase does not match the preview');
  if (r.not_before && now < r.not_before.getTime())
    throw new ApiError(
      'INVALID_STATE',
      `cooldown: this action can be confirmed from ${r.not_before.toISOString()}; cancel it if you changed your mind`,
    );
  if (r.solo_tier === 'PROTECTED' || r.solo_tier === 'TIMELOCK') reauthProblem(input.reauth, now, 'this action');
}
