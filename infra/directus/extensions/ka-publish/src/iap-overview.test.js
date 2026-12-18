import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notificationRows, testerRows, transactionRows } from './iap-overview.js';

const at = '2026-12-18T00:00:00.000Z';
const data = {
  transactions: [
    {
      platform: 'app_store',
      environment: 'SANDBOX',
      storeTransactionId: '2000000001',
      productId: 'gems_60',
      userId: null,
      status: 'VERIFIED',
      detail: 'no account binding',
      purchasedAt: at,
      createdAt: at,
      updatedAt: at,
      reconcileAttempts: 3,
      nextReconcileAt: at,
      needsReview: true,
    },
  ],
  notifications: [
    {
      notificationUuid: '9f6914b2-dd9f-4a73-bd85-e11303fa4368',
      environment: 'PRODUCTION',
      type: 'REFUND',
      subtype: null,
      storeTransactionId: '2000000001',
      receivedAt: at,
      source: 'history',
      outcome: 'REVIEW',
      detail: null,
    },
  ],
  testers: [{ userId: 'u-1', nickname: '玩家A', note: 'TestFlight', addedAt: at, revokedAt: null }],
};

test('rows carry labels in Traditional Chinese and keep the store key as id', () => {
  const [t] = transactionRows(data, at);
  assert.equal(t.id, 'app_store|SANDBOX|2000000001');
  assert.equal(t.status_label, '已驗證，尚未發放（保留待查）');
  assert.equal(t.environment, '測試（Sandbox）');
  assert.equal(t.needs_review, true);
  const [n] = notificationRows(data, at);
  assert.equal(n.outcome_label, '需要人工確認');
  assert.equal(n.source, '補收（通知歷史）');
  const [s] = testerRows(data, at);
  assert.equal(s.active, true);
  assert.equal(s.synced_at, at);
});

test('an unknown status, outcome, source or environment is refused, not shown under a wrong label', () => {
  assert.throws(() => transactionRows({ transactions: [{ ...data.transactions[0], status: 'PAID' }] }, at));
  assert.throws(() => notificationRows({ notifications: [{ ...data.notifications[0], outcome: 'OK' }] }, at));
  assert.throws(() => notificationRows({ notifications: [{ ...data.notifications[0], source: 'x' }] }, at));
  assert.throws(() => transactionRows({ transactions: [{ ...data.transactions[0], environment: 'Xcode' }] }, at));
  assert.deepEqual(transactionRows({}, at), []);
});

test('no field names verification material, and nothing carries signed data or digests', () => {
  const rows = [...transactionRows(data, at), ...notificationRows(data, at), ...testerRows(data, at)];
  for (const r of rows)
    for (const k of Object.keys(r)) assert.doesNotMatch(k, /apple|cert|anchor|key|signature|signed|sha|evidence/i);
});
