/**
 * Google Play adapter of the purchase ledger (ADR 0040). The app sends only a purchase token; Google's own answer for
 * that token names the product, the order, the state and the purchase intent, and ./iap-ledger.ts settles it.
 *
 * - The transaction id is Google's order id, the number on the player's receipt. A purchase without one (a promotion)
 *   uses a digest of its token.
 * - A pending purchase (cash at a shop) is not recorded: Google notifies again once it is paid.
 * - A granted purchase is acknowledged here; the app then consumes it. A held one is not acknowledged, so Google gives
 *   the money back after three days if nobody resolves it.
 * - Real-time Developer Notifications only say which token to look up again, so a forged one could never grant anything;
 *   they are authenticated anyway (./google/push-auth.ts) and recorded in economy.iap_store_notifications.
 */
import type { Sql } from '@ka/db';
import { ApiError, sha256, type GameConfig } from '@ka/shared';
import { PlayApiError, type PlayApi, type PlayPurchase } from './google/play-api';
import {
  settleStoreTransaction,
  type EvidenceSource,
  type StoreTransactionResult,
  type VerifiedStoreTransaction,
} from './iap-ledger';
import type { NotificationResult } from './iap-notifications';
import type { StoreEnvironment } from './store-settlement';

type Log = (level: 'info' | 'warn' | 'error', msg: string, fields?: Record<string, unknown>) => void;

export interface GoogleSettleInput {
  callerUserId: string | null;
  storeEnvironment: StoreEnvironment;
  now: number;
  config?: GameConfig;
}

/** `acknowledged`: Google already knows the purchase was delivered */
type VerifiedGooglePurchase = VerifiedStoreTransaction & { acknowledged: boolean };

/** Ask Google about a token. Null while the payment has not finished; not genuine or not ours throws. */
export async function verifyGooglePurchase(
  api: PlayApi,
  token: string,
  storeEnvironment: StoreEnvironment,
  voidedAt: Date | null = null,
): Promise<VerifiedGooglePurchase | null> {
  let p: PlayPurchase;
  try {
    p = await api.getPurchase(token);
  } catch (e) {
    if (e instanceof PlayApiError && e.kind === 'RETRYABLE')
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'purchase verification could not finish; try again');
    // a refused request is our setup (package name, service account rights), not the player's purchase
    if (e instanceof PlayApiError && e.status !== 400 && e.kind === 'REJECTED')
      throw new ApiError('FEATURE_UNAVAILABLE', 'Google Play verification is not set up');
    throw new ApiError('SIGNATURE_INVALID', 'the store transaction could not be verified');
  }
  const state = p.purchaseStateContext?.purchaseState;
  const line = p.productLineItem?.length === 1 ? p.productLineItem[0] : undefined;
  const productId = line?.productId;
  const evidence = await sha256(token);
  if (!productId || productId.length > 128 || (p.orderId?.length ?? 0) > 128)
    throw new ApiError('VALIDATION_FAILED', 'the store transaction has no usable order or product id');
  // multi-quantity purchases stay off in Play Console: one purchase is always one product
  if ((line.productOfferDetails?.quantity ?? 1) !== 1)
    throw new ApiError('VALIDATION_FAILED', 'multi-quantity purchases are not supported');
  if (state === 'PENDING') return null;
  if (state !== 'PURCHASED' && state !== 'CANCELLED')
    throw new ApiError('VALIDATION_FAILED', `purchase state ${String(state)} is not known`);
  const environment: StoreEnvironment = p.testPurchaseContext ? 'SANDBOX' : 'PRODUCTION';
  if (environment === 'PRODUCTION' && storeEnvironment !== 'PRODUCTION')
    throw new ApiError('VALIDATION_FAILED', 'store environment PRODUCTION is not accepted here');
  const completed = p.purchaseCompletionTime ? new Date(p.purchaseCompletionTime) : null;
  return {
    ref: { platform: 'play_store', txId: p.orderId || `token:${evidence}`, environment },
    productId,
    appAccountToken: p.obfuscatedExternalAccountId?.toLowerCase() ?? null,
    originalTransactionId: null,
    purchasedAt: completed && !Number.isNaN(completed.getTime()) ? completed : null,
    revokedAt: state === 'CANCELLED' ? (voidedAt ?? new Date()) : voidedAt,
    familyShared: false,
    evidence,
    acknowledged: p.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  };
}

/** Verify a token, settle it in a transaction of its own, and acknowledge it once granted. Null while unpaid. */
export async function recordGooglePurchase(
  sql: Sql,
  api: PlayApi,
  token: string,
  input: GoogleSettleInput & { source: EvidenceSource; voidedAt?: Date | null },
  log: Log,
): Promise<StoreTransactionResult | null> {
  const v = await verifyGooglePurchase(api, token, input.storeEnvironment, input.voidedAt ?? null);
  if (!v) return null;
  const out = await sql.begin((tx) => settleStoreTransaction(tx, v, input));
  await acknowledgeGranted(sql, api, token, v, log);
  return out;
}

/** Best effort: consuming in the app acknowledges too, and the next attempt (app or notification) tries again. */
async function acknowledgeGranted(
  sql: Sql,
  api: PlayApi,
  token: string,
  v: VerifiedGooglePurchase,
  log: Log,
): Promise<void> {
  if (v.acknowledged || v.revokedAt) return;
  const [row] = await sql<{ status: string }[]>`
    SELECT status FROM economy.iap_transactions
    WHERE platform = 'play_store' AND store_transaction_id = ${v.ref.txId} AND environment = ${v.ref.environment}`;
  if (row?.status !== 'GRANTED') return;
  try {
    await api.acknowledge(v.productId, token);
  } catch (e) {
    log('warn', 'google play acknowledge failed', {
      reason: e instanceof PlayApiError ? `${e.kind}:${e.status}` : 'error',
    });
  }
}

interface DeveloperNotification {
  packageName?: string;
  eventTimeMillis?: string | number;
  oneTimeProductNotification?: { notificationType?: number; purchaseToken?: string };
  voidedPurchaseNotification?: { purchaseToken?: string; productType?: number; refundType?: number };
  testNotification?: unknown;
}

/** A Pub/Sub message id as the uuid the notification inbox is keyed by. */
export async function messageUuid(messageId: string): Promise<string> {
  const h = await sha256(`play:${messageId}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * One Real-time Developer Notification. The purchase is settled first and the inbox row written after it: settlement is
 * idempotent, so a failure in between only means Pub/Sub delivers again. Throws TEMPORARY_UNAVAILABLE to be retried.
 */
export async function handleGoogleNotification(
  sql: Sql,
  api: PlayApi,
  message: { messageId: string; data: string },
  input: Omit<GoogleSettleInput, 'callerUserId'>,
  log: Log,
): Promise<NotificationResult> {
  const uuid = await messageUuid(message.messageId);
  const [seen] = await sql`SELECT 1 FROM economy.iap_store_notifications WHERE notification_uuid = ${uuid}::uuid`;
  if (seen) return { notificationUuid: uuid, outcome: 'IGNORED', duplicate: true };
  let n: DeveloperNotification;
  try {
    n = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(message.data), (c) => c.charCodeAt(0))));
  } catch {
    throw new ApiError('VALIDATION_FAILED', 'the notification is not readable');
  }
  if (n.packageName !== api.packageName) throw new ApiError('VALIDATION_FAILED', 'the notification is for another app');
  const eventAt = Number(n.eventTimeMillis);
  const signedAt = Number.isSafeInteger(eventAt) && eventAt > 0 ? new Date(eventAt) : null;
  const one = n.oneTimeProductNotification;
  const voided = n.voidedPurchaseNotification;
  let type = 'OTHER';
  let outcome: NotificationResult['outcome'] = 'IGNORED';
  let detail: string | null = 'not a one-time purchase event';
  let result: StoreTransactionResult | null = null;
  let environment: StoreEnvironment = input.storeEnvironment;
  let token: string | null = null;
  if (n.testNotification) {
    type = 'TEST';
    detail = 'test notification';
  } else if (one?.purchaseToken) {
    type = one.notificationType === 1 ? 'ONE_TIME_PRODUCT_PURCHASED' : 'ONE_TIME_PRODUCT_CANCELED';
    // 2 is a pending purchase that was never paid: nothing was granted for it
    if (one.notificationType === 1) token = one.purchaseToken;
    else detail = 'pending purchase cancelled before payment';
  } else if (voided?.purchaseToken && voided.productType === 2) {
    type = 'VOIDED_PURCHASE';
    if (voided.refundType === 1) token = voided.purchaseToken;
    else {
      outcome = 'REVIEW';
      detail = 'partial refund: needs a decision';
    }
  }
  if (token) {
    try {
      const v = await verifyGooglePurchase(
        api,
        token,
        input.storeEnvironment,
        type === 'VOIDED_PURCHASE' ? (signedAt ?? new Date(input.now)) : null,
      );
      if (!v) detail = 'the payment has not finished yet';
      else {
        environment = v.ref.environment;
        const settled = await sql.begin((tx) =>
          settleStoreTransaction(tx, v, { ...input, source: 'notification', callerUserId: null }),
        );
        await acknowledgeGranted(sql, api, token, v, log);
        result = settled;
        outcome = settled.status === 'VERIFIED' ? 'HELD' : 'SETTLED';
        detail = `${settled.status}${settled.detail ? `: ${settled.detail}` : ''}`;
      }
    } catch (e) {
      if (!(e instanceof ApiError) || e.code === 'TEMPORARY_UNAVAILABLE' || e.code === 'FEATURE_UNAVAILABLE') throw e;
      outcome = 'REVIEW';
      detail = `purchase refused: ${e.code}`;
    }
  }
  const evidence = await sha256(message.data);
  await sql`
    INSERT INTO economy.iap_store_notifications (notification_uuid, platform, environment, notification_type,
      store_transaction_id, signed_at, source, outcome, detail, evidence_sha256)
    VALUES (${uuid}::uuid, 'play_store', ${environment}, ${type}, ${result?.transactionId ?? null}, ${signedAt},
      'webhook', ${outcome}, ${detail?.slice(0, 300) ?? null}, ${evidence})
    ON CONFLICT DO NOTHING`;
  return {
    notificationUuid: uuid,
    outcome,
    duplicate: false,
    ...(result ? { transactionId: result.transactionId } : {}),
  };
}
