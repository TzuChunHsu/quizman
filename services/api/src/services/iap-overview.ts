/**
 * The native purchase overview for the CMS (IAP-07, ADR 0032): the self-hosted purchase ledger (including held
 * transactions and their reconciliation schedule), the App Store notification inbox and the Sandbox tester list.
 * Read-only and pulled by the CMS on a schedule (ka-publish iap-overview.js); nothing in it can be written back.
 * It carries no signed payload, evidence digest, key or certificate, only what an operator needs to follow up.
 */
import type { Sql } from '@ka/db';
import { iapLedgerAvailable, iapOperationsAvailable } from './schema-caps';
import { RECONCILE_MAX_ATTEMPTS, STALE_HELD_MS } from '../jobs/iap-reconcile';

export const OVERVIEW_LIMITS = { held: 500, recent: 300, notifications: 300, testers: 500 } as const;

export interface IapOverview {
  generatedAt: string;
  ledger: boolean;
  operations: boolean;
  transactions: {
    platform: string;
    environment: string;
    storeTransactionId: string;
    productId: string;
    userId: string | null;
    status: string;
    detail: string | null;
    purchasedAt: string | null;
    createdAt: string;
    updatedAt: string;
    reconcileAttempts: number;
    nextReconcileAt: string | null;
    needsReview: boolean;
  }[];
  notifications: {
    notificationUuid: string;
    environment: string;
    type: string;
    subtype: string | null;
    storeTransactionId: string | null;
    receivedAt: string;
    source: string;
    outcome: string;
    detail: string | null;
  }[];
  testers: {
    userId: string;
    nickname: string | null;
    note: string | null;
    addedAt: string;
    revokedAt: string | null;
  }[];
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export async function iapOverview(sql: Sql, now: number): Promise<IapOverview> {
  const ledger = await iapLedgerAvailable(sql);
  const operations = ledger && (await iapOperationsAvailable(sql));
  const out: IapOverview = {
    generatedAt: new Date(now).toISOString(),
    ledger,
    operations,
    transactions: [],
    notifications: [],
    testers: [],
  };
  if (!ledger) return out;
  const reconcile = operations
    ? sql`t.reconcile_attempts, t.next_reconcile_at`
    : sql`0 AS reconcile_attempts, NULL::timestamptz AS next_reconcile_at`;
  const rows = await sql<
    {
      platform: string;
      environment: string;
      store_transaction_id: string;
      product_id: string;
      user_id: string | null;
      status: string;
      detail: string | null;
      purchased_at: Date | null;
      created_at: Date;
      updated_at: Date;
      reconcile_attempts: number;
      next_reconcile_at: Date | null;
    }[]
  >`
    (SELECT t.platform, t.environment, t.store_transaction_id, t.product_id, t.user_id, t.status, t.detail,
            t.purchased_at, t.created_at, t.updated_at, ${reconcile}
       FROM economy.iap_transactions t WHERE t.status = 'VERIFIED'
       ORDER BY t.created_at DESC LIMIT ${OVERVIEW_LIMITS.held})
    UNION ALL
    (SELECT t.platform, t.environment, t.store_transaction_id, t.product_id, t.user_id, t.status, t.detail,
            t.purchased_at, t.created_at, t.updated_at, ${reconcile}
       FROM economy.iap_transactions t WHERE t.status <> 'VERIFIED'
       ORDER BY t.updated_at DESC LIMIT ${OVERVIEW_LIMITS.recent})`;
  out.transactions = rows.map((r) => ({
    platform: r.platform,
    environment: r.environment,
    storeTransactionId: r.store_transaction_id,
    productId: r.product_id,
    userId: r.user_id,
    status: r.status,
    detail: r.detail,
    purchasedAt: iso(r.purchased_at),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    reconcileAttempts: r.reconcile_attempts,
    nextReconcileAt: iso(r.next_reconcile_at),
    needsReview:
      r.status === 'VERIFIED' &&
      (now - r.created_at.getTime() > STALE_HELD_MS || r.reconcile_attempts >= RECONCILE_MAX_ATTEMPTS),
  }));
  if (!operations) return out;
  const notes = await sql<
    {
      notification_uuid: string;
      environment: string;
      notification_type: string;
      subtype: string | null;
      store_transaction_id: string | null;
      received_at: Date;
      source: string;
      outcome: string;
      detail: string | null;
    }[]
  >`
    SELECT notification_uuid, environment, notification_type, subtype, store_transaction_id, received_at, source,
           outcome, detail
    FROM economy.iap_store_notifications ORDER BY received_at DESC LIMIT ${OVERVIEW_LIMITS.notifications}`;
  out.notifications = notes.map((n) => ({
    notificationUuid: n.notification_uuid,
    environment: n.environment,
    type: n.notification_type,
    subtype: n.subtype,
    storeTransactionId: n.store_transaction_id,
    receivedAt: n.received_at.toISOString(),
    source: n.source,
    outcome: n.outcome,
    detail: n.detail,
  }));
  const testers = await sql<
    { user_id: string; nickname: string | null; note: string | null; added_at: Date; revoked_at: Date | null }[]
  >`
    SELECT s.user_id, p.nickname, s.note, s.added_at, s.revoked_at
    FROM economy.iap_sandbox_testers s LEFT JOIN game.profiles p ON p.user_id = s.user_id
    ORDER BY s.revoked_at IS NOT NULL, s.added_at DESC LIMIT ${OVERVIEW_LIMITS.testers}`;
  out.testers = testers.map((t) => ({
    userId: t.user_id,
    nickname: t.nickname,
    note: t.note,
    addedAt: t.added_at.toISOString(),
    revokedAt: iso(t.revoked_at),
  }));
  return out;
}
