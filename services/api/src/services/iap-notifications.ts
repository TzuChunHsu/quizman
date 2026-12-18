/**
 * App Store Server Notifications V2 (IAP-04, ADR 0032). Apple posts a signed payload for one-time purchases, refunds,
 * revocations and the related review events. Each one is verified with the official library, deduplicated by its
 * notificationUUID in economy.iap_store_notifications (append-only, migration 0058), and, where it carries a signed
 * transaction, settled through the same provider-neutral service as the app's own report (iap-apple.ts). The inbox
 * row and the settlement commit together, so a notification is either fully handled or not recorded at all and Apple's
 * retry does the rest. The same handler processes Apple's notification history during reconciliation (IAP-06).
 *
 * Only signed data counts: nothing in the request body outside Apple's signature names an account, a product or an
 * amount. A notification that cannot be verified now (an OCSP or network failure) answers 503 so Apple retries; one
 * that is not genuine or not ours answers 401 and is not recorded.
 */
import type { Sql, TxSql } from '@ka/db';
import { ApiError, sha256, type GameConfig } from '@ka/shared';
import type { AppleNotification } from './apple/verifier';
import {
  acceptedEnvironments,
  environmentOf,
  settleAppleTransaction,
  verifierFor,
  verifyAppleTransaction,
  type AppleVerifiers,
  type VerifiedAppleTransaction,
} from './iap-apple';
import type { StoreEnvironment } from './store-settlement';
import { iapOperationsAvailable } from './schema-caps';

export type NotificationOutcome = 'SETTLED' | 'HELD' | 'IGNORED' | 'REVIEW';
export type NotificationSource = 'webhook' | 'history';

export interface NotificationResult {
  notificationUuid: string;
  outcome: NotificationOutcome;
  duplicate: boolean;
  transactionId?: string;
}

/** Types that carry a consumable purchase or its reversal and are settled. */
const SETTLE_TYPES = new Set(['ONE_TIME_CHARGE', 'REFUND', 'REVOKE']);
/**
 * Types recorded for a person to look at: a refund reversed or declined after REFUNDED (a terminal ledger state, so
 * nothing changes automatically) and Apple's consumption-information request (answering it is an Owner decision).
 */
const REVIEW_TYPES = new Set(['REFUND_REVERSED', 'REFUND_DECLINED', 'CONSUMPTION_REQUEST']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function notificationsAvailable(sql: Sql | TxSql): Promise<boolean> {
  return iapOperationsAvailable(sql);
}

export async function handleAppleNotification(
  sql: Sql,
  verifiers: AppleVerifiers,
  signedPayload: string,
  input: { storeEnvironment: StoreEnvironment; source: NotificationSource; now: number; config?: GameConfig },
): Promise<NotificationResult> {
  if (!verifiers.primary || !(await iapOperationsAvailable(sql)))
    throw new ApiError('FEATURE_UNAVAILABLE', 'App Store notifications are not configured');
  const accepted = acceptedEnvironments(input.storeEnvironment, verifiers);
  const verifier = verifierFor(verifiers, signedPayload)!;
  const verified = await verifier.verifyNotification(signedPayload);
  if (!verified.ok) {
    if (verified.kind === 'RETRYABLE')
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'notification verification could not finish; try again');
    throw new ApiError('SIGNATURE_INVALID', 'the notification could not be verified');
  }
  const n: AppleNotification = verified.payload;
  const uuid = typeof n.notificationUUID === 'string' ? n.notificationUUID.toLowerCase() : '';
  const type = typeof n.notificationType === 'string' ? n.notificationType : '';
  if (!UUID_RE.test(uuid) || !type || type.length > 64)
    throw new ApiError('VALIDATION_FAILED', 'the notification has no usable id or type');
  const environment = environmentOf(n.data?.environment);
  if (!environment || !accepted.includes(environment))
    throw new ApiError('VALIDATION_FAILED', `store environment ${String(n.data?.environment)} is not accepted here`);
  const subtype = typeof n.subtype === 'string' ? n.subtype.slice(0, 64) : null;
  const signedAt = typeof n.signedDate === 'number' ? new Date(n.signedDate) : null;
  const evidence = await sha256(signedPayload);

  const [seen] = await sql`SELECT 1 FROM economy.iap_store_notifications WHERE notification_uuid = ${uuid}::uuid`;
  if (seen) return { notificationUuid: uuid, outcome: 'IGNORED', duplicate: true };

  // The signed transaction inside is verified before the database transaction (verification may use the network).
  const signedTx = typeof n.data?.signedTransactionInfo === 'string' ? n.data.signedTransactionInfo : null;
  let tx: VerifiedAppleTransaction | null = null;
  let outcome: NotificationOutcome = 'IGNORED';
  let detail: string | null = null;
  if (type === 'TEST') detail = 'test notification';
  else if (SETTLE_TYPES.has(type) || REVIEW_TYPES.has(type)) {
    if (!signedTx) {
      outcome = 'REVIEW';
      detail = 'no signed transaction in the notification';
    } else {
      try {
        tx = await verifyAppleTransaction(verifier, signedTx, [environment]);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'TEMPORARY_UNAVAILABLE') throw e; // Apple retries
        outcome = 'REVIEW';
        detail = `signed transaction refused: ${e instanceof ApiError ? e.code : 'error'}`;
      }
      if (tx && REVIEW_TYPES.has(type)) {
        outcome = 'REVIEW';
        detail = `${type.toLowerCase().replace(/_/g, ' ')}: needs a decision`;
      }
    }
  } else detail = 'not a consumable purchase event';

  return sql.begin(async (db) => {
    await db`SELECT pg_advisory_xact_lock(hashtextextended(${`apple-notification:${uuid}`}, 0))`;
    const [again] = await db`SELECT 1 FROM economy.iap_store_notifications WHERE notification_uuid = ${uuid}::uuid`;
    if (again) return { notificationUuid: uuid, outcome: 'IGNORED' as const, duplicate: true };
    if (tx && SETTLE_TYPES.has(type)) {
      const r = await settleAppleTransaction(db, tx, {
        source: 'notification',
        callerUserId: null,
        now: input.now,
        config: input.config,
        storeEnvironment: input.storeEnvironment,
      });
      outcome = r.status === 'VERIFIED' ? 'HELD' : 'SETTLED';
      detail = `${r.status}${r.detail ? `: ${r.detail}` : ''}`;
    }
    await db`
      INSERT INTO economy.iap_store_notifications (notification_uuid, platform, environment, notification_type, subtype,
        store_transaction_id, signed_at, source, outcome, detail, evidence_sha256)
      VALUES (${uuid}::uuid, 'app_store', ${environment}, ${type}, ${subtype}, ${tx?.ref.txId ?? null}, ${signedAt},
        ${input.source}, ${outcome}, ${detail?.slice(0, 300) ?? null}, ${evidence})`;
    return {
      notificationUuid: uuid,
      outcome,
      duplicate: false,
      ...(tx ? { transactionId: tx.ref.txId } : {}),
    };
  });
}
