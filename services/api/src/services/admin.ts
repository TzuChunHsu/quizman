/**
 * Back-office actions (plan §06 後台, §10, T08-03/04). The CMS never writes game tables: it calls this API with a
 * service-signed request. Every action is: request (reason ≥5 chars, idempotency key) → approvals (approver ≠ requester,
 * role checked against ops.staff) → single execution → audit row. Amount limits are enforced server-side.
 * 汪鑽 (gems) are granted only by gem_compensation (V8, migration 0053), under the same budgets, approvals and clawback
 * as coins; nothing here sells or refunds paid gems. A mistaken grant can be clawed back (grant_clawback,
 * clawback.ts): TOTP, a cooldown and a preview, unspent free value only.
 */
import { recordAdminReset } from './nickname';
import type { Sql, TxSql } from '@ka/db';
import { randomCode, type Rng } from '@ka/game-engine';
import { ApiError, uuid, type AdminActionReq } from '@ka/shared';
import { isUuid, newId } from '../lib/ids';
import { setExclusion, type ExclusionReason } from './analytics';
import { forceEndLock } from './activity-lock';
import { clearConfigCache, loadActiveConfig } from './config-provider';
import { ensureCreditState, grantCredits, policyFrom, refundEntry } from './credits';
import { clawbackFacts, executeClawback, migrationMissing } from './clawback';
import { eligibleAt, executeCancel, executePublish, mailApprovals, publishFacts } from './mail';
import { activateFacts, executeActivate, executeStatus, redeemApprovals } from './redemption';
import * as referral from './referral';
import { restoreAnnouncement, withdrawAnnouncement } from './announcements';
import { executeRevocation, revocationFacts } from './cosmetic-revoke';
import { setSandboxTester } from './iap-testers';
import { clearTopicCache } from './topics';
import { credit, ensureWallets } from './wallet';
import {
  budgetProblem,
  confirmPhrase,
  confirmProblem,
  LARGE_GRANT,
  isCompensation,
  largeGrantPlan,
  OVER_BUDGET,
  overBudgetProblem,
  reauthProblem,
  soloPlan,
  SOLO_LIMITS,
  totalProblem,
  type ConfirmInput,
  type OperatingMode,
  type SoloCost,
  type SoloTier,
} from './owner-mode';

export type StaffRole = 'OWNER' | 'OPS' | 'SUPPORT' | 'CONTENT';
const RANK: Record<StaffRole, number> = { CONTENT: 1, SUPPORT: 1, OPS: 2, OWNER: 3 };

interface Policy {
  roles: StaffRole[];
  approvals: (params: AdminActionReq['params']) => number; // throws if over the hard limit
  /** When set, the request's params are replaced by facts the server reads itself (what approvers approve). */
  facts?: (tx: TxSql, targetId: string, now: number) => Promise<AdminActionReq['params']>;
  /** TOTP in the CMS when the request is made, in both modes */
  reauthOnRequest?: boolean;
  /** minutes between the request and the earliest execution, in both modes */
  cooldownMinutes?: number;
}

const mailTarget = (t: string) => {
  if (!uuid.safeParse(t).success) throw new ApiError('VALIDATION_FAILED', 'targetId must be a mail campaign id');
  return t;
};

const redeemTarget = (t: string) => {
  if (!uuid.safeParse(t).success) throw new ApiError('VALIDATION_FAILED', 'targetId must be a redeem campaign id');
  return t;
};

const uuidTarget = (t: string, what: string) => {
  if (!uuid.safeParse(t).success) throw new ApiError('VALIDATION_FAILED', `targetId must be a ${what} id`);
  return t;
};

const num = (p: AdminActionReq['params'], k: string, min: number, max: number): number => {
  const v = p[k];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
    throw new ApiError('VALIDATION_FAILED', `${k} must be an integer in [${min}, ${max}]`);
  return v;
};

export const ADMIN_POLICIES: Record<AdminActionReq['action'], Policy> = {
  nickname_reset: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 },
  entry_refund: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 },
  credit_compensation: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: (p) => (num(p, 'amount', 1, 20) <= 3 ? 0 : 1) },
  coin_compensation: {
    roles: ['SUPPORT', 'OPS', 'OWNER'],
    approvals: (p) => (num(p, 'amount', 1, 5000) <= 500 ? 1 : 2),
  },
  // V8: 汪鑽 are the paid currency, so even a small grant needs a second person in MULTI_APPROVER
  gem_compensation: {
    roles: ['OPS', 'OWNER'],
    approvals: (p) => (num(p, 'amount', 1, 1000) <= 100 ? 1 : 2),
  },
  ban: { roles: ['OPS', 'OWNER'], approvals: (p) => (num(p, 'days', 1, 3650), 1) },
  unban: { roles: ['OPS', 'OWNER'], approvals: () => 1 },
  disable_topic_tier: { roles: ['CONTENT', 'OPS', 'OWNER'], approvals: () => 0 }, // closing is always safe
  set_flag: { roles: ['OPS', 'OWNER'], approvals: (p) => (num(p, 'ttlMinutes', 1, 1440), p.enabled === true ? 1 : 0) }, // disabling is a safe kill switch
  // official mailbox: amounts, audience and draft revision come from the stored draft, never from the CMS form
  mail_publish: {
    roles: ['SUPPORT', 'OPS', 'OWNER'],
    approvals: mailApprovals,
    facts: (sql, t) => publishFacts(sql, mailTarget(t)),
  },
  mail_cancel: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 }, // withdrawing mail is a safe kill switch
  // analytics: leave a test account, a cheater or a voided run out of every metric (or take it back); a second
  // person confirms because it changes reported numbers. Nothing in the game or the economy changes.
  analytics_exclude: { roles: ['OPS', 'OWNER'], approvals: () => 1 },
  analytics_include: { roles: ['OPS', 'OWNER'], approvals: () => 1 },
  // take back the unspent free value of one mistaken grant (targetId = that grant's admin request); the facts are a
  // dry run of the clawback, so approvers see exactly who loses how much
  grant_clawback: {
    roles: ['OPS', 'OWNER'],
    approvals: () => 2,
    facts: (tx, t, now) => clawbackFacts(tx, t, now),
    reauthOnRequest: true,
    cooldownMinutes: SOLO_LIMITS.clawbackCooldownMinutes,
  },
  // custom redemption: what runs is what the server read from the draft (revision, rewards, limits, budget, codes);
  // stopping is always safe, starting again needs a second person
  redeem_activate: {
    roles: ['OPS', 'OWNER'],
    approvals: redeemApprovals,
    facts: (sql, t) => activateFacts(sql, redeemTarget(t)),
  },
  redeem_pause: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 },
  redeem_resume: { roles: ['OPS', 'OWNER'], approvals: () => 1 },
  redeem_cancel: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 },
  // announcements: hiding a published notice everywhere (even after a rollback) is a safe kill switch; showing it
  // again needs a second person
  announcement_withdraw: { roles: ['SUPPORT', 'CONTENT', 'OPS', 'OWNER'], approvals: () => 0 },
  announcement_restore: { roles: ['CONTENT', 'OPS', 'OWNER'], approvals: () => 1 },
  // cosmetic art for a rights complaint (ASSET-13, cosmetic-revoke.ts): the Owner alone may ask, at confirmation
  // level; the facts are what the confirmation shows (items, owners, equipped, shared files). Ownership never changes.
  cosmetic_revoke: {
    roles: ['OWNER'],
    approvals: () => 1,
    facts: (tx, t) => revocationFacts(tx, 'cosmetic_revoke', t),
  },
  cosmetic_unrevoke: {
    roles: ['OWNER'],
    approvals: () => 1,
    facts: (tx, t) => revocationFacts(tx, 'cosmetic_unrevoke', t),
  },
  // Sandbox testers (IAP-03, iap-testers.ts): the Owner alone decides whose Sandbox purchases are granted in a
  // Production deployment; adding is at confirmation level, removing is a safe kill switch (Sandbox purchases are held)
  iap_tester_add: { roles: ['OWNER'], approvals: () => 1 },
  iap_tester_remove: { roles: ['OWNER'], approvals: () => 0 },
  // referral campaign 好友集結大作戰 (referral.ts): what runs is the stored draft and the reward mails it names, read by
  // the server; suspending and ending are safe kill switches, resuming and paying a reviewed case need a second person
  referral_activate: {
    roles: ['OPS', 'OWNER'],
    approvals: () => 2,
    facts: (tx, t, now) => referral.activationFacts(tx, uuidTarget(t, 'referral campaign'), now),
  },
  referral_suspend: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 },
  referral_resume: { roles: ['OPS', 'OWNER'], approvals: () => 1 },
  referral_end: { roles: ['OPS', 'OWNER'], approvals: () => 0 },
  referral_review_approve: {
    roles: ['OPS', 'OWNER'],
    approvals: () => 1,
    facts: (tx, t) => referral.reviewFacts(tx, uuidTarget(t, 'review case')),
  },
  referral_review_reject: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 },
};

async function staffRole(sql: Sql | TxSql, userId: string): Promise<StaffRole> {
  const [s] = await sql<
    { role: StaffRole; active: boolean }[]
  >`SELECT role, active FROM ops.staff WHERE user_id = ${userId}`;
  if (!s || !s.active) throw new ApiError('FORBIDDEN', 'not an active staff member');
  return s.role;
}

async function audit(
  tx: TxSql,
  actor: string,
  role: string,
  action: string,
  target: string,
  detail: Record<string, unknown>,
  requestId: string,
) {
  await tx`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id) VALUES (${actor}, ${role}, ${action}, ${target}, ${tx.json(detail as never)}, ${requestId})`;
}

export interface AdminCtx {
  now: number;
  rng: Rng;
  /** OPERATING_MODE of this deployment; MULTI_APPROVER when not given */
  mode?: OperatingMode;
}

export async function requestAction(sql: Sql, req: AdminActionReq, ctx: AdminCtx) {
  const role = await staffRole(sql, req.requestedBy);
  const mode = ctx.mode ?? 'MULTI_APPROVER';
  const policy = ADMIN_POLICIES[req.action];
  if (!policy.roles.includes(role)) throw new ApiError('FORBIDDEN', `${role} cannot request ${req.action}`);
  return sql.begin(async (tx) => {
    const [prior] = await tx<
      { request_id: string; action: string; target_id: string; status: string; result: unknown }[]
    >`
      SELECT request_id, action, target_id, status, result FROM ops.admin_action_requests WHERE idempotency_key = ${req.idempotencyKey}`;
    if (prior) {
      if (prior.action !== req.action || prior.target_id !== req.targetId)
        throw new ApiError('IDEMPOTENCY_CONFLICT', 'idempotency key reused for a different action');
      return { requestId: prior.request_id, status: prior.status, result: prior.result, replayed: true };
    }
    if (policy.reauthOnRequest) reauthProblem(req.reauth, ctx.now, req.action);
    // after the replay check: a replayed publish must not fail because its campaign is no longer a draft
    const params = policy.facts ? await policy.facts(tx, req.targetId, ctx.now) : req.params;
    const required = policy.approvals(params);
    const requestId = newId();
    // Single-owner path: only the OWNER, only for actions that would need approvals, and only inside the budget.
    let soloUnavailable: string | null = null;
    if (mode === 'SINGLE_OWNER' && role === 'OWNER' && required > 0) {
      const solo = await soloRequest(tx, req, params, requestId, required, ctx.now);
      if ('unavailable' in solo) soloUnavailable = solo.unavailable ?? null;
      else return solo;
    }
    const notBefore = policy.cooldownMinutes ? new Date(ctx.now + policy.cooldownMinutes * 60_000) : null;
    await tx`
      INSERT INTO ops.admin_action_requests (request_id, action, target_id, params, reason, requested_by, requested_role, idempotency_key, required_approvals, status, operating_mode, not_before)
      VALUES (${requestId}, ${req.action}, ${req.targetId}, ${tx.json(params)}, ${req.reason}, ${req.requestedBy}, ${role}, ${req.idempotencyKey}, ${required}, 'PENDING', ${mode}, ${notBefore})`;
    await audit(
      tx,
      req.requestedBy,
      role,
      `request:${req.action}`,
      req.targetId,
      {
        reason: req.reason,
        params,
        required,
        ...(req.reauth ? { reauth: req.reauth.method, reauthAt: req.reauth.at } : {}),
        ...(notBefore ? { notBefore: notBefore.toISOString() } : {}),
      },
      requestId,
    );
    if (required === 0) {
      const result = await execute(tx, requestId, ctx);
      return { requestId, status: 'EXECUTED', result, replayed: false };
    }
    // over the single-owner budget: an ordinary request that needs another approver, and the reason why
    const shown = {
      ...(soloUnavailable ? { soloUnavailable } : {}),
      // a clawback's approvers see the dry run they approve and when they may approve it
      ...(policy.cooldownMinutes ? { preview: params, notBefore: notBefore?.toISOString() } : {}),
    };
    return { requestId, status: 'PENDING', result: Object.keys(shown).length ? shown : null, replayed: false };
  });
}

// ------------------------------------------------------------------------------------------------ single owner
const BUDGET_STATUSES = ['EXECUTED', 'AWAITING_CONFIRMATION'];

/** What single-owner actions handed out in the last 24 hours, plus what is waiting for confirmation. */
async function soloUsed(tx: TxSql, now: number, except?: string): Promise<SoloCost> {
  const rows = await tx<{ action: AdminActionReq['action']; params: AdminActionReq['params'] }[]>`
    SELECT action, params FROM ops.admin_action_requests
    WHERE solo_tier IS NOT NULL AND solo_tier <> 'TIMELOCK' AND status = ANY(${BUDGET_STATUSES})
      AND (status <> 'EXECUTED' OR executed_at > ${new Date(now - 86_400_000)})
      AND (status <> 'AWAITING_CONFIRMATION' OR confirm_by > ${new Date(now)})
      AND request_id::text <> ${except ?? ''}`;
  const used = { coins: 0, credits: 0, gems: 0, broadcasts: 0 };
  for (const r of rows) {
    const plan = soloPlan(r.action, r.params);
    if ('blocked' in plan) continue;
    used.coins += plan.cost.coins;
    used.credits += plan.cost.credits;
    used.gems += plan.cost.gems;
    used.broadcasts += plan.cost.broadcasts;
  }
  return used;
}

/** Everything single-owner compensation and mail handed out in 24 hours, including over-budget compensation. */
async function soloUsedAll(tx: TxSql, now: number, except?: string): Promise<SoloCost> {
  const used = await soloUsed(tx, now, except);
  const rows = await tx<{ action: AdminActionReq['action']; params: AdminActionReq['params'] }[]>`
    SELECT action, params FROM ops.admin_action_requests
    WHERE solo_tier = 'TIMELOCK' AND action IN ('coin_compensation', 'credit_compensation', 'gem_compensation')
      AND status = ANY(${BUDGET_STATUSES})
      AND (status <> 'EXECUTED' OR executed_at > ${new Date(now - 86_400_000)})
      AND (status <> 'AWAITING_CONFIRMATION' OR confirm_by > ${new Date(now)})
      AND request_id::text <> ${except ?? ''}`;
  for (const r of rows) {
    const plan = soloPlan(r.action, r.params);
    if ('blocked' in plan) continue;
    used.coins += plan.cost.coins;
    used.credits += plan.cost.credits;
    used.gems += plan.cost.gems;
  }
  return used;
}

/** Server-read facts the Owner confirms: who or what is affected, by how much, and how to undo it. */
async function buildPreview(
  tx: TxSql,
  req: AdminActionReq,
  params: AdminActionReq['params'],
  plan: { tier: SoloTier; cost: SoloCost; undo: string },
  used: SoloCost,
): Promise<Record<string, unknown>> {
  const base = {
    action: req.action,
    target: req.targetId,
    reason: req.reason,
    params,
    undo: plan.undo,
    budget: {
      coinsAfter: used.coins + plan.cost.coins,
      coinsLimit: SOLO_LIMITS.coinsPerDay,
      creditsAfter: used.credits + plan.cost.credits,
      creditsLimit: SOLO_LIMITS.creditsPerDay,
      broadcastsAfter: used.broadcasts + plan.cost.broadcasts,
      broadcastsLimit: SOLO_LIMITS.broadcastRewardsPerDay,
    },
  };
  if (['ban', 'unban', 'coin_compensation', 'credit_compensation', 'gem_compensation'].includes(req.action)) {
    const [u] = await tx<
      { nickname: string; is_guest: boolean; banned_until: Date | null; coins: string | null; gems: string | null }[]
    >`
      SELECT p.nickname, p.is_guest, p.banned_until,
             (SELECT balance::text FROM economy.wallets w WHERE w.user_id = p.user_id AND w.currency = 'coins') AS coins,
             (SELECT balance::text FROM economy.wallets w WHERE w.user_id = p.user_id AND w.currency = 'gems') AS gems
      FROM game.profiles p WHERE p.user_id = ${isUuid(req.targetId) ? req.targetId : null}::uuid AND p.deleted_at IS NULL`;
    if (!u) throw new ApiError('NOT_FOUND', 'player not found');
    return {
      ...base,
      player: {
        nickname: u.nickname,
        guest: u.is_guest,
        bannedUntil: u.banned_until?.toISOString() ?? null,
        coins: Number(u.coins ?? 0),
        gems: Number(u.gems ?? 0),
      },
    };
  }
  if (req.action === 'mail_publish') {
    const [m] = await tx<{ kind: string; title: string }[]>`
      SELECT kind, title FROM game.mail_campaigns WHERE campaign_id::text = ${req.targetId}`;
    const reach =
      params.audience === 'COHORT'
        ? (await eligibleAt(tx, req.targetId, new Date('9999-12-31T00:00:00Z'))).players // everyone in the cohort today
        : ['ALL_REGISTERED', 'ALL_PLAYERS'].includes(String(params.audience))
          ? ((
              await tx<{ n: number }[]>`
            SELECT count(*)::int AS n FROM game.profiles
            WHERE deleted_at IS NULL AND (${params.audience === 'ALL_PLAYERS'} OR NOT is_guest)`
            )[0]?.n ?? 0)
          : Number(params.recipients ?? 0);
    return { ...base, mail: { kind: m?.kind, title: m?.title, audience: params.audience, playersNow: reach } };
  }
  return base;
}

/** A large payout (TIMELOCK) that is open or was executed in the last LARGE_GRANT.everyDays days, other than this one. */
async function recentLargeGrant(tx: TxSql, now: number, except?: string): Promise<string | null> {
  const [r] = await tx<{ request_id: string }[]>`
    SELECT request_id FROM ops.admin_action_requests
    WHERE solo_tier = 'TIMELOCK' AND request_id::text <> ${except ?? ''}
      AND ((status = 'AWAITING_CONFIRMATION' AND confirm_by > ${new Date(now)})
           OR (status = 'EXECUTED' AND executed_at > ${new Date(now - LARGE_GRANT.everyDays * 86_400_000)}))
    LIMIT 1`;
  return r?.request_id ?? null;
}

/**
 * The time-locked path for a reward mail over the single-owner limits (Owner decision 2026-12-11): TOTP now and at
 * confirmation, a 24-hour cooldown, one in any 7 days, per-player and whole-payout caps. The audience is counted now,
 * at a fixed cutoff, and that count becomes the payout's hard cap, so the preview's totals are the most that can go out.
 */
async function largeGrant(tx: TxSql, req: AdminActionReq, params: AdminActionReq['params'], now: number) {
  const plan = largeGrantPlan(params);
  if ('blocked' in plan) return { unavailable: plan.blocked };
  // without a code it is not on offer (a normal request); with a code that does not hold, the request is refused
  if (!req.reauth) return { unavailable: '大額發放要在提出時輸入驗證器 App 的驗證碼（TOTP）' };
  reauthProblem(req.reauth, now, 'a large payout');
  const open = await recentLargeGrant(tx, now);
  if (open) return { unavailable: `${LARGE_GRANT.everyDays} 天內最多一次大額發放（${open}）` };
  const [c] = await tx<{ audience_cutoff: Date | null }[]>`
    SELECT audience_cutoff FROM game.mail_campaigns WHERE campaign_id = ${req.targetId}::uuid`;
  const cutoff = c?.audience_cutoff ?? new Date(now);
  const { players, sample } = await eligibleAt(tx, req.targetId, cutoff);
  const coins = Number(params.coins ?? 0);
  const credits = Number(params.credits ?? 0);
  const over = totalProblem(players, coins, credits, Number(params.gems ?? 0));
  if (over) return { unavailable: over };
  return {
    plan,
    params: { ...params, cutoff: cutoff.toISOString(), maxClaims: players },
    preview: {
      audience: params.audience,
      cutoff: cutoff.toISOString(),
      players,
      samplePlayers: sample,
      perPlayer: { coins, credits },
      total: { coins: players * coins, credits: players * credits },
      caps: {
        perPlayerCoins: LARGE_GRANT.perPlayerCoins,
        perPlayerCredits: LARGE_GRANT.perPlayerCredits,
        totalCoins: LARGE_GRANT.totalCoins,
        totalCredits: LARGE_GRANT.totalCredits,
      },
      cooldownHours: LARGE_GRANT.cooldownHours,
      oncePerDays: LARGE_GRANT.everyDays,
    },
  };
}

async function soloRequest(
  tx: TxSql,
  req: AdminActionReq,
  params: AdminActionReq['params'], // replaced for a large payout: cutoff and player cap added
  requestId: string,
  required: number,
  now: number,
) {
  const first = soloPlan(req.action, params);
  if ('blocked' in first && !first.largeGrant) return { unavailable: first.blocked }; // a normal request for another approver
  const used = await soloUsed(tx, now);
  let plan: { tier: SoloTier; cooldownMinutes: number; cost: SoloCost; undo: string };
  let large: Awaited<ReturnType<typeof largeGrant>> | null = null;
  const over = 'blocked' in first ? first.blocked : budgetProblem(used, first.cost);
  let overBudget = false;
  if (over && isCompensation(req.action) && !('blocked' in first)) {
    // V7 §3: compensation over the budget is a high-risk single-owner path, never a second admin
    if (!req.reauth) return { unavailable: `${over}；超額補償要在提出時輸入驗證器 App 的驗證碼（TOTP）` };
    reauthProblem(req.reauth, now, 'an over-budget compensation');
    const ceiling = overBudgetProblem(await soloUsedAll(tx, now), first.cost);
    if (ceiling) return { unavailable: `${over}；${ceiling}` };
    plan = { ...first, tier: 'TIMELOCK', cooldownMinutes: OVER_BUDGET.lockMinutes };
    overBudget = true;
  } else if (over) {
    // a reward mail over the daily limits (to everyone or to a list) may still go out alone under the time lock
    if (req.action !== 'mail_publish' || !(Number(params.coins ?? 0) > 0 || Number(params.credits ?? 0) > 0))
      return { unavailable: over };
    large = await largeGrant(tx, req, params, now);
    if ('unavailable' in large) return { unavailable: `${over}；大額發放也不可用：${large.unavailable}` };
    plan = large.plan;
    params = large.params;
  } else plan = first as typeof plan;
  // the same value-handing action twice in a row is almost always a double click or a retry with a new key
  const [dup] = await tx<{ request_id: string }[]>`
    SELECT request_id FROM ops.admin_action_requests
    WHERE action = ${req.action} AND target_id = ${req.targetId} AND params = ${tx.json(params)}
      AND (status IN ('PENDING', 'AWAITING_CONFIRMATION')
           OR (status = 'EXECUTED' AND executed_at > ${new Date(now - SOLO_LIMITS.duplicateWindowMinutes * 60_000)}))
    LIMIT 1`;
  if (dup) throw new ApiError('CONFLICT', `the same action is already open or was just done (${dup.request_id})`);
  const preview = await buildPreview(tx, req, params, plan, used);
  if (large) preview.largeGrant = large.preview;
  if (overBudget)
    preview.overBudget = {
      reason: over,
      lockMinutes: OVER_BUDGET.lockMinutes,
      ceiling: {
        coins: SOLO_LIMITS.coinsPerDay + OVER_BUDGET.coinsPerDay,
        credits: SOLO_LIMITS.creditsPerDay + OVER_BUDGET.creditsPerDay,
      },
    };
  const phrase = confirmPhrase(requestId);
  const notBefore = new Date(now + plan.cooldownMinutes * 60_000);
  const confirmBy = new Date(
    large
      ? notBefore.getTime() + LARGE_GRANT.confirmWindowHours * 3_600_000
      : now + SOLO_LIMITS.confirmWindowHours * 3_600_000,
  );
  try {
    await tx`
      INSERT INTO ops.admin_action_requests (request_id, action, target_id, params, reason, requested_by, requested_role, idempotency_key,
        required_approvals, status, operating_mode, solo_tier, preview, confirm_phrase, not_before, confirm_by)
      VALUES (${requestId}, ${req.action}, ${req.targetId}, ${tx.json(params)}, ${req.reason}, ${req.requestedBy}, 'OWNER', ${req.idempotencyKey},
        ${required}, 'AWAITING_CONFIRMATION', 'SINGLE_OWNER', ${plan.tier}, ${tx.json(preview as never)}, ${phrase}, ${notBefore}, ${confirmBy})`;
  } catch (e) {
    if (large) migrationMissing(e); // TIMELOCK needs migration 0026
    throw e;
  }
  await audit(
    tx,
    req.requestedBy,
    'OWNER',
    `request:${req.action}`,
    req.targetId,
    {
      reason: req.reason,
      params,
      required,
      soloTier: plan.tier,
      notBefore: notBefore.toISOString(),
      ...(req.reauth ? { reauth: req.reauth.method, reauthAt: req.reauth.at } : {}),
    },
    requestId,
  );
  return {
    requestId,
    status: 'AWAITING_CONFIRMATION',
    result: {
      preview,
      confirmPhrase: phrase,
      tier: plan.tier,
      notBefore: notBefore.toISOString(),
      confirmBy: confirmBy.toISOString(),
    },
    replayed: false,
  };
}

/**
 * The Owner's own confirmation or cancellation of a request. CONFIRM is single-owner mode only and only for the
 * requester; CANCEL works in both modes for the requester or any OWNER, for a request that has not run yet.
 */
export async function ownerDecision(
  sql: Sql,
  requestId: string,
  owner: string,
  decision: 'CONFIRM' | 'CANCEL',
  input: ConfirmInput,
  ctx: AdminCtx,
) {
  const role = await staffRole(sql, owner);
  const mode = ctx.mode ?? 'MULTI_APPROVER';
  return sql.begin(async (tx) => {
    const [r] = await tx<
      {
        requested_by: string;
        status: string;
        action: string;
        target_id: string;
        solo_tier: SoloTier | null;
        confirm_phrase: string | null;
        not_before: Date | null;
        confirm_by: Date | null;
      }[]
    >`
      SELECT requested_by, status, action, target_id, solo_tier, confirm_phrase, not_before, confirm_by
      FROM ops.admin_action_requests WHERE request_id = ${requestId} FOR UPDATE`;
    if (!r) throw new ApiError('NOT_FOUND', 'request not found');
    if (!['PENDING', 'AWAITING_CONFIRMATION'].includes(r.status))
      throw new ApiError('INVALID_STATE', `request is ${r.status}`);
    const close = async (status: string, detail: Record<string, unknown>) => {
      await tx`UPDATE ops.admin_action_requests SET status = ${status}, closed_at = ${new Date(ctx.now)} WHERE request_id = ${requestId}`;
      await audit(tx, owner, role, `${status.toLowerCase()}:${r.action}`, r.target_id, detail, requestId);
      return { requestId, status, result: null };
    };
    if (decision === 'CANCEL') {
      if (r.requested_by !== owner && role !== 'OWNER')
        throw new ApiError('FORBIDDEN', 'only the requester or an OWNER may cancel');
      await tx`INSERT INTO ops.owner_confirmations (request_id, owner, decision) VALUES (${requestId}, ${owner}, 'CANCEL')`;
      return close('CANCELLED', {});
    }
    if (mode !== 'SINGLE_OWNER') throw new ApiError('FORBIDDEN', 'single-owner confirmation is off (MULTI_APPROVER)');
    if (role !== 'OWNER' || r.requested_by !== owner)
      throw new ApiError('FORBIDDEN', 'only the OWNER who made the request may confirm it alone');
    if (r.status !== 'AWAITING_CONFIRMATION' || !r.solo_tier || !r.confirm_phrase || !r.confirm_by)
      throw new ApiError('INVALID_STATE', 'this request waits for another approver, not for a confirmation');
    if (ctx.now > r.confirm_by.getTime()) return close('EXPIRED', { confirmBy: r.confirm_by.toISOString() });
    confirmProblem(
      { solo_tier: r.solo_tier, confirm_phrase: r.confirm_phrase, not_before: r.not_before },
      input,
      ctx.now,
    );
    // the budget again, without this request: two requests made side by side cannot both pass
    const [row] = await tx<{ action: AdminActionReq['action']; params: AdminActionReq['params'] }[]>`
      SELECT action, params FROM ops.admin_action_requests WHERE request_id = ${requestId}`;
    if (r.solo_tier === 'TIMELOCK' && isCompensation(row!.action)) {
      // over-budget compensation: the ceiling again, without this request
      const plan = soloPlan(row!.action, row!.params);
      if ('blocked' in plan) throw new ApiError('INVALID_STATE', plan.blocked);
      const ceiling = overBudgetProblem(await soloUsedAll(tx, ctx.now, requestId), plan.cost);
      if (ceiling) throw new ApiError('DAILY_LIMIT', ceiling);
    } else if (r.solo_tier === 'TIMELOCK') {
      // its own caps instead of the daily budget, checked again: nothing may have slipped in during the cooldown
      const plan = largeGrantPlan(row!.params);
      if ('blocked' in plan) throw new ApiError('INVALID_STATE', plan.blocked);
      const open = await recentLargeGrant(tx, ctx.now, requestId);
      if (open) throw new ApiError('DAILY_LIMIT', `${LARGE_GRANT.everyDays} 天內最多一次大額發放（${open}）`);
      const over = totalProblem(
        Number(row!.params.maxClaims ?? 0),
        Number(row!.params.coins ?? 0),
        Number(row!.params.credits ?? 0),
        Number(row!.params.gems ?? 0),
      );
      if (over) throw new ApiError('DAILY_LIMIT', over);
    } else {
      const plan = soloPlan(row!.action, row!.params);
      if ('blocked' in plan) throw new ApiError('INVALID_STATE', plan.blocked);
      const over = budgetProblem(await soloUsed(tx, ctx.now, requestId), plan.cost);
      if (over) throw new ApiError('DAILY_LIMIT', over);
    }
    await tx`
      INSERT INTO ops.owner_confirmations (request_id, owner, decision, reauth_method, reauth_at, phrase)
      VALUES (${requestId}, ${owner}, 'CONFIRM', ${input.reauth?.method ?? null}, ${input.reauth ? new Date(input.reauth.at) : null}, ${r.confirm_phrase})`;
    await audit(
      tx,
      owner,
      role,
      `owner_confirm:${r.action}`,
      r.target_id,
      { tier: r.solo_tier, reauth: input.reauth?.method ?? null },
      requestId,
    );
    const result = await execute(tx, requestId, ctx);
    return { requestId, status: 'EXECUTED', result };
  });
}

export async function approveAction(
  sql: Sql,
  requestId: string,
  approver: string,
  decision: 'APPROVE' | 'REJECT',
  note: string | undefined,
  ctx: AdminCtx,
) {
  const role = await staffRole(sql, approver);
  if (RANK[role] < RANK.OPS) throw new ApiError('FORBIDDEN', 'only OPS/OWNER may approve');
  return sql.begin(async (tx) => {
    const [r] = await tx<
      {
        requested_by: string;
        status: string;
        required_approvals: number;
        action: string;
        target_id: string;
        not_before: Date | null;
      }[]
    >`
      SELECT requested_by, status, required_approvals, action, target_id, not_before FROM ops.admin_action_requests WHERE request_id = ${requestId} FOR UPDATE`;
    if (!r) throw new ApiError('NOT_FOUND', 'request not found');
    // a cooldown holds for approvers too (grant_clawback): time to notice a wrong target; rejecting is always allowed
    if (decision === 'APPROVE' && r.not_before && ctx.now < r.not_before.getTime())
      throw new ApiError('INVALID_STATE', `cooldown: this request can be approved from ${r.not_before.toISOString()}`);
    // a request waiting for the Owner's own confirmation may still be approved by someone else
    if (r.status !== 'PENDING' && r.status !== 'AWAITING_CONFIRMATION')
      throw new ApiError('INVALID_STATE', `request is ${r.status}`);
    if (r.requested_by === approver) throw new ApiError('FORBIDDEN', 'requester cannot approve their own action');
    const ins = await tx`INSERT INTO ops.action_approvals (request_id, approver, approver_role, decision, note)
                         VALUES (${requestId}, ${approver}, ${role}, ${decision}, ${note ?? null}) ON CONFLICT DO NOTHING RETURNING approver`;
    if (ins.length === 0) throw new ApiError('CONFLICT', 'already decided by this approver');
    await audit(
      tx,
      approver,
      role,
      `${decision.toLowerCase()}:${r.action}`,
      r.target_id,
      { note: note ?? null },
      requestId,
    );
    if (decision === 'REJECT') {
      await tx`UPDATE ops.admin_action_requests SET status = 'REJECTED' WHERE request_id = ${requestId}`;
      return { requestId, status: 'REJECTED', result: null };
    }
    const [{ n } = { n: 0 }] = await tx<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM ops.action_approvals WHERE request_id = ${requestId} AND decision = 'APPROVE'`;
    if (n < r.required_approvals) return { requestId, status: 'PENDING', result: null, approvals: n };
    const result = await execute(tx, requestId, ctx);
    return { requestId, status: 'EXECUTED', result };
  });
}

async function execute(tx: TxSql, requestId: string, ctx: { now: number; rng: Rng }): Promise<Record<string, unknown>> {
  const [r] = await tx<
    {
      action: AdminActionReq['action'];
      target_id: string;
      params: AdminActionReq['params'];
      reason: string;
      requested_by: string;
      requested_role: string;
    }[]
  >`
    SELECT action, target_id, params, reason, requested_by, requested_role FROM ops.admin_action_requests WHERE request_id = ${requestId} FOR UPDATE`;
  if (!r) throw new ApiError('NOT_FOUND', 'request not found');
  const { now } = ctx;
  const t = r.target_id;
  const p = r.params;
  let result: Record<string, unknown>;
  const needUser = async () => {
    const [u] = await tx<
      { is_guest: boolean }[]
    >`SELECT is_guest FROM game.profiles WHERE user_id = ${t}::uuid AND deleted_at IS NULL`;
    if (!u) throw new ApiError('NOT_FOUND', 'player not found');
    return u;
  };
  switch (r.action) {
    case 'ban': {
      await needUser();
      const until = new Date(now + num(p, 'days', 1, 3650) * 86_400_000);
      await tx`UPDATE game.profiles SET banned_until = ${until}, ban_reason = ${r.reason} WHERE user_id = ${t}::uuid`;
      await forceEndLock(tx, t, 'account banned', 'admin', now);
      result = { bannedUntil: until.toISOString() };
      break;
    }
    case 'unban':
      await needUser();
      await tx`UPDATE game.profiles SET banned_until = NULL, ban_reason = NULL WHERE user_id = ${t}::uuid`;
      result = { unbanned: true };
      break;
    case 'nickname_reset': {
      const nick = '玩家' + randomCode(ctx.rng, 5);
      const [profile] = await tx`
        UPDATE game.profiles SET nickname = ${nick}, nickname_free_change = true
        WHERE user_id = ${t}::uuid AND deleted_at IS NULL RETURNING user_id`;
      if (!profile) throw new ApiError('NOT_FOUND', 'player not found');
      await recordAdminReset(tx, t); // V7 §9: the player's next change is free
      result = { nickname: nick };
      break;
    }
    case 'credit_compensation': {
      // guests may receive compensation (guest policy rule 5); the two-person approval is the abuse check
      const u = await needUser();
      const cfg = (await loadActiveConfig(tx, now, { fresh: true })).config;
      if (u.is_guest) await ensureCreditState(tx, t, policyFrom(cfg), now);
      result = await grantCredits(
        tx,
        t,
        policyFrom(cfg),
        num(p, 'amount', 1, 20),
        { sourceType: 'COMPENSATION', sourceId: requestId, lotSource: 'COMPENSATION' },
        now,
      );
      break;
    }
    case 'coin_compensation': {
      await needUser();
      await ensureWallets(tx, t);
      const e = await credit(tx, t, 'coins', num(p, 'amount', 1, 5000), {
        sourceType: 'COMPENSATION',
        sourceId: requestId,
        transactionGroup: newId(),
      });
      result = { coinsAfter: e.balanceAfter };
      break;
    }
    case 'gem_compensation': {
      await needUser();
      await ensureWallets(tx, t);
      // incoming gems first repay any refund debt (wallet.credit), exactly like a purchase
      const e = await credit(tx, t, 'gems', num(p, 'amount', 1, 1000), {
        sourceType: 'COMPENSATION',
        sourceId: requestId,
        transactionGroup: newId(),
      });
      result = { gemsAfter: e.balanceAfter };
      break;
    }
    case 'entry_refund': {
      await needUser();
      const runId = String(p.runId ?? '');
      // the entry spend names its player and is kept with the ledgers; the run itself may be gone after retention
      const [run] = await tx<
        { user_id: string }[]
      >`SELECT user_id FROM economy.entry_spends WHERE run_id = ${runId}::uuid`;
      if (!run || run.user_id !== t) throw new ApiError('NOT_FOUND', 'run not found for this player');
      const cfg = (await loadActiveConfig(tx, now, { fresh: true })).config;
      const s = await refundEntry(tx, t, policyFrom(cfg), runId, `ADMIN:${requestId}`, now);
      result = { refunded: s !== null };
      break;
    }
    case 'disable_topic_tier': {
      const am = String(p.answerMode ?? '');
      const d = String(p.difficulty ?? '');
      if (!['MULTIPLE_CHOICE', 'TEXT_ENTRY'].includes(am) || !['EASY', 'NORMAL', 'HARD'].includes(d))
        throw new ApiError('VALIDATION_FAILED', 'answerMode/difficulty required');
      await tx`INSERT INTO content.disabled_topic_tiers (topic_id, answer_mode, difficulty, reason, disabled_by)
               VALUES (${t}::uuid, ${am}, ${d}, ${r.reason}, ${r.requested_by}) ON CONFLICT DO NOTHING`;
      clearTopicCache(); // the closed tier disappears from /v1/topics at once, not after the catalogue cache
      result = { disabled: { topicId: t, answerMode: am, difficulty: d } };
      break;
    }
    case 'set_flag': {
      const enabled = p.enabled === true;
      const expires = new Date(now + num(p, 'ttlMinutes', 1, 1440) * 60_000);
      await tx`INSERT INTO ops.runtime_flags (flag, enabled, reason, set_by, expires_at) VALUES (${t}, ${enabled}, ${r.reason}, ${r.requested_by}, ${expires})
               ON CONFLICT (flag) DO UPDATE SET enabled = EXCLUDED.enabled, reason = EXCLUDED.reason, set_by = EXCLUDED.set_by, expires_at = EXCLUDED.expires_at, updated_at = now()`;
      clearConfigCache();
      result = { flag: t, enabled, expiresAt: expires.toISOString() };
      break;
    }
    case 'mail_publish':
      result = await executePublish(tx, mailTarget(t), p, requestId, now);
      break;
    case 'mail_cancel':
      result = await executeCancel(tx, mailTarget(t), now);
      break;
    case 'grant_clawback':
      result = await executeClawback(tx, t, requestId, r.requested_by, now);
      break;
    case 'redeem_activate':
      result = await executeActivate(tx, redeemTarget(t), p, requestId, now);
      break;
    case 'redeem_pause':
      result = await executeStatus(tx, redeemTarget(t), 'PAUSED', now);
      break;
    case 'redeem_resume':
      result = await executeStatus(tx, redeemTarget(t), 'ACTIVE', now);
      break;
    case 'redeem_cancel':
      result = await executeStatus(tx, redeemTarget(t), 'CANCELLED', now);
      break;
    case 'referral_activate':
      result = await referral.executeActivate(tx, uuidTarget(t, 'referral campaign'), p, requestId, now);
      break;
    case 'referral_suspend':
      result = await referral.executeStatus(tx, uuidTarget(t, 'referral campaign'), 'SUSPENDED', now);
      break;
    case 'referral_resume':
      result = await referral.executeStatus(tx, uuidTarget(t, 'referral campaign'), 'ACTIVE', now);
      break;
    case 'referral_end':
      result = await referral.executeStatus(tx, uuidTarget(t, 'referral campaign'), 'ENDED', now);
      break;
    case 'referral_review_approve':
    case 'referral_review_reject':
      result = await referral.executeReview(
        tx,
        uuidTarget(t, 'review case'),
        r.action === 'referral_review_approve',
        r.requested_by,
        now,
      );
      break;
    case 'announcement_withdraw':
      result = await withdrawAnnouncement(tx, t, r.reason, r.requested_by, now);
      break;
    case 'announcement_restore':
      result = await restoreAnnouncement(tx, t, r.requested_by, now);
      break;
    case 'cosmetic_revoke':
    case 'cosmetic_unrevoke':
      result = await executeRevocation(tx, r.action, t, r.reason, r.requested_by);
      break;
    case 'iap_tester_add':
    case 'iap_tester_remove': {
      const u = await needUser();
      if (u.is_guest && r.action === 'iap_tester_add')
        throw new ApiError('VALIDATION_FAILED', 'a Sandbox tester must be a linked account');
      result = await setSandboxTester(tx, {
        userId: t,
        tester: r.action === 'iap_tester_add',
        note: r.reason,
        requestId,
      });
      break;
    }
    case 'analytics_exclude':
    case 'analytics_include': {
      const kind = p.kind === 'RUN' ? 'RUN' : p.kind === 'USER' ? 'USER' : null;
      if (!kind || !uuid.safeParse(t).success)
        throw new ApiError('VALIDATION_FAILED', 'params.kind USER|RUN and a uuid target');
      const reason = String(p.reason ?? 'OTHER');
      if (!['TEST_ACCOUNT', 'CHEATING', 'VOIDED', 'OTHER'].includes(reason))
        throw new ApiError('VALIDATION_FAILED', 'params.reason TEST_ACCOUNT|CHEATING|VOIDED|OTHER');
      result = await setExclusion(tx, {
        kind,
        target: t,
        exclude: r.action === 'analytics_exclude',
        reason: reason as ExclusionReason,
        note: r.reason,
        requestId,
      });
      break;
    }
  }
  await tx`UPDATE ops.admin_action_requests SET status = 'EXECUTED', result = ${tx.json(result as never)}, executed_at = ${new Date(now)} WHERE request_id = ${requestId}`;
  await audit(tx, r.requested_by, r.requested_role, `execute:${r.action}`, t, result, requestId);
  return result;
}
