/**
 * Native purchase reconciliation (IAP-06, ADR 0032). Runs inside the scheduled tick:
 *
 * - {@link reconcileHeld}, every 5 minutes: transactions held as VERIFIED (no grant yet) are fetched again from the
 *   App Store Server API, verified with the official library and settled through the shared service with source
 *   'reconcile'. A transaction still held afterwards is retried with exponential backoff (5 minutes doubling, at most
 *   24 hours apart) and left for a person after {@link RECONCILE_MAX_ATTEMPTS} attempts.
 * - {@link sweepNotificationHistory}, hourly: Apple's notification history for the last 26 hours is read page by page
 *   and every notification not yet in the inbox is handled as if it had just arrived, so a missed webhook (outage,
 *   wrong URL) still settles purchases and refunds.
 * - {@link sweepVoidedPurchases}, hourly: Google Play's refunds and chargebacks of the last three days that the ledger
 *   does not show as refunded yet. A held Google purchase needs no retry here: the app sends it again, and Google gives
 *   the money back when it stays unacknowledged for three days.
 * - They report what needs a person (long-held transactions, REVIEW notifications) as warnings in the Worker log.
 *
 * Projection to the CMS needs no job here: every settlement writes its ops.projection_outbox row in the same database
 * transaction (store-settlement.ts), and the CMS pulls the outbox by cursor and retries on its own.
 */
import type { Sql } from '@ka/db';
import { ApiError, type GameConfig } from '@ka/shared';
import type { AppStoreServerApi } from '../services/apple/server-api';
import { AppStoreServerApiError } from '../services/apple/server-api';
import type { AppleEnvironment } from '../services/apple/verifier';
import { acceptedEnvironments, verifierFor, verifyAppleTransaction, type AppleVerifiers } from '../services/iap-apple';
import { settleStoreTransaction } from '../services/iap-ledger';
import { handleAppleNotification } from '../services/iap-notifications';
import { PlayApiError, type PlayApi } from '../services/google/play-api';
import { recordGooglePurchase } from '../services/iap-google';
import type { StoreEnvironment } from '../services/store-settlement';

export const RECONCILE_BATCH = 20;
export const RECONCILE_MAX_ATTEMPTS = 12;
export const RECONCILE_BASE_DELAY_MS = 5 * 60_000;
export const RECONCILE_MAX_DELAY_MS = 24 * 60 * 60_000;
export const HISTORY_WINDOW_MS = 26 * 60 * 60_000;
export const HISTORY_MAX_PAGES = 5;
/** Voided purchases are read this far back, so a day without the job loses nothing. */
export const VOIDED_WINDOW_MS = 3 * 24 * 60 * 60_000;
/** A transaction held longer than this is reported as needing a person. */
export const STALE_HELD_MS = 60 * 60_000;

export interface IapJobDeps {
  /** Google Play (ADR 0040); null or absent: no sweep of voided purchases */
  playApi?: PlayApi | null;
  verifiers: AppleVerifiers;
  serverApi: (environment: AppleEnvironment) => Promise<AppStoreServerApi | null>;
  storeEnvironment: StoreEnvironment;
  config?: () => Promise<GameConfig | undefined>;
}

type Log = (l: 'info' | 'warn' | 'error', m: string, f?: Record<string, unknown>) => void;

const appleEnv = (e: StoreEnvironment): AppleEnvironment => (e === 'PRODUCTION' ? 'Production' : 'Sandbox');

/** The delay before attempt `attempts + 1`. */
export const backoffMs = (attempts: number) =>
  Math.min(RECONCILE_BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1), RECONCILE_MAX_DELAY_MS);

/** Hourly, at minute 7 (away from the 5-minute analytics steps). */
export const historyDue = (now: number) => new Date(now).getUTCMinutes() === 7;
/** Every 5 minutes, offset by 2 minutes from the analytics steps. */
export const reconcileHeldDue = (now: number) => new Date(now).getUTCMinutes() % 5 === 2;

export async function reconcileHeld(sql: Sql, deps: IapJobDeps, now: number, log: Log) {
  await reportNeedsPerson(sql, now, log);
  if (!deps.verifiers.primary) return { skipped: 'not_configured' };
  const due = await sql<{ store_transaction_id: string; environment: StoreEnvironment; reconcile_attempts: number }[]>`
    SELECT store_transaction_id, environment, reconcile_attempts FROM economy.iap_transactions
    WHERE status = 'VERIFIED' AND platform = 'app_store' AND next_reconcile_at <= ${new Date(now)}
    ORDER BY next_reconcile_at LIMIT ${RECONCILE_BATCH}`;
  const accepted = acceptedEnvironments(deps.storeEnvironment, deps.verifiers);
  const config = await deps.config?.();
  const counts = { checked: 0, settled: 0, held: 0, failed: 0, unconfigured: 0 };
  for (const row of due) {
    counts.checked++;
    let still = true;
    try {
      const api = accepted.includes(row.environment) ? await deps.serverApi(appleEnv(row.environment)) : null;
      if (!api) {
        counts.unconfigured++;
      } else {
        const signed = await api.getTransactionInfo(row.store_transaction_id);
        const verifier = verifierFor(deps.verifiers, signed);
        if (!verifier) throw new ApiError('FEATURE_UNAVAILABLE', 'no verifier');
        const v = await verifyAppleTransaction(verifier, signed, [row.environment]);
        const r = await sql.begin((tx) =>
          settleStoreTransaction(tx, v, {
            source: 'reconcile',
            callerUserId: null,
            now,
            config,
            storeEnvironment: deps.storeEnvironment,
          }),
        );
        still = r.status === 'VERIFIED';
        if (still) counts.held++;
        else counts.settled++;
      }
    } catch (e) {
      counts.failed++;
      log('warn', 'iap reconcile attempt failed', {
        transactionId: row.store_transaction_id,
        reason:
          e instanceof AppStoreServerApiError ? `${e.kind}:${e.status}` : e instanceof ApiError ? e.code : 'error',
      });
    }
    if (still) {
      const attempts = row.reconcile_attempts + 1;
      const next = attempts >= RECONCILE_MAX_ATTEMPTS ? null : new Date(now + backoffMs(attempts));
      await sql`
        UPDATE economy.iap_transactions SET reconcile_attempts = ${attempts}, next_reconcile_at = ${next}
        WHERE platform = 'app_store' AND store_transaction_id = ${row.store_transaction_id}
          AND environment = ${row.environment} AND status = 'VERIFIED'`;
    }
  }
  return counts;
}

export async function sweepNotificationHistory(sql: Sql, deps: IapJobDeps, now: number, log: Log) {
  if (!deps.verifiers.primary) return { skipped: 'not_configured' };
  const config = await deps.config?.();
  const counts = { pages: 0, seen: 0, handled: 0, failed: 0 };
  for (const env of acceptedEnvironments(deps.storeEnvironment, deps.verifiers)) {
    const api = await deps.serverApi(appleEnv(env));
    if (!api) continue;
    let token: string | null = null;
    try {
      for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
        const p = await api.getNotificationHistory({
          startMs: now - HISTORY_WINDOW_MS,
          endMs: now,
          paginationToken: token,
        });
        counts.pages++;
        for (const signed of p.signedPayloads) {
          counts.seen++;
          try {
            const r = await handleAppleNotification(sql, deps.verifiers, signed, {
              storeEnvironment: deps.storeEnvironment,
              source: 'history',
              now,
              config,
            });
            if (!r.duplicate) counts.handled++;
          } catch (e) {
            counts.failed++;
            log('warn', 'iap history notification failed', { reason: e instanceof ApiError ? e.code : 'error' });
          }
        }
        if (!p.hasMore || !p.paginationToken) break;
        token = p.paginationToken;
      }
    } catch (e) {
      counts.failed++;
      log('warn', 'iap notification history unavailable', {
        environment: env,
        reason: e instanceof AppStoreServerApiError ? `${e.kind}:${e.status}` : 'error',
      });
    }
  }
  return counts;
}

export async function sweepVoidedPurchases(sql: Sql, deps: IapJobDeps, now: number, log: Log) {
  const api = deps.playApi;
  if (!api) return { skipped: 'not_configured' };
  const config = await deps.config?.();
  const counts = { seen: 0, refunded: 0, failed: 0 };
  let next: string | null = null;
  try {
    for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
      const r = await api.listVoided(now - VOIDED_WINDOW_MS, next);
      for (const p of r.purchases) {
        counts.seen++;
        if (!p.purchaseToken) continue;
        if (p.orderId) {
          const [done] = await sql`
            SELECT 1 FROM economy.iap_transactions
            WHERE platform = 'play_store' AND store_transaction_id = ${p.orderId} AND status IN ('REFUNDED', 'REJECTED')`;
          if (done) continue;
        }
        try {
          const voidedAt = new Date(Number(p.voidedTimeMillis) || now);
          const input = { source: 'reconcile', callerUserId: null, now, config, voidedAt } as const;
          await recordGooglePurchase(
            sql,
            api,
            p.purchaseToken,
            { ...input, storeEnvironment: deps.storeEnvironment },
            log,
          );
          counts.refunded++;
        } catch (e) {
          counts.failed++;
          log('warn', 'google play voided purchase failed', { reason: e instanceof ApiError ? e.code : 'error' });
        }
      }
      next = r.next;
      if (!next) break;
    }
  } catch (e) {
    counts.failed++;
    log('warn', 'google play voided purchases unavailable', {
      reason: e instanceof PlayApiError ? `${e.kind}:${e.status}` : 'error',
    });
  }
  return counts;
}

/** Warnings for what only a person can resolve; numbers only, no account or transaction ids in the log. */
async function reportNeedsPerson(sql: Sql, now: number, log: Log) {
  const [row] = await sql<{ held: number; stopped: number; review: number }[]>`
    SELECT
      (SELECT count(*)::int FROM economy.iap_transactions
        WHERE status = 'VERIFIED' AND created_at < ${new Date(now - STALE_HELD_MS)}) AS held,
      (SELECT count(*)::int FROM economy.iap_transactions
        WHERE status = 'VERIFIED' AND next_reconcile_at IS NULL AND reconcile_attempts >= ${RECONCILE_MAX_ATTEMPTS}) AS stopped,
      (SELECT count(*)::int FROM economy.iap_store_notifications
        WHERE outcome = 'REVIEW' AND received_at > ${new Date(now - 24 * 60 * 60_000)}) AS review`;
  if (row && (row.held || row.review))
    log('warn', 'iap needs review', {
      heldOverAnHour: row.held,
      reconcileStopped: row.stopped,
      reviewNotifications24h: row.review,
    });
}
