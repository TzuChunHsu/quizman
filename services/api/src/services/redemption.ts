/**
 * Custom redemption codes (ADR 0027, docs/REDEMPTION.md, migration 0048).
 *
 * Campaigns are written as drafts by the CMS, activated only through the admin action redeem_activate
 * (request → approval by someone else → execute → audit) and redeemed by registered players in one transaction.
 *
 * Rules that must hold whatever the caller sends:
 * - Only keyed digests of codes are stored (HMAC-SHA256, versioned dedicated key). Raw codes never reach the
 *   database, the audit log, the idempotency store (its payload is the digest) or a log line.
 * - Rewards are coins and, from migration 0053 (V8), 汪鑽 gems (wallet.credit), and play credits (grantCredits);
 *   never prices or store products. Gems are bounded by their own budget, like coins.
 *   Amounts, limits and budgets come from the approved campaign row, never from the client.
 * - One transaction locks the campaign row, checks every limit, consumes the code, writes the redemption, credits
 *   the ledger (source REDEEM, source id = redemption id) and moves the counters. A pause takes the same lock, so a
 *   pause that commits first wins; database CHECKs refuse over-issuance even if this code were wrong.
 */
import type { Sql, TxSql } from '@ka/db';
import {
  ApiError,
  REDEEM_LIMITS,
  type GameConfig,
  type RedeemDraft,
  type RedeemRejection,
  type RedeemResultDto,
  type RedemptionHistoryItemDto,
  type WebRedeemResultDto,
} from '@ka/shared';
import type { RedemptionKeys } from '../deps';
import { newId } from '../lib/ids';
import { ensureCreditState, grantCredits, policyFrom } from './credits';
import type { ProfileRow } from './profiles';
import { digestRedemptionCode, generateRedemptionCode, normalizeRedemptionCode } from './redemption-code';
import { activeReleaseId, assertGrantableItems, grantItems } from './reward-grant';

import { credit, ensureWallets } from './wallet';

export const REDEEM_SOURCE = 'REDEEM';
/**
 * The only app that has the code entry. The iPhone app has none (Owner decision 2027-01-01, App Store Guideline 3.1.1);
 * iPhone players redeem on the website, as everyone may (redeemToMail).
 */
export const REDEEM_PLATFORM = 'android';
/** Failed attempts (any rejection) per player before a lockout, and the lockout window. */
export const REDEEM_LOCKOUT = { failures: 5, windowMs: 15 * 60_000 } as const;
export const REDEEM_HISTORY_PAGE = 50;

const reject = (reason: RedeemRejection, message: string): never => {
  const code =
    reason === 'INVALID'
      ? 'NOT_FOUND'
      : reason === 'ENDED'
        ? 'EXPIRED'
        : reason === 'ALREADY_REDEEMED'
          ? 'ALREADY_OWNED'
          : reason === 'NOT_ELIGIBLE'
            ? 'FORBIDDEN'
            : 'INVALID_STATE';
  throw new ApiError(code, message, { reason });
};

/** True for an error thrown by reject(): it counts toward the failure lockout. */
export function isRejection(e: unknown): boolean {
  const d = (e as ApiError)?.details as { reason?: string } | undefined;
  return e instanceof ApiError && typeof d?.reason === 'string';
}

// ---------------------------------------------------------------- digests

export interface CodeDigest {
  keyVersion: number;
  digest: string;
}

/** Digests of one input under every configured key version (active first); null when the input is malformed. */
export async function digestsFor(keys: RedemptionKeys, input: string): Promise<CodeDigest[] | null> {
  if (normalizeRedemptionCode(input) === null) return null;
  const versions = Object.keys(keys.keys)
    .map(Number)
    .sort((a, b) => (a === keys.active ? -1 : b === keys.active ? 1 : b - a));
  const out: CodeDigest[] = [];
  for (const v of versions) out.push({ keyVersion: v, digest: (await digestRedemptionCode(keys.keys[v]!, v, input))! });
  return out;
}

async function activeStaff(sql: Sql | TxSql, userId: string, roles?: string[]) {
  const [s] = await sql<{ role: string }[]>`SELECT role FROM ops.staff WHERE user_id = ${userId}::uuid AND active`;
  if (!s) throw new ApiError('FORBIDDEN', 'not an active staff member');
  if (roles && !roles.includes(s.role)) throw new ApiError('FORBIDDEN', `${s.role} cannot do this`);
  return s.role;
}

async function audit(tx: TxSql, actor: string, role: string, action: string, target: string, detail: object) {
  await tx`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id)
           VALUES (${actor}, ${role}, ${action}, ${target}, ${tx.json(detail as never)}, ${newId()})`;
}

// ---------------------------------------------------------------- CMS drafts and code batches

export async function upsertDraft(sql: Sql, d: RedeemDraft, keys: RedemptionKeys | null | undefined) {
  const role = await activeStaff(sql, d.editedBy);
  let code: CodeDigest[] | null = null;
  if (d.publicCode !== undefined) {
    if (!keys) throw new ApiError('FEATURE_UNAVAILABLE', 'redemption keys are not configured');
    code = await digestsFor(keys, d.publicCode);
    if (!code) throw new ApiError('VALIDATION_FAILED', 'publicCode must be 8–32 letters or digits');
  }

  if (d.items.length) {
    const releaseId = await activeReleaseId(sql);
    if (!releaseId) throw new ApiError('FEATURE_UNAVAILABLE', 'no published release');
    await assertGrantableItems(sql, releaseId, d.items);
  }
  return sql.begin(async (tx) => {
    const [cur] = await tx<{ status: string; code_type: string }[]>`
      SELECT status, code_type FROM economy.redeem_campaigns WHERE campaign_id = ${d.campaignId} FOR UPDATE`;
    if (cur && cur.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${cur.status}; make a new one`);
    if (cur && cur.code_type !== d.codeType) throw new ApiError('INVALID_STATE', 'the code type cannot change');
    const ts = (v: string | null) => (v ? new Date(v) : null);
    if (cur) {
      await tx`
        UPDATE economy.redeem_campaigns SET purpose = ${d.purpose}, title = ${d.title}, description = ${d.description},
          coins = ${d.coins}, credits = ${d.credits}, starts_at = ${ts(d.startsAt)}, ends_at = ${ts(d.endsAt)},
          total_limit = ${d.totalLimit}, per_player_limit = ${d.perPlayerLimit},
          new_player_max_age_days = ${d.newPlayerMaxAgeDays}, min_account_age_hours = ${d.minAccountAgeHours},
          budget_coins = ${d.budgetCoins}, budget_credits = ${d.budgetCredits}, revision = revision + 1
          , items = ${tx.json(d.items)}
          , gems = ${d.gems}, budget_gems = ${d.budgetGems}
        WHERE campaign_id = ${d.campaignId}`;
    } else {
      await tx`
        INSERT INTO economy.redeem_campaigns (campaign_id, code_type, purpose, title, description, coins, credits,
          starts_at, ends_at, total_limit, per_player_limit, new_player_max_age_days, min_account_age_hours,
          budget_coins, budget_credits, created_by , gems, budget_gems)
        VALUES (${d.campaignId}, ${d.codeType}, ${d.purpose}, ${d.title}, ${d.description}, ${d.coins}, ${d.credits},
          ${ts(d.startsAt)}, ${ts(d.endsAt)}, ${d.totalLimit}, ${d.perPlayerLimit}, ${d.newPlayerMaxAgeDays},
          ${d.minAccountAgeHours}, ${d.budgetCoins}, ${d.budgetCredits}, ${d.editedBy}
          , ${d.gems}, ${d.budgetGems})`;
      if (d.items.length)
        await tx`UPDATE economy.redeem_campaigns SET items = ${tx.json(d.items)} WHERE campaign_id = ${d.campaignId}`;
    }
    if (code) {
      // one code text means one campaign, under any key version
      const taken = await tx`
        SELECT 1 FROM economy.redeem_codes
        WHERE key_version = ANY(${code.map((c) => c.keyVersion)}::smallint[]) AND digest = ANY(${code.map((c) => c.digest)})
          AND campaign_id <> ${d.campaignId}::uuid`;
      if (taken.length) throw new ApiError('CONFLICT', 'this code is already used by another campaign');
      const [active] = code;
      const moved = await tx`
        UPDATE economy.redeem_codes SET key_version = ${active!.keyVersion}, digest = ${active!.digest}
        WHERE campaign_id = ${d.campaignId}::uuid AND NOT single_use RETURNING 1`;
      if (!moved.length)
        await tx`INSERT INTO economy.redeem_codes (key_version, digest, campaign_id, batch_id, single_use)
                 VALUES (${active!.keyVersion}, ${active!.digest}, ${d.campaignId}, ${newId()}, false)`;
      await tx`UPDATE economy.redeem_campaigns SET code_count = 1 WHERE campaign_id = ${d.campaignId}`;
      await audit(tx, d.editedBy, role, 'redeem:public_code_set', d.campaignId, { keyVersion: active!.keyVersion });
    }
    const [row] = await tx<{ revision: number; code_count: number }[]>`
      SELECT revision, code_count FROM economy.redeem_campaigns WHERE campaign_id = ${d.campaignId}`;
    return { campaignId: d.campaignId, status: 'DRAFT', revision: row!.revision, codeCount: row!.code_count };
  });
}

/**
 * Single-use codes for a GENERATED draft. The raw codes are in this response only: the caller (the CMS, for the
 * requesting staff member) hands them over once. A lost response means a new batch, never a re-download.
 */
export async function generateCodes(
  sql: Sql,
  campaignId: string,
  count: number,
  requestedBy: string,
  keys: RedemptionKeys | null | undefined,
) {
  if (!keys) throw new ApiError('FEATURE_UNAVAILABLE', 'redemption keys are not configured');
  const role = await activeStaff(sql, requestedBy, ['OPS', 'OWNER']);
  const secret = keys.keys[keys.active]!;
  return sql.begin(async (tx) => {
    const [c] = await tx<{ status: string; code_type: string; code_count: number }[]>`
      SELECT status, code_type, code_count FROM economy.redeem_campaigns WHERE campaign_id = ${campaignId}::uuid FOR UPDATE`;
    if (!c) throw new ApiError('NOT_FOUND', 'redeem campaign not found');
    if (c.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
    if (c.code_type !== 'GENERATED') throw new ApiError('INVALID_STATE', 'only GENERATED campaigns get code batches');
    if (c.code_count + count > REDEEM_LIMITS.codesPerCampaign)
      throw new ApiError('VALIDATION_FAILED', `a campaign holds at most ${REDEEM_LIMITS.codesPerCampaign} codes`);
    const batchId = newId();
    const codes: string[] = [];
    while (codes.length < count) {
      const want = count - codes.length;
      const fresh = Array.from({ length: want }, generateRedemptionCode);
      const digests = await Promise.all(fresh.map((f) => digestRedemptionCode(secret, keys.active, f)));
      const inserted = await tx<{ digest: string }[]>`
        INSERT INTO economy.redeem_codes (key_version, digest, campaign_id, batch_id, single_use)
        SELECT ${keys.active}::smallint, d, ${campaignId}::uuid, ${batchId}::uuid, true FROM unnest(${digests as string[]}::text[]) AS d
        ON CONFLICT DO NOTHING RETURNING digest`;
      const ok = new Set(inserted.map((r) => r.digest));
      fresh.forEach((f, i) => ok.has(digests[i]!) && codes.push(f));
    }
    await tx`UPDATE economy.redeem_campaigns SET code_count = code_count + ${count}, revision = revision + 1
             WHERE campaign_id = ${campaignId}::uuid`;
    await audit(tx, requestedBy, role, 'redeem:codes_generated', campaignId, {
      batchId,
      count,
      keyVersion: keys.active,
    });
    return { campaignId, batchId, count, codes };
  });
}

/** Disable a not-yet-used single-use batch (a leaked partner file). Safe at any status; nothing is paid out. */
export async function disableBatch(sql: Sql, campaignId: string, batchId: string, requestedBy: string, now: number) {
  const role = await activeStaff(sql, requestedBy, ['SUPPORT', 'OPS', 'OWNER']);
  return sql.begin(async (tx) => {
    const rows = await tx`
      UPDATE economy.redeem_codes SET disabled_at = ${new Date(now)}
      WHERE campaign_id = ${campaignId}::uuid AND batch_id = ${batchId}::uuid AND disabled_at IS NULL AND used_count = 0
      RETURNING 1`;
    await audit(tx, requestedBy, role, 'redeem:batch_disabled', campaignId, { batchId, disabled: rows.length });
    return { campaignId, batchId, disabled: rows.length };
  });
}

// ---------------------------------------------------------------- admin actions (called from admin.ts)

/** The facts approvers sign off on, read from the draft by the server (never from the request form). */
export async function activateFacts(sql: Sql | TxSql, campaignId: string) {
  const [c] = await sql<
    {
      status: string;
      revision: number;
      code_type: string;
      purpose: string;
      coins: number;
      credits: number;
      total_limit: number | null;
      per_player_limit: number;
      budget_coins: string;
      budget_credits: string;
      code_count: number;
      item_count: number;
      gems: number;
      budget_gems: string;
    }[]
  >`
    SELECT status, revision, code_type, purpose, coins, credits, total_limit, per_player_limit, budget_coins::text,
           budget_credits::text, code_count,
           coalesce(jsonb_array_length(to_jsonb(rc)->'items'), 0)::int AS item_count,
           coalesce((to_jsonb(rc)->>'gems')::int, 0) AS gems, coalesce(to_jsonb(rc)->>'budget_gems', '0') AS budget_gems
    FROM economy.redeem_campaigns rc WHERE campaign_id = ${campaignId}::uuid`;
  if (!c) throw new ApiError('NOT_FOUND', 'redeem campaign not found');
  if (c.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
  if (c.code_count < 1) throw new ApiError('INVALID_STATE', 'the campaign has no code yet');
  if (c.gems > 0 && Number(c.budget_gems) < c.gems)
    throw new ApiError('VALIDATION_FAILED', 'the gem budget must cover at least one redemption');
  return {
    revision: c.revision,
    codeType: c.code_type,
    purpose: c.purpose,
    coins: c.coins,
    credits: c.credits,
    totalLimit: c.total_limit ?? 0, // 0 = no total limit (the budget still bounds it)
    perPlayerLimit: c.per_player_limit,
    budgetCoins: Number(c.budget_coins),
    budgetCredits: Number(c.budget_credits),
    codeCount: c.code_count,
    // V7: shown to the owner before activation; absent when there are none, as before migration 0052
    ...(c.item_count > 0 && { items: c.item_count }),
    // V8: absent without gems, so a request without gems looks exactly as before migration 0053
    ...(c.gems > 0 && { gems: c.gems, budgetGems: Number(c.budget_gems) }),
  };
}

/** One approver for a small budget, two above it; over the hard limits nobody can approve it. */
export function redeemApprovals(p: Record<string, unknown>): number {
  const coins = Number(p.budgetCoins ?? 0);
  const credits = Number(p.budgetCredits ?? 0);
  const gems = Number(p.budgetGems ?? 0);
  if (coins > REDEEM_LIMITS.budgetCoins || credits > REDEEM_LIMITS.budgetCredits || gems > REDEEM_LIMITS.budgetGems)
    throw new ApiError('VALIDATION_FAILED', 'budget over the hard limit');
  return coins <= 50_000 && credits <= 500 && gems <= 5_000 ? 1 : 2;
}

async function lockCampaign(tx: TxSql, campaignId: string) {
  const [c] = await tx<{ status: string; revision: number; ends_at: Date | null; code_count: number }[]>`
    SELECT status, revision, ends_at, code_count FROM economy.redeem_campaigns
    WHERE campaign_id = ${campaignId}::uuid FOR UPDATE`;
  if (!c) throw new ApiError('NOT_FOUND', 'redeem campaign not found');
  return c;
}

export async function executeActivate(
  tx: TxSql,
  campaignId: string,
  approved: Record<string, unknown>,
  requestId: string,
  now: number,
) {
  const c = await lockCampaign(tx, campaignId);
  if (c.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
  if (c.revision !== Number(approved.revision))
    throw new ApiError('CONFLICT', 'draft changed after the activation request; request again');
  if (c.ends_at && c.ends_at.getTime() <= now) throw new ApiError('EXPIRED', 'campaign has already ended');
  await tx`UPDATE economy.redeem_campaigns SET status = 'ACTIVE', activate_request = ${requestId}, activated_at = ${new Date(now)}
           WHERE campaign_id = ${campaignId}::uuid`;
  return { campaignId, status: 'ACTIVE', revision: c.revision };
}

export async function executeStatus(tx: TxSql, campaignId: string, to: 'PAUSED' | 'ACTIVE' | 'CANCELLED', now: number) {
  const c = await lockCampaign(tx, campaignId);
  const from: Record<typeof to, string[]> = {
    PAUSED: ['ACTIVE'],
    ACTIVE: ['PAUSED'],
    CANCELLED: ['DRAFT', 'ACTIVE', 'PAUSED'],
  };
  if (c.status === to && to !== 'ACTIVE') return { campaignId, status: to, unchanged: true };
  if (!from[to].includes(c.status)) throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
  if (c.status === 'DRAFT') {
    // a draft never ran, so it is cancelled without an activation
    await tx`UPDATE economy.redeem_campaigns SET status = 'CANCELLED', cancelled_at = ${new Date(now)}
             WHERE campaign_id = ${campaignId}::uuid`;
  } else if (to === 'PAUSED')
    await tx`UPDATE economy.redeem_campaigns SET status = 'PAUSED', paused_at = ${new Date(now)} WHERE campaign_id = ${campaignId}::uuid`;
  else if (to === 'ACTIVE')
    await tx`UPDATE economy.redeem_campaigns SET status = 'ACTIVE', paused_at = NULL WHERE campaign_id = ${campaignId}::uuid`;
  else
    await tx`UPDATE economy.redeem_campaigns SET status = 'CANCELLED', cancelled_at = ${new Date(now)} WHERE campaign_id = ${campaignId}::uuid`;
  return { campaignId, status: to, unchanged: false };
}

// ---------------------------------------------------------------- players

/** Throws RATE_LIMITED while the player has too many recent rejections. */
export async function assertNotLocked(sql: Sql, userId: string, now: number) {
  const windowStart = new Date(Math.floor(now / REDEEM_LOCKOUT.windowMs) * REDEEM_LOCKOUT.windowMs);
  const [row] = await sql<{ hits: number }[]>`
    SELECT hits FROM ops.rate_limits WHERE actor = ${userId} AND bucket = 'redeem.fail' AND window_start = ${windowStart}`;
  if (row && row.hits >= REDEEM_LOCKOUT.failures)
    throw new ApiError('RATE_LIMITED', 'too many invalid codes; try again later', {
      retryAfterMs: windowStart.getTime() + REDEEM_LOCKOUT.windowMs - now,
    });
}

/** Count one rejection toward the lockout (outside the rolled-back redemption transaction). */
export async function recordFailure(sql: Sql, userId: string, now: number) {
  const windowStart = new Date(Math.floor(now / REDEEM_LOCKOUT.windowMs) * REDEEM_LOCKOUT.windowMs);
  await sql`
    INSERT INTO ops.rate_limits (actor, bucket, window_start, hits) VALUES (${userId}, 'redeem.fail', ${windowStart}, 1)
    ON CONFLICT (actor, bucket, window_start) DO UPDATE SET hits = ops.rate_limits.hits + 1`;
}

interface CampaignRow {
  campaign_id: string;
  code_type: string;
  purpose: string;
  title: string;
  coins: number;
  credits: number;
  items: string[];
  starts_at: Date | null;
  ends_at: Date | null;
  total_limit: number | null;
  per_player_limit: number;
  new_player_max_age_days: number | null;
  min_account_age_hours: number;
  budget_coins: string;
  budget_credits: string;
  status: string;
  redeemed_count: number;
  coins_issued: string;
  credits_issued: string;
  gems: number;
  budget_gems: string;
  gems_issued: string;
}

type Taken = {
  redemptionId: string;
  campaign: CampaignRow;
  code: { key_version: number; digest: string; single_use: boolean };
};

/** Checks every rule and uses the code up: locks, limits, budget and counters. Nothing is paid here. */
async function take(tx: TxSql, p: ProfileRow, digests: CodeDigest[], now: number): Promise<Taken> {
  if (p.is_guest) throw new ApiError('GUEST_NOT_ALLOWED', 'sign in to redeem codes');
  const found = await tx<
    { key_version: number; digest: string; campaign_id: string; single_use: boolean; disabled_at: Date | null }[]
  >`
    SELECT key_version, digest, campaign_id, single_use, disabled_at FROM economy.redeem_codes
    WHERE key_version = ANY(${digests.map((d) => d.keyVersion)}::smallint[]) AND digest = ANY(${digests.map((d) => d.digest)})`;
  const code = found.find((f) => digests.some((d) => d.keyVersion === f.key_version && d.digest === f.digest));
  if (!code) return reject('INVALID', 'this code is not valid');
  // the profile row: the account cannot be deleted under a running redemption, and age rules need created_at
  const [prof] = await tx<{ created_at: Date; is_guest: boolean; deleted_at: Date | null }[]>`
    SELECT created_at, is_guest, deleted_at FROM game.profiles WHERE user_id = ${p.user_id}::uuid FOR SHARE`;
  if (!prof || prof.deleted_at) throw new ApiError('UNAUTHORIZED', 'account deleted');
  if (prof.is_guest) throw new ApiError('GUEST_NOT_ALLOWED', 'sign in to redeem codes');
  const [c] = await tx<CampaignRow[]>`
    SELECT campaign_id, code_type, purpose, title, coins, credits, starts_at, ends_at, total_limit, per_player_limit,
           new_player_max_age_days, min_account_age_hours, budget_coins::text, budget_credits::text, status,
           redeemed_count, coins_issued::text, credits_issued::text,
           coalesce(to_jsonb(rc)->'items', '[]'::jsonb) AS items, coalesce((to_jsonb(rc)->>'gems')::int, 0) AS gems,
           coalesce(to_jsonb(rc)->>'budget_gems', '0') AS budget_gems,
           coalesce(to_jsonb(rc)->>'gems_issued', '0') AS gems_issued
    FROM economy.redeem_campaigns rc WHERE campaign_id = ${code.campaign_id}::uuid FOR UPDATE`;
  if (!c || c.status === 'DRAFT' || code.disabled_at) return reject('INVALID', 'this code is not valid');
  if (c.status === 'CANCELLED') return reject('ENDED', 'this event has ended');
  if (c.status === 'PAUSED') return reject('PAUSED', 'this code is paused for now');
  if (c.starts_at && c.starts_at.getTime() > now) return reject('NOT_STARTED', 'this code is not open yet');
  if (c.ends_at && c.ends_at.getTime() <= now) return reject('ENDED', 'this event has ended');
  const ageMs = now - prof.created_at.getTime();
  if (c.new_player_max_age_days !== null && ageMs > c.new_player_max_age_days * 86_400_000)
    return reject('NOT_ELIGIBLE', 'this code is for new players');
  if (c.min_account_age_hours > 0 && ageMs < c.min_account_age_hours * 3_600_000)
    return reject('NOT_ELIGIBLE', 'this account is too new for this code');
  if (code.single_use) {
    const [u] = await tx<{ used_count: number }[]>`
      SELECT used_count FROM economy.redeem_codes WHERE key_version = ${code.key_version} AND digest = ${code.digest} FOR UPDATE`;
    if (u!.used_count >= 1) {
      const mine = await tx`
        SELECT 1 FROM economy.redemptions WHERE key_version = ${code.key_version} AND code_digest = ${code.digest}
          AND user_id = ${p.user_id}::uuid`;
      return mine.length
        ? reject('ALREADY_REDEEMED', 'you have already redeemed this code')
        : reject('EXHAUSTED', 'this code has already been used');
    }
  }
  const [mine] = await tx<{ uses: number }[]>`
    SELECT uses FROM economy.redeem_player_counts WHERE campaign_id = ${c.campaign_id}::uuid AND user_id = ${p.user_id}::uuid FOR UPDATE`;
  if (mine && mine.uses >= c.per_player_limit) return reject('ALREADY_REDEEMED', 'you have already redeemed this code');
  if (c.total_limit !== null && c.redeemed_count >= c.total_limit)
    return reject('EXHAUSTED', 'all codes have been claimed');
  if (
    Number(c.coins_issued) + c.coins > Number(c.budget_coins) ||
    Number(c.credits_issued) + c.credits > Number(c.budget_credits) ||
    (c.gems > 0 && Number(c.gems_issued) + c.gems > Number(c.budget_gems))
  )
    return reject('EXHAUSTED', 'all codes have been claimed');

  const redemptionId = newId();
  await tx`
    INSERT INTO economy.redeem_player_counts (campaign_id, user_id, uses) VALUES (${c.campaign_id}, ${p.user_id}, 1)
    ON CONFLICT (campaign_id, user_id) DO UPDATE SET uses = economy.redeem_player_counts.uses + 1`;
  if (code.single_use)
    await tx`UPDATE economy.redeem_codes SET used_count = used_count + 1 WHERE key_version = ${code.key_version} AND digest = ${code.digest}`;
  await tx`
    UPDATE economy.redeem_campaigns SET redeemed_count = redeemed_count + 1, coins_issued = coins_issued + ${c.coins},
      credits_issued = credits_issued + ${c.credits}
      ${c.gems > 0 ? tx`, gems_issued = gems_issued + ${c.gems}` : tx``}
    WHERE campaign_id = ${c.campaign_id}::uuid`;
  return { redemptionId, campaign: c, code };
}

/** The append-only record. Written once, so the V8 gem column is part of the insert. */
async function record(tx: TxSql, userId: string, t: Taken, creditResult: object, now: number) {
  const { campaign: c, code } = t;
  await tx`
    INSERT INTO economy.redemptions (redemption_id, campaign_id, user_id, key_version, code_digest, single_use, coins,
      credits, credit_result, created_at ${c.gems > 0 ? tx`, gems` : tx``})
    VALUES (${t.redemptionId}, ${c.campaign_id}, ${userId}, ${code.key_version}, ${code.digest}, ${code.single_use},
      ${c.coins}, ${c.credits}, ${tx.json(creditResult as never)}, ${new Date(now)} ${c.gems > 0 ? tx`, ${c.gems}` : tx``})`;
}

export interface RedemptionReward {
  redemptionId: string;
  coins: number;
  credits: number;
  gems: number;
  items: string[];
  compensation: boolean;
}

/**
 * Pays one redemption: at once in the Android app, or when the player claims the mail of a website redemption. The
 * ledger key is (REDEEM, redemption id) either way, so the same redemption can never be paid twice.
 */
export async function payRedemption(tx: TxSql, cfg: GameConfig, userId: string, r: RedemptionReward, now: number) {
  const source = { sourceType: REDEEM_SOURCE, sourceId: r.redemptionId };
  if (r.gems > 0 || r.coins > 0) await ensureWallets(tx, userId);
  if (r.gems > 0) await credit(tx, userId, 'gems', r.gems, { ...source, transactionGroup: r.redemptionId });
  if (r.coins > 0) await credit(tx, userId, 'coins', r.coins, { ...source, transactionGroup: r.redemptionId });
  let credits = { toFree: 0, toReserve: 0, pending: 0 };
  if (r.credits > 0) {
    const policy = policyFrom(cfg);
    await ensureCreditState(tx, userId, policy, now);
    credits = await grantCredits(
      tx,
      userId,
      policy,
      r.credits,
      { ...source, lotSource: r.compensation ? 'COMPENSATION' : 'FREE_GRANT' },
      now,
    );
  }
  // V7: cosmetics in the same transaction; an owned item is reported, never granted twice or swapped for value
  let items: RedeemResultDto['items'];
  if (r.items.length) {
    const releaseId = await activeReleaseId(tx);
    items = releaseId
      ? await grantItems(tx, releaseId, userId, r.items, r.compensation ? 'COMPENSATION' : 'REWARD')
      : { granted: [], duplicates: [], skipped: [...r.items] };
  }
  return { credits, items };
}

/** The whole redemption in the app, inside the caller's transaction (the idempotency transaction of the route). */
export async function redeem(
  tx: TxSql,
  cfg: GameConfig,
  p: ProfileRow,
  digests: CodeDigest[],
  now: number,
): Promise<RedeemResultDto> {
  const t = await take(tx, p, digests, now);
  const { campaign: c, redemptionId } = t;
  const { credits, items } = await payRedemption(
    tx,
    cfg,
    p.user_id,
    { redemptionId, ...rewardOf(c), compensation: c.purpose === 'COMPENSATION' },
    now,
  );
  await record(tx, p.user_id, t, credits, now);
  return {
    redemptionId,
    title: c.title,
    coins: c.coins,
    credits,
    ...(c.gems > 0 && { gems: c.gems }),
    redeemedAt: new Date(now).toISOString(),
    ...(items && { items }),
  };
}

const rewardOf = (c: CampaignRow) => ({ coins: c.coins, credits: c.credits, gems: c.gems, items: c.items });

/** A redemption on the website: the code is used up and counted now, the reward waits in the in-game mailbox. */
export async function redeemToMail(
  tx: TxSql,
  p: ProfileRow,
  digests: CodeDigest[],
  now: number,
): Promise<WebRedeemResultDto> {
  const t = await take(tx, p, digests, now);
  const c = t.campaign;
  await record(tx, p.user_id, t, {}, now);
  await tx`INSERT INTO game.redemption_mail (redemption_id, user_id, sent_at)
           VALUES (${t.redemptionId}, ${p.user_id}, ${new Date(now)})`;
  return { title: c.title, coins: c.coins, credits: c.credits, gems: c.gems, items: c.items.length };
}

export async function history(sql: Sql, p: ProfileRow): Promise<{ items: RedemptionHistoryItemDto[] }> {
  const rows = await sql<
    { redemption_id: string; title: string; coins: number; credits: number; gems: number; created_at: Date }[]
  >`
    SELECT r.redemption_id, c.title, r.coins, r.credits, coalesce((to_jsonb(r)->>'gems')::int, 0) AS gems, r.created_at
    FROM economy.redemptions r JOIN economy.redeem_campaigns c USING (campaign_id)
    WHERE r.user_id = ${p.user_id}::uuid ORDER BY r.created_at DESC LIMIT ${REDEEM_HISTORY_PAGE}`;
  return {
    items: rows.map((r) => ({
      redemptionId: r.redemption_id,
      title: r.title,
      coins: r.coins,
      credits: r.credits,
      ...(r.gems > 0 && { gems: r.gems }),
      redeemedAt: r.created_at.toISOString(),
    })),
  };
}

/** Usage and abuse monitoring for the CMS: counters, budget left, last-hour pace and players near the lockout. */
export async function campaignStats(sql: Sql, campaignId: string, now: number) {
  const [c] = await sql<
    {
      status: string;
      code_type: string;
      code_count: number;
      redeemed_count: number;
      total_limit: number | null;
      coins_issued: string;
      credits_issued: string;
      budget_coins: string;
      budget_credits: string;
      revision: number;
      gems_issued: string;
      budget_gems: string;
    }[]
  >`
    SELECT status, code_type, code_count, redeemed_count, total_limit, coins_issued::text, credits_issued::text,
           budget_coins::text, budget_credits::text, revision,
           coalesce(to_jsonb(rc)->>'gems_issued', '0') AS gems_issued, coalesce(to_jsonb(rc)->>'budget_gems', '0') AS budget_gems
    FROM economy.redeem_campaigns rc WHERE campaign_id = ${campaignId}::uuid`;
  if (!c) throw new ApiError('NOT_FOUND', 'redeem campaign not found');
  const [pace] = await sql<{ last_hour: number; players: number }[]>`
    SELECT count(*) FILTER (WHERE created_at > ${new Date(now - 3_600_000)})::int AS last_hour,
           count(DISTINCT user_id)::int AS players
    FROM economy.redemptions WHERE campaign_id = ${campaignId}::uuid`;
  const [batches] = await sql<{ disabled: number }[]>`
    SELECT count(*) FILTER (WHERE disabled_at IS NOT NULL)::int AS disabled FROM economy.redeem_codes
    WHERE campaign_id = ${campaignId}::uuid`;
  // per batch, newest first: a batch whose CSV download was lost shows here and can be disabled by its id
  const batchRows = await sql<
    { batch_id: string; created_at: Date; codes: number; used: number; disabled: number; single_use: boolean }[]
  >`
    SELECT batch_id, min(created_at) AS created_at, count(*)::int AS codes, sum(used_count)::int AS used,
           count(*) FILTER (WHERE disabled_at IS NOT NULL)::int AS disabled, bool_and(single_use) AS single_use
    FROM economy.redeem_codes WHERE campaign_id = ${campaignId}::uuid
    GROUP BY batch_id ORDER BY min(created_at) DESC LIMIT 100`;
  const [locked] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM ops.rate_limits
    WHERE bucket = 'redeem.fail' AND hits >= ${REDEEM_LOCKOUT.failures} AND window_start > ${new Date(now - 86_400_000)}`;
  return {
    campaignId,
    status: c.status,
    codeType: c.code_type,
    revision: c.revision,
    codes: c.code_count,
    disabledCodes: batches!.disabled,
    redeemed: c.redeemed_count,
    totalLimit: c.total_limit,
    players: pace!.players,
    lastHour: pace!.last_hour,
    coinsIssued: Number(c.coins_issued),
    coinsLeft: Number(c.budget_coins) - Number(c.coins_issued),
    creditsIssued: Number(c.credits_issued),
    creditsLeft: Number(c.budget_credits) - Number(c.credits_issued),
    gemsIssued: Number(c.gems_issued),
    gemsLeft: Number(c.budget_gems) - Number(c.gems_issued),
    lockedPlayers24h: locked!.n,
    batches: batchRows
      .filter((b) => b.single_use)
      .map((b) => ({
        batchId: b.batch_id,
        createdAt: b.created_at.toISOString(),
        codes: b.codes,
        used: b.used,
        disabled: b.disabled,
      })),
  };
}
