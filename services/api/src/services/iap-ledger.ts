/**
 * The provider-neutral purchase ledger (ADR 0031, ADR 0040): purchase intents and the one function that records and
 * settles a verified store transaction. The App Store adapter (./iap-apple.ts) and the Google Play adapter
 * (./iap-google.ts) verify their own evidence first and then call {@link settleStoreTransaction}.
 *
 * Flow: the app asks for an intent (the server checks the product is on sale and binds the intent to the signed-in
 * account), passes the intent id to the store (StoreKit appAccountToken, Play obfuscatedAccountId), and after the store
 * reports success sends the store's evidence. Granting itself is ./store-settlement.ts.
 *
 * Who receives the purchase: the account recorded on an earlier verdict for this transaction; otherwise the intent
 * owner named by the token (even when another account submits it, and even after the intent expired, because the player
 * paid); otherwise, for a transaction without a token, the signed-in caller. A transaction that names an unknown or
 * mismatching intent, or arrives without any account binding, is recorded as VERIFIED and held for support.
 * Family-shared purchases are REJECTED (the gems belong to the purchaser's own account).
 *
 * Store environments (IAP-03): where the deployed API takes PRODUCTION events, a Sandbox transaction (TestFlight, Play
 * licence testers) is also verified, but it settles only for an active Sandbox tester (economy.iap_sandbox_testers); any
 * other account is held. Sandbox and Production never share a key, so a Sandbox grant can never stand in for a real one.
 *
 * Nothing here stores a signed transaction or purchase token: only a SHA-256 digest, as evidence.
 */
import type { Sql, TxSql } from '@ka/db';
import { ApiError, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import {
  settlePurchase,
  settleRefund,
  storeLock,
  type StoreEnvironment,
  type StorePlatform,
  type StoreTransactionRef,
} from './store-settlement';

/** How long the app may take to start the store purchase for an intent. Settlement never checks it. */
export const INTENT_TTL_MS = 24 * 60 * 60 * 1000;
/** A held transaction is first reconciled with Apple this long after it was recorded (IAP-06). */
export const RECONCILE_FIRST_DELAY_MS = 5 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type LedgerStatus = 'VERIFIED' | 'GRANTED' | 'REFUNDED' | 'REJECTED';
export type EvidenceSource = 'client' | 'notification' | 'reconcile';

/** An active Sandbox tester (migration 0058). Without the migration nobody is. */
export async function isSandboxTester(sql: Sql | TxSql, userId: string): Promise<boolean> {
  const [row] = await sql`
    SELECT 1 FROM economy.iap_sandbox_testers WHERE user_id = ${userId} AND revoked_at IS NULL`;
  return !!row;
}

export interface PurchaseIntent {
  intentId: string;
  /** pass to the store: StoreKit appAccountToken, Play obfuscatedAccountId */
  appAccountToken: string;
  platform: StorePlatform;
  productId: string;
  expiresAt: string;
}

/** Bind a purchase the app is about to start to the signed-in account. Runs inside the caller's transaction. */
export async function createPurchaseIntent(
  tx: TxSql,
  input: {
    userId: string;
    platform: StorePlatform;
    productId: string;
    environment: StoreEnvironment;
    releaseId: string;
    now: number;
    products?: GameConfig['shop']['products'];
  },
): Promise<PurchaseIntent> {
  const [profile] = await tx<{ is_guest: boolean; deleted_at: Date | null }[]>`
    SELECT is_guest, deleted_at FROM game.profiles WHERE user_id = ${input.userId}`;
  if (!profile || profile.deleted_at) throw new ApiError('NOT_FOUND', 'player not found');
  if (profile.is_guest) throw new ApiError('GUEST_NOT_ALLOWED', 'link before buying');
  const [sku] = await tx`
    SELECT 1 FROM content.release_store_skus
    WHERE release_id = ${input.releaseId} AND platform = ${input.platform} AND product_id = ${input.productId} AND visible`;
  if (!sku) throw new ApiError('NOT_FOUND', 'product is not on sale');
  // a page opened before the purchase still shows the pack; the store must not take the money twice for it
  const product = input.products?.find((p) => p.productId === input.productId);
  if (product && product.kind !== 'GEM_PACK' && product.purchaseLimit > 0) {
    const [n] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.store_grants
      WHERE user_id = ${input.userId} AND product_id = ${input.productId} AND NOT over_limit`;
    if ((n?.n ?? 0) >= product.purchaseLimit)
      throw new ApiError('CONFLICT', 'this product is already bought', { reason: 'PURCHASE_LIMIT' });
  }
  const intentId = newId().toLowerCase();
  const expiresAt = new Date(input.now + INTENT_TTL_MS);
  await tx`
    INSERT INTO economy.iap_purchase_intents (intent_id, user_id, platform, product_id, environment, created_at, expires_at)
    VALUES (${intentId}, ${input.userId}, ${input.platform}, ${input.productId}, ${input.environment},
            ${new Date(input.now)}, ${expiresAt})`;
  return {
    intentId,
    appAccountToken: intentId,
    platform: input.platform,
    productId: input.productId,
    expiresAt: expiresAt.toISOString(),
  };
}

export interface StoreTransactionResult {
  /** OTHER_ACCOUNT: genuine, but bound to (and settled for) another account than the caller */
  status: LedgerStatus | 'OTHER_ACCOUNT';
  transactionId: string;
  productId: string;
  detail?: string;
}

const RANK: Record<LedgerStatus, number> = { VERIFIED: 0, REJECTED: 1, GRANTED: 1, REFUNDED: 2 };

/** A verdict never moves backwards (the table trigger enforces the same rule). */
function forward(prev: LedgerStatus | undefined, next: LedgerStatus): LedgerStatus {
  if (!prev || prev === next) return next;
  if (prev === 'REJECTED' || next === 'REJECTED') return prev === 'VERIFIED' ? next : prev;
  return RANK[next] > RANK[prev] ? next : prev;
}

/** The fields of a verified store transaction that settlement uses, plus the digest of the evidence. */
export interface VerifiedStoreTransaction {
  ref: StoreTransactionRef;
  productId: string;
  /** the purchase intent id the store echoes back */
  appAccountToken: string | null;
  originalTransactionId: string | null;
  purchasedAt: Date | null;
  revokedAt: Date | null;
  familyShared: boolean;
  evidence: string;
}

/**
 * Settle a verified store transaction once, inside the caller's database transaction. `callerUserId` is the signed-in
 * account for the client path and null for store notifications.
 */
export async function settleStoreTransaction(
  tx: TxSql,
  v: VerifiedStoreTransaction,
  input: {
    source: EvidenceSource;
    callerUserId: string | null;
    now: number;
    config?: GameConfig;
    /** the deployed store environment; a Sandbox transaction under PRODUCTION settles only for a Sandbox tester */
    storeEnvironment?: StoreEnvironment;
  },
): Promise<StoreTransactionResult> {
  const { ref, productId, evidence } = v;
  const { txId, environment } = ref;
  const token = v.appAccountToken;
  await storeLock(tx, ref);
  const [prev] = await tx<{ status: LedgerStatus; user_id: string | null; intent_id: string | null }[]>`
    SELECT status, user_id, intent_id FROM economy.iap_transactions
    WHERE platform = ${ref.platform} AND store_transaction_id = ${txId} AND environment = ${environment} FOR UPDATE`;

  let owner: string | null = prev?.user_id ?? null;
  let intentId: string | null = prev?.intent_id ?? null;
  let held: string | null = null;
  const provider = ref.platform === 'app_store' ? 'apple' : 'google';
  if (!owner && token) {
    const [intent] = UUID_RE.test(token)
      ? await tx<{ intent_id: string; user_id: string; platform: string; product_id: string; environment: string }[]>`
          SELECT intent_id, user_id, platform, product_id, environment FROM economy.iap_purchase_intents
          WHERE intent_id = ${token}`
      : [];
    if (!intent) held = 'unknown purchase intent';
    else if (
      intent.platform !== ref.platform ||
      intent.product_id !== productId ||
      // a test purchase against the live API: the intent says PRODUCTION, the store says Sandbox (tester rule below)
      !(intent.environment === environment || (intent.environment === 'PRODUCTION' && environment === 'SANDBOX'))
    )
      held = 'purchase intent does not match the transaction';
    else {
      owner = intent.user_id;
      // one intent per transaction; a reused token still names its account, but the ledger keeps the first link
      const [taken] = await tx`
        SELECT 1 FROM economy.iap_transactions WHERE intent_id = ${intent.intent_id}
          AND NOT (platform = ${ref.platform} AND store_transaction_id = ${txId} AND environment = ${environment})`;
      if (!taken) intentId = intent.intent_id;
    }
  } else if (!owner) {
    owner = input.callerUserId;
    if (!owner) {
      // no intent on it, but granted before: the grant record names the account
      const [grant] = await tx<{ user_id: string }[]>`
        SELECT user_id FROM economy.store_transactions
        WHERE platform = ${ref.platform} AND store_transaction_id = ${txId} AND environment = ${environment}`;
      owner = grant?.user_id ?? null;
      if (!owner) held = 'no account binding';
    }
  }
  if (
    owner &&
    environment === 'SANDBOX' &&
    input.storeEnvironment === 'PRODUCTION' &&
    !(await isSandboxTester(tx, owner))
  ) {
    held = 'Sandbox purchase from an account that is not a Sandbox tester';
    owner = prev?.user_id ?? null;
    if (owner) held = null; // bound earlier: the verdict below keeps that binding (it was a tester then)
  }
  const testerHold = held === 'Sandbox purchase from an account that is not a Sandbox tester';

  let status: LedgerStatus;
  let detail: string | undefined;
  if (prev?.status === 'REJECTED') {
    status = 'REJECTED';
    detail = 'already rejected';
  } else if (v.familyShared) {
    status = forward(prev?.status, 'REJECTED');
    detail = 'family-shared purchase (granted only to the purchaser)';
  } else if (!owner || testerHold) {
    status = forward(prev?.status, 'VERIFIED');
    detail = held ?? 'held';
  } else {
    const settle = { now: input.now, config: input.config };
    const base = { ...ref, userId: owner, productId, eventId: `${provider}:${evidence.slice(0, 32)}` };
    const out = v.revokedAt
      ? await settleRefund(tx, base, settle)
      : await settlePurchase(tx, { ...base, purchasedAt: v.purchasedAt }, settle);
    detail = out.detail;
    const [grant] = await tx<{ status: 'GRANTED' | 'REFUNDED'; user_id: string }[]>`
      SELECT status, user_id FROM economy.store_transactions
      WHERE platform = ${ref.platform} AND store_transaction_id = ${txId} AND environment = ${environment}`;
    if (grant) {
      // the grant record decides
      owner = grant.user_id;
      status = forward(prev?.status, grant.status);
    } else if (v.revokedAt && out.status === 'PROCESSED') status = forward(prev?.status, 'REFUNDED');
    else status = forward(prev?.status, 'VERIFIED');
  }

  const note = detail?.slice(0, 300) ?? null;
  await tx`
    INSERT INTO economy.iap_transactions (platform, store_transaction_id, environment, provider, original_transaction_id,
      product_id, user_id, intent_id, status, detail, evidence_sha256, purchased_at, revoked_at)
    VALUES (${ref.platform}, ${txId}, ${environment}, ${provider}, ${v.originalTransactionId}, ${productId}, ${owner},
      ${intentId}, ${status}, ${note}, ${evidence}, ${v.purchasedAt}, ${v.revokedAt})
    ON CONFLICT (platform, store_transaction_id, environment) DO UPDATE SET
      status = EXCLUDED.status,
      detail = EXCLUDED.detail,
      user_id = coalesce(economy.iap_transactions.user_id, EXCLUDED.user_id),
      intent_id = coalesce(economy.iap_transactions.intent_id, EXCLUDED.intent_id),
      original_transaction_id = coalesce(economy.iap_transactions.original_transaction_id, EXCLUDED.original_transaction_id),
      evidence_sha256 = EXCLUDED.evidence_sha256,
      purchased_at = coalesce(economy.iap_transactions.purchased_at, EXCLUDED.purchased_at),
      revoked_at = coalesce(EXCLUDED.revoked_at, economy.iap_transactions.revoked_at)`;
  await tx`
    INSERT INTO economy.iap_transaction_events (platform, store_transaction_id, environment, source, status, detail, evidence_sha256)
    VALUES (${ref.platform}, ${txId}, ${environment}, ${input.source}, ${status}, ${note}, ${evidence})`;
  // IAP-06 bookkeeping: a held row is due for reconciliation shortly; a settled one is not. The reconciliation job sets
  // its own backoff after each attempt, so its settlements leave the schedule alone.
  {
    if (status !== 'VERIFIED')
      await tx`
        UPDATE economy.iap_transactions SET next_reconcile_at = NULL
        WHERE platform = ${ref.platform} AND store_transaction_id = ${txId} AND environment = ${environment}
          AND next_reconcile_at IS NOT NULL`;
    else if (input.source !== 'reconcile')
      await tx`
        UPDATE economy.iap_transactions SET next_reconcile_at = ${new Date(input.now + RECONCILE_FIRST_DELAY_MS)}
        WHERE platform = ${ref.platform} AND store_transaction_id = ${txId} AND environment = ${environment}
          AND next_reconcile_at IS NULL AND reconcile_attempts = 0`;
  }

  if (input.callerUserId && owner && owner !== input.callerUserId)
    return { status: 'OTHER_ACCOUNT', transactionId: txId, productId };
  return { status, transactionId: txId, productId, ...(detail ? { detail } : {}) };
}
