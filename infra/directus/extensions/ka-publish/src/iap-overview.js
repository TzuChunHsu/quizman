// Native purchase overview projection (IAP-07, docs/IAP_03_07.md). Pure helpers so they can be tested without
// Directus. The API sends the self-hosted purchase ledger (held transactions first), the store notification inbox and
// the Sandbox tester list; every row here is read-only. Nothing in these collections can grant, refund or change a
// tester: the Owner changes testers through ops_admin_requests (iap_tester_add / iap_tester_remove).

export const TRANSACTIONS_COLLECTION = 'ops_iap_transactions';
export const NOTIFICATIONS_COLLECTION = 'ops_iap_notifications';
export const TESTERS_COLLECTION = 'ops_iap_testers';

export const TX_STATUS_TEXT = {
  VERIFIED: '已驗證，尚未發放（保留待查）',
  GRANTED: '已發放',
  REFUNDED: '已退款',
  REJECTED: '已拒絕',
};
export const OUTCOME_TEXT = {
  SETTLED: '已處理',
  HELD: '保留待查',
  IGNORED: '不需處理',
  REVIEW: '需要人工確認',
};
const ENV_TEXT = { PRODUCTION: '正式', SANDBOX: '測試（Sandbox）' };
const SOURCE_TEXT = { webhook: '即時通知', history: '補收（通知歷史）' };

const known = (map, key, what) => {
  if (!Object.prototype.hasOwnProperty.call(map, key)) throw new Error(`iap overview: unknown ${what} ${key}`);
  return map[key];
};

/** Ledger rows; the id is the store's own key, so a row keeps its id while its status moves forward. */
export function transactionRows(data, syncedAt) {
  return (data?.transactions ?? []).map((t) => ({
    id: `${t.platform}|${t.environment}|${t.storeTransactionId}`,
    environment: known(ENV_TEXT, t.environment, 'environment'),
    store_transaction_id: t.storeTransactionId,
    product_id: t.productId,
    user_id: t.userId ?? null,
    status: t.status,
    status_label: known(TX_STATUS_TEXT, t.status, 'status'),
    detail: t.detail ?? '',
    purchased_at: t.purchasedAt ?? null,
    created_at: t.createdAt,
    updated_at: t.updatedAt,
    reconcile_attempts: t.reconcileAttempts ?? 0,
    next_reconcile_at: t.nextReconcileAt ?? null,
    needs_review: t.needsReview === true,
    synced_at: syncedAt,
  }));
}

export function notificationRows(data, syncedAt) {
  return (data?.notifications ?? []).map((n) => ({
    id: n.notificationUuid,
    environment: known(ENV_TEXT, n.environment, 'environment'),
    notification_type: n.type,
    subtype: n.subtype ?? '',
    store_transaction_id: n.storeTransactionId ?? null,
    received_at: n.receivedAt,
    source: known(SOURCE_TEXT, n.source, 'source'),
    outcome: n.outcome,
    outcome_label: known(OUTCOME_TEXT, n.outcome, 'outcome'),
    detail: n.detail ?? '',
    synced_at: syncedAt,
  }));
}

export function testerRows(data, syncedAt) {
  return (data?.testers ?? []).map((t) => ({
    id: t.userId,
    user_id: t.userId,
    nickname: t.nickname ?? '',
    note: t.note ?? '',
    active: !t.revokedAt,
    added_at: t.addedAt,
    revoked_at: t.revokedAt ?? null,
    synced_at: syncedAt,
  }));
}
