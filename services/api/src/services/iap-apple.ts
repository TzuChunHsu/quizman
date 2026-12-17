/**
 * Native App Store purchase path (ADR 0031, task IAP-02): purchase intents and Apple signed transactions.
 *
 * Closed in every deployed build: the routes refuse unless {@link nativePurchasesOpen}, which needs the provider
 * 'native', and release validation refuses 'native' while NATIVE_IAP_AVAILABLE is false (./iap-provider.ts). The
 * functions here are exercised by the database tests with a fake verifier until IAP-04/05 wire the real one.
 *
 * Flow: the app asks for an intent (the server picks nothing but checks the product is on sale and binds the intent to
 * the signed-in account), passes the intent id to StoreKit as appAccountToken, and after the store reports success
 * sends Apple's signed transaction here. Only a transaction that Apple's official verifier accepts (./apple/verifier.ts)
 * is recorded; granting itself is the provider-neutral ./store-settlement.ts, so RevenueCat and the native path can
 * never grant the same store transaction twice.
 *
 * Who receives the purchase: the account recorded on an earlier verdict for this transaction; otherwise the intent
 * owner named by appAccountToken (even when another account submits it, and even after the intent expired, because the
 * player paid); otherwise, for a transaction without appAccountToken, the signed-in caller. A transaction that names an
 * unknown or mismatching intent, or arrives without any account binding, is recorded as VERIFIED and held for support.
 * Family-shared purchases are REJECTED (the gems belong to the purchaser's own account).
 *
 * Nothing here stores the signed transaction itself: only its SHA-256 digest, as evidence.
 */
import type { Sql, TxSql } from '@ka/db';
import { ApiError, sha256, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import type { AppleTransaction, AppleVerifier } from './apple/verifier';
import { topUpsOpen } from './iap-provider';
import { iapLedgerAvailable } from './schema-caps';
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type LedgerStatus = 'VERIFIED' | 'GRANTED' | 'REFUNDED' | 'REJECTED';

/** Native top-ups may be sold only when top-ups are open and the selected provider is the (built) native path. */
export function nativePurchasesOpen(config: GameConfig): boolean {
  return topUpsOpen(config) && (config.shop?.iap as { provider?: unknown } | undefined)?.provider === 'native';
}

async function requireLedger(sql: Sql | TxSql): Promise<void> {
  if (!(await iapLedgerAvailable(sql)))
    throw new ApiError('FEATURE_UNAVAILABLE', 'native purchases need database migration 0057');
}

export interface PurchaseIntent {
  intentId: string;
  /** pass to StoreKit as appAccountToken */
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
  },
): Promise<PurchaseIntent> {
  await requireLedger(tx);
  const [profile] = await tx<{ is_guest: boolean; deleted_at: Date | null }[]>`
    SELECT is_guest, deleted_at FROM game.profiles WHERE user_id = ${input.userId}`;
  if (!profile || profile.deleted_at) throw new ApiError('NOT_FOUND', 'player not found');
  if (profile.is_guest) throw new ApiError('GUEST_NOT_ALLOWED', 'link before buying');
  const [sku] = await tx`
    SELECT 1 FROM content.release_store_skus
    WHERE release_id = ${input.releaseId} AND platform = ${input.platform} AND product_id = ${input.productId} AND visible`;
  if (!sku) throw new ApiError('NOT_FOUND', 'product is not on sale');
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

export interface AppleTransactionResult {
  /** OTHER_ACCOUNT: genuine, but bound to (and settled for) another account than the caller */
  status: LedgerStatus | 'OTHER_ACCOUNT';
  transactionId: string;
  productId: string;
  detail?: string;
}

function environmentOf(value: unknown): StoreEnvironment | null {
  if (value === 'Sandbox') return 'SANDBOX';
  if (value === 'Production') return 'PRODUCTION';
  return null;
}

const RANK: Record<LedgerStatus, number> = { VERIFIED: 0, REJECTED: 1, GRANTED: 1, REFUNDED: 2 };

/** A verdict never moves backwards (the table trigger enforces the same rule). */
function forward(prev: LedgerStatus | undefined, next: LedgerStatus): LedgerStatus {
  if (!prev || prev === next) return next;
  if (prev === 'REJECTED' || next === 'REJECTED') return prev === 'VERIFIED' ? next : prev;
  return RANK[next] > RANK[prev] ? next : prev;
}

/** The fields of a verified Apple transaction that settlement uses, plus the digest of the signed evidence. */
export interface VerifiedAppleTransaction {
  ref: StoreTransactionRef;
  productId: string;
  appAccountToken: string | null;
  originalTransactionId: string | null;
  purchasedAt: Date | null;
  revokedAt: Date | null;
  familyShared: boolean;
  evidence: string;
}

/**
 * Verify an Apple signed transaction with the official verifier. Call outside a database transaction (verification may
 * reach Apple's OCSP responders). Throws SIGNATURE_INVALID when the data is not genuine or not ours (never recorded),
 * TEMPORARY_UNAVAILABLE when verification could not finish (the app keeps the transaction unfinished and retries), and
 * VALIDATION_FAILED for a genuine transaction from another store environment or without usable ids.
 */
export async function verifyAppleTransaction(
  verifier: AppleVerifier,
  signedTransaction: string,
  storeEnvironment: StoreEnvironment,
): Promise<VerifiedAppleTransaction> {
  const verified = await verifier.verifyTransaction(signedTransaction);
  if (!verified.ok) {
    if (verified.kind === 'RETRYABLE')
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'purchase verification could not finish; try again');
    throw new ApiError('SIGNATURE_INVALID', 'the store transaction could not be verified');
  }
  const t: AppleTransaction = verified.payload;
  const txId = t.transactionId;
  const productId = t.productId;
  if (!txId || !productId || txId.length > 128 || productId.length > 128)
    throw new ApiError('VALIDATION_FAILED', 'the store transaction has no usable transaction or product id');
  const environment = environmentOf(t.environment);
  if (!environment || environment !== storeEnvironment)
    throw new ApiError('VALIDATION_FAILED', `store environment ${String(t.environment)} is not accepted here`);
  return {
    ref: { platform: 'app_store', txId, environment },
    productId,
    appAccountToken: typeof t.appAccountToken === 'string' ? t.appAccountToken.toLowerCase() : null,
    originalTransactionId:
      t.originalTransactionId && t.originalTransactionId.length <= 128 ? t.originalTransactionId : null,
    purchasedAt: typeof t.purchaseDate === 'number' ? new Date(t.purchaseDate) : null,
    revokedAt: typeof t.revocationDate === 'number' ? new Date(t.revocationDate) : null,
    familyShared: t.inAppOwnershipType === 'FAMILY_SHARED',
    evidence: await sha256(signedTransaction),
  };
}

/**
 * Settle a verified Apple transaction once, inside the caller's database transaction. `callerUserId` is the signed-in
 * account for the client path and null for store notifications.
 */
export async function settleAppleTransaction(
  tx: TxSql,
  v: VerifiedAppleTransaction,
  input: { source: 'client' | 'notification'; callerUserId: string | null; now: number; config?: GameConfig },
): Promise<AppleTransactionResult> {
  await requireLedger(tx);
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
  if (!owner && token) {
    const [intent] = UUID_RE.test(token)
      ? await tx<{ intent_id: string; user_id: string; platform: string; product_id: string; environment: string }[]>`
          SELECT intent_id, user_id, platform, product_id, environment FROM economy.iap_purchase_intents
          WHERE intent_id = ${token}`
      : [];
    if (!intent) held = 'unknown purchase intent';
    else if (intent.platform !== ref.platform || intent.environment !== environment || intent.product_id !== productId)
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
    if (!owner) held = 'no account binding';
  }

  let status: LedgerStatus;
  let detail: string | undefined;
  if (prev?.status === 'REJECTED') {
    status = 'REJECTED';
    detail = 'already rejected';
  } else if (v.familyShared) {
    status = forward(prev?.status, 'REJECTED');
    detail = 'family-shared purchase (granted only to the purchaser)';
  } else if (!owner) {
    status = forward(prev?.status, 'VERIFIED');
    detail = held ?? 'held';
  } else {
    const settle = { now: input.now, config: input.config };
    const base = { ...ref, userId: owner, productId, eventId: `apple:${evidence.slice(0, 32)}` };
    const out = v.revokedAt
      ? await settleRefund(tx, base, settle)
      : await settlePurchase(tx, { ...base, purchasedAt: v.purchasedAt }, settle);
    detail = out.detail;
    const [grant] = await tx<{ status: 'GRANTED' | 'REFUNDED'; user_id: string }[]>`
      SELECT status, user_id FROM economy.store_transactions
      WHERE platform = ${ref.platform} AND store_transaction_id = ${txId} AND environment = ${environment}`;
    if (grant) {
      // the grant record decides, also when another provider granted first
      owner = grant.user_id;
      status = forward(prev?.status, grant.status);
    } else if (v.revokedAt && out.status === 'PROCESSED') status = forward(prev?.status, 'REFUNDED');
    else status = forward(prev?.status, 'VERIFIED');
  }

  const note = detail?.slice(0, 300) ?? null;
  await tx`
    INSERT INTO economy.iap_transactions (platform, store_transaction_id, environment, provider, original_transaction_id,
      product_id, user_id, intent_id, status, detail, evidence_sha256, purchased_at, revoked_at)
    VALUES (${ref.platform}, ${txId}, ${environment}, 'apple', ${v.originalTransactionId}, ${productId}, ${owner},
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

  if (input.callerUserId && owner && owner !== input.callerUserId)
    return { status: 'OTHER_ACCOUNT', transactionId: txId, productId };
  return { status, transactionId: txId, productId, ...(detail ? { detail } : {}) };
}

/** Verify, then settle in a transaction of its own (the store-notification path, IAP-04). */
export async function recordAppleTransaction(
  sql: Sql,
  verifier: AppleVerifier,
  input: {
    signedTransaction: string;
    source: 'client' | 'notification';
    callerUserId: string | null;
    storeEnvironment: StoreEnvironment;
    now: number;
    config?: GameConfig;
  },
): Promise<AppleTransactionResult> {
  await requireLedger(sql);
  const v = await verifyAppleTransaction(verifier, input.signedTransaction, input.storeEnvironment);
  return sql.begin((tx) => settleAppleTransaction(tx, v, input));
}
