/**
 * IAP-03, IAP-04 and IAP-06 (ADR 0032) against real PostgreSQL, in a deployment that takes PRODUCTION store events:
 * Sandbox testers (Owner admin actions and the settlement rule), App Store Server Notifications V2 (inbox, dedupe,
 * settlement, review types, retries) and reconciliation (held transactions and notification history). Verifiers and
 * the App Store Server API are fakes: the "signed" payloads are unsigned JWS-shaped strings. Apple's signature, chain
 * and OCSP checks are covered by test/apple-verifier.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AppStoreServerApi } from '../src/services/apple/server-api';
import { AppStoreServerApiError } from '../src/services/apple/server-api';
import type { AppleEnvironment, AppleVerifier, AppleVerifyOutcome } from '../src/services/apple/verifier';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { backoffMs, reconcileHeld, sweepNotificationHistory, type IapJobDeps } from '../src/jobs/iap-reconcile';
import { checkAppTransaction, createPurchaseIntent, recordAppleTransaction } from '../src/services/iap-apple';
import { handleAppleNotification } from '../src/services/iap-notifications';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

const b64u = (s: string) => Buffer.from(s).toString('base64url');
const fake = (payload: object) => `h.${b64u(JSON.stringify(payload))}.s`;
const decode = (jws: string) =>
  JSON.parse(Buffer.from(jws.split('.')[1]!, 'base64url').toString()) as Record<string, any>;

/** Fake verifier: accepts only its own environment; `verdict` simulates a refused or unfinished check. */
const fakeVerifier = (environment: AppleEnvironment): AppleVerifier => {
  const check = async <T>(jws: string, envOf: (p: any) => unknown): Promise<AppleVerifyOutcome<T>> => {
    const p = decode(jws);
    if (p.verdict) return { ok: false, kind: p.verdict, status: 'fake' };
    if (envOf(p) !== environment) return { ok: false, kind: 'REJECTED', status: 'environment' };
    return { ok: true, payload: p as T };
  };
  return {
    environment,
    verifyTransaction: (jws) => check(jws, (p) => p.environment),
    verifyNotification: (jws) => check(jws, (p) => p.data?.environment),
  };
};
const production = fakeVerifier('Production');
const sandbox = fakeVerifier('Sandbox');
const verifiers = { primary: production, sandbox };

let h: Harness;
const owner = uid();
const ops = uid();
const RELEASE = 'r-iap-ops-1';
let seq = 5000;

beforeAll(async () => {
  h = await setup('iap_operations', {
    overrides: {
      operatingMode: 'SINGLE_OWNER',
      storeEnvironment: 'PRODUCTION',
      appleVerifier: production,
      appleSandboxVerifier: sandbox,
    },
  });
  const config = { ...TEST_CONFIG_LAYER, shop: { iap: { enabled: true, provider: 'revenuecat' } } };
  await publishSynthetic(h, { releaseId: RELEASE, seq: 1, config: config as never });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops}, 'OPS')`;
}, 60_000);
afterAll(async () => h?.close());

const txn = (fields: Record<string, unknown> = {}) =>
  fake({
    transactionId: `ops-${seq++}`,
    originalTransactionId: 'orig-ops',
    productId: 'gems_60',
    bundleId: 'com.quizman.app',
    environment: 'Sandbox',
    purchaseDate: h.clock.now(),
    inAppOwnershipType: 'PURCHASED',
    ...fields,
  });
const notification = (type: string, signedTransactionInfo: string | null, extra: Record<string, unknown> = {}) =>
  fake({
    notificationType: type,
    notificationUUID: randomUUID(),
    signedDate: h.clock.now(),
    data: {
      environment: signedTransactionInfo ? decode(signedTransactionInfo).environment : 'Sandbox',
      bundleId: 'com.quizman.app',
      ...(signedTransactionInfo ? { signedTransactionInfo } : {}),
    },
    ...extra,
  });
const txIdOf = (signed: string) => decode(signed).transactionId as string;

async function player(guest = false) {
  const id = uid();
  const tok = await token(h, id, { guest });
  await call(h, 'GET', '/v1/me', { token: tok });
  return { id, tok };
}
const gems = async (userId: string) =>
  Number(
    (
      await h.admin<{ balance: string }[]>`
        SELECT balance::text FROM economy.wallets WHERE user_id = ${userId} AND currency = 'gems'`
    )[0]?.balance ?? 0,
  );
const intentFor = (userId: string) =>
  h.api.begin((tx) =>
    createPurchaseIntent(tx, {
      userId,
      platform: 'app_store',
      productId: 'gems_60',
      environment: 'PRODUCTION',
      releaseId: RELEASE,
      now: h.clock.now(),
    }),
  );
const ledger = async (txId: string, environment = 'SANDBOX') =>
  (
    await h.admin<
      { status: string; user_id: string | null; next_reconcile_at: Date | null; reconcile_attempts: number }[]
    >`
      SELECT status, user_id, next_reconcile_at, reconcile_attempts FROM economy.iap_transactions
      WHERE platform = 'app_store' AND store_transaction_id = ${txId} AND environment = ${environment}`
  )[0];
const record = (signed: string, callerUserId: string | null) =>
  recordAppleTransaction(h.api, verifiers, {
    signedTransaction: signed,
    source: 'client',
    callerUserId,
    storeEnvironment: 'PRODUCTION',
    now: h.clock.now(),
  });
const notify = (signedPayload: string, source: 'webhook' | 'history' = 'webhook') =>
  handleAppleNotification(h.api, verifiers, signedPayload, {
    storeEnvironment: 'PRODUCTION',
    source,
    now: h.clock.now(),
  });

const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'TestFlight tester (test)', params: {}, idempotencyKey: idemKey('tst'), ...b },
    SECRETS.publishSigning,
  );
async function setTester(userId: string, add: boolean) {
  const r = await act({ action: add ? 'iap_tester_add' : 'iap_tester_remove', targetId: userId, requestedBy: owner });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  if (r.body.data.status === 'EXECUTED') return r.body.data.result;
  expect(r.body.data.status).toBe('AWAITING_CONFIRMATION');
  const done = await signedCall(
    h,
    'POST',
    `/internal/admin/actions/${r.body.data.requestId}/owner`,
    { owner, decision: 'CONFIRM', phrase: r.body.data.result.confirmPhrase },
    SECRETS.publishSigning,
  );
  expect(done.status, JSON.stringify(done.body.error)).toBe(200);
  expect(done.body.data.status).toBe('EXECUTED');
  return done.body.data.result;
}

/** A fake App Store Server API that serves transactions from a map and a notification history list. */
function fakeApi(
  environment: AppleEnvironment,
  store: Map<string, string>,
  history: string[][] = [],
): AppStoreServerApi {
  return {
    environment,
    async getTransactionInfo(id) {
      const signed = store.get(id);
      if (signed === 'FAIL') throw new AppStoreServerApiError('RETRYABLE', 503, 'down');
      if (!signed) throw new AppStoreServerApiError('NOT_FOUND', 404, 'not found');
      return signed;
    },
    async getNotificationHistory({ paginationToken }) {
      const page = Number(paginationToken ?? 0);
      return {
        signedPayloads: history[page] ?? [],
        hasMore: page + 1 < history.length,
        paginationToken: page + 1 < history.length ? String(page + 1) : null,
      };
    },
    async requestTestNotification() {
      return 'token';
    },
  };
}
const jobDeps = (api: AppStoreServerApi | null): IapJobDeps => ({
  verifiers,
  serverApi: async (env) => (api && api.environment === env ? api : null),
  storeEnvironment: 'PRODUCTION',
});
const log = () => undefined;

describe('IAP-03 Sandbox testers', () => {
  it('only the Owner may change the list; guests cannot be testers; removing is immediate', async () => {
    const a = await player();
    const notOwner = await act({ action: 'iap_tester_add', targetId: a.id, requestedBy: ops });
    expect(notOwner.status).toBe(403);
    const g = await player(true);
    const guest = await act({ action: 'iap_tester_add', targetId: g.id, requestedBy: owner });
    const guestDone =
      guest.body.data?.status === 'AWAITING_CONFIRMATION'
        ? await signedCall(
            h,
            'POST',
            `/internal/admin/actions/${guest.body.data.requestId}/owner`,
            { owner, decision: 'CONFIRM', phrase: guest.body.data.result.confirmPhrase },
            SECRETS.publishSigning,
          )
        : guest;
    expect(guestDone.body.error?.code).toBe('VALIDATION_FAILED');

    expect(await setTester(a.id, true)).toEqual({ userId: a.id, tester: true, changed: true });
    const removal = await act({ action: 'iap_tester_remove', targetId: a.id, requestedBy: owner });
    expect(removal.body.data.status).toBe('EXECUTED'); // a kill switch: no confirmation
    expect(removal.body.data.result).toEqual({ userId: a.id, tester: false, changed: true });
    h.clock.advance(60 * 60_000); // past the double-click guard for the same action and target
    expect(await setTester(a.id, true)).toMatchObject({ changed: true });
    const [row] = await h.admin<{ revoked_at: Date | null }[]>`
      SELECT revoked_at FROM economy.iap_sandbox_testers WHERE user_id = ${a.id}`;
    expect(row?.revoked_at).toBeNull();
    await expect(h.admin`DELETE FROM economy.iap_sandbox_testers WHERE user_id = ${a.id}`).rejects.toThrow();
  });

  it('a Sandbox purchase under a PRODUCTION deployment is held for a non-tester and granted after the Owner adds them', async () => {
    const a = await player();
    const intent = await intentFor(a.id);
    const signed = txn({ appAccountToken: intent.appAccountToken });
    const before = await gems(a.id);
    expect(await record(signed, a.id)).toMatchObject({
      status: 'VERIFIED',
      detail: 'Sandbox purchase from an account that is not a Sandbox tester',
    });
    expect(await gems(a.id)).toBe(before);
    const held = await ledger(txIdOf(signed));
    expect(held).toMatchObject({ status: 'VERIFIED', user_id: null, reconcile_attempts: 0 });
    expect(held?.next_reconcile_at?.getTime()).toBe(h.clock.now() + 5 * 60_000);

    await setTester(a.id, true);
    h.clock.advance(6 * 60_000);
    const api = fakeApi('Sandbox', new Map([[txIdOf(signed), signed]]));
    expect(await reconcileHeld(h.api, jobDeps(api), h.clock.now(), log)).toMatchObject({ settled: 1 });
    expect(await gems(a.id)).toBe(before + 60);
    expect(await ledger(txIdOf(signed))).toMatchObject({ status: 'GRANTED', user_id: a.id, next_reconcile_at: null });
    const sources = await h.admin<{ source: string }[]>`
      SELECT source FROM economy.iap_transaction_events WHERE store_transaction_id = ${txIdOf(signed)} ORDER BY id`;
    expect(sources.map((s) => s.source)).toEqual(['client', 'reconcile']);
  });

  it('a tester settles a Sandbox purchase at once; a Production transaction never goes to the Sandbox verifier', async () => {
    const a = await player();
    await setTester(a.id, true);
    const before = await gems(a.id);
    expect((await record(txn({}), a.id)).status).toBe('GRANTED');
    expect(await gems(a.id)).toBe(before + 60);
    const prod = txn({ environment: 'Production' });
    expect((await record(prod, a.id)).status).toBe('GRANTED');
    expect((await ledger(txIdOf(prod), 'PRODUCTION'))?.status).toBe('GRANTED');
  });
});

describe('IAP-03 AppTransaction check', () => {
  it('reports the install environment and tester status; refuses a forged payload; the route stays closed', async () => {
    const a = await player();
    await setTester(a.id, true);
    const v: AppleVerifier = {
      ...sandbox,
      async verifyAppTransaction(jws) {
        const p = decode(jws);
        return p.verdict ? { ok: false, kind: p.verdict, status: 'fake' } : { ok: true, payload: p as never };
      },
    };
    const signed = fake({ receiptType: 'Sandbox', applicationVersion: '42', originalApplicationVersion: '1' });
    expect(await checkAppTransaction(h.api, v, signed, a.id)).toEqual({
      environment: 'SANDBOX',
      appVersion: '42',
      originalAppVersion: '1',
      sandboxTester: true,
    });
    expect((await checkAppTransaction(h.api, v, fake({ receiptType: 'Xcode' }), uid())).environment).toBe('XCODE');
    await expect(checkAppTransaction(h.api, v, fake({ verdict: 'REJECTED' }), a.id)).rejects.toMatchObject({
      code: 'SIGNATURE_INVALID',
    });
    const res = await call(h, 'POST', '/v1/iap/app-transaction', {
      token: a.tok,
      body: { signedAppTransaction: signed },
    });
    expect(res.body.error?.code).toBe('FEATURE_UNAVAILABLE'); // provider is RevenueCat
  });
});

describe('IAP-04 App Store Server Notifications', () => {
  it('settles a one-time charge once, ignores a repeat and reverses it on REFUND', async () => {
    const a = await player();
    await setTester(a.id, true);
    const intent = await intentFor(a.id);
    const signed = txn({ appAccountToken: intent.appAccountToken });
    const before = await gems(a.id);
    const charge = notification('ONE_TIME_CHARGE', signed);
    expect(await notify(charge)).toMatchObject({ outcome: 'SETTLED', duplicate: false, transactionId: txIdOf(signed) });
    expect(await notify(charge)).toMatchObject({ outcome: 'IGNORED', duplicate: true });
    expect(await gems(a.id)).toBe(before + 60);
    const refund = notification('REFUND', txn({ transactionId: txIdOf(signed), revocationDate: h.clock.now() }));
    expect(await notify(refund)).toMatchObject({ outcome: 'SETTLED' });
    expect(await gems(a.id)).toBe(before);
    expect((await ledger(txIdOf(signed)))?.status).toBe('REFUNDED');
    const rows = await h.admin<{ notification_type: string; outcome: string; source: string }[]>`
      SELECT notification_type, outcome, source FROM economy.iap_store_notifications
      WHERE store_transaction_id = ${txIdOf(signed)} ORDER BY received_at, notification_type`;
    expect(rows.map((r) => r.notification_type).sort()).toEqual(['ONE_TIME_CHARGE', 'REFUND']);
    await expect(h.admin`UPDATE economy.iap_store_notifications SET outcome = 'IGNORED'`).rejects.toThrow();
  });

  it('records TEST and review types without settling; a charge with no binding is held', async () => {
    expect(await notify(notification('TEST', null))).toMatchObject({ outcome: 'IGNORED', duplicate: false });
    const reversed = await notify(notification('REFUND_REVERSED', txn({})));
    expect(reversed.outcome).toBe('REVIEW');
    expect(await ledger(reversed.transactionId!)).toBeUndefined();
    const held = await notify(notification('ONE_TIME_CHARGE', txn({})));
    expect(held.outcome).toBe('HELD');
    expect((await ledger(held.transactionId!))?.status).toBe('VERIFIED');
  });

  it('a notification that cannot be verified now is not recorded (Apple retries); a forged one is refused', async () => {
    const retry = notification('ONE_TIME_CHARGE', txn({ verdict: 'RETRYABLE' }));
    await expect(notify(retry)).rejects.toMatchObject({ code: 'TEMPORARY_UNAVAILABLE' });
    const uuid = decode(retry).notificationUUID;
    expect(await h.admin`SELECT 1 FROM economy.iap_store_notifications WHERE notification_uuid = ${uuid}`).toEqual([]);
    await expect(notify(fake({ verdict: 'REJECTED' }))).rejects.toMatchObject({ code: 'SIGNATURE_INVALID' });
    // a Production notification claimed as Sandbox reaches the Sandbox verifier, which refuses it
    const forged = fake({
      notificationType: 'ONE_TIME_CHARGE',
      notificationUUID: randomUUID(),
      data: { environment: 'Sandbox', signedTransactionInfo: txn({ environment: 'Production' }) },
    });
    expect((await notify(forged)).outcome).toBe('REVIEW');
  });

  it('the webhook answers 200 with the outcome, 401 for a forged payload and 400 for a malformed body', async () => {
    const res = await call(h, 'POST', '/webhooks/apple', { body: { signedPayload: notification('TEST', null) } });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ outcome: 'IGNORED', duplicate: false });
    const forged = await call(h, 'POST', '/webhooks/apple', { body: { signedPayload: fake({ verdict: 'REJECTED' }) } });
    expect(forged.status).toBe(401);
    const bad = await call(h, 'POST', '/webhooks/apple', { body: { nope: 1 } });
    expect(bad.status).toBe(400);
  });
});

describe('IAP-06 reconciliation', () => {
  it('backs off while Apple fails and stops after the last attempt', async () => {
    const a = await player();
    const signed = txn({ appAccountToken: (await intentFor(a.id)).appAccountToken });
    await record(signed, a.id); // not a tester: held
    const api = fakeApi('Sandbox', new Map([[txIdOf(signed), 'FAIL']]));
    for (let attempt = 1; attempt <= 12; attempt++) {
      const row = await ledger(txIdOf(signed));
      h.clock.t = row!.next_reconcile_at!.getTime();
      await reconcileHeld(h.api, jobDeps(api), h.clock.now(), log);
      const after = await ledger(txIdOf(signed));
      expect(after?.reconcile_attempts).toBe(attempt);
      if (attempt < 12) expect(after!.next_reconcile_at!.getTime()).toBe(h.clock.now() + backoffMs(attempt));
      else expect(after?.next_reconcile_at).toBeNull();
    }
    expect(backoffMs(1)).toBe(5 * 60_000);
    expect(backoffMs(20)).toBe(24 * 3600_000);
  });

  it('without a configured API nothing is fetched, and the attempt still counts', async () => {
    const a = await player();
    const signed = txn({ appAccountToken: (await intentFor(a.id)).appAccountToken });
    await record(signed, a.id);
    h.clock.advance(6 * 60_000);
    expect(await reconcileHeld(h.api, jobDeps(null), h.clock.now(), log)).toMatchObject({ unconfigured: 1 });
    expect((await ledger(txIdOf(signed)))?.reconcile_attempts).toBe(1);
  });

  it('the history sweep handles missed notifications once, across pages', async () => {
    const a = await player();
    await setTester(a.id, true);
    const signed = txn({ appAccountToken: (await intentFor(a.id)).appAccountToken });
    const missed = notification('ONE_TIME_CHARGE', signed);
    const seen = notification('TEST', null);
    await notify(seen);
    const before = await gems(a.id);
    const api = fakeApi('Sandbox', new Map(), [[seen], [missed]]);
    expect(await sweepNotificationHistory(h.api, jobDeps(api), h.clock.now(), log)).toMatchObject({
      pages: 2,
      seen: 2,
      handled: 1,
      failed: 0,
    });
    expect(await gems(a.id)).toBe(before + 60);
    expect(await sweepNotificationHistory(h.api, jobDeps(api), h.clock.now(), log)).toMatchObject({ handled: 0 });
    const [row] = await h.admin<{ source: string }[]>`
      SELECT source FROM economy.iap_store_notifications WHERE notification_uuid = ${decode(missed).notificationUUID}`;
    expect(row?.source).toBe('history');
  });
});

describe('IAP-07 CMS overview', () => {
  it('is signed, lists held and settled transactions, notifications and testers, and carries no evidence', async () => {
    const unsigned = await call(h, 'GET', '/internal/iap/overview');
    expect(unsigned.status).toBe(401);
    const r = await signedCall(h, 'GET', '/internal/iap/overview', undefined, SECRETS.publishSigning);
    expect(r.status).toBe(200);
    const o = r.body.data;
    expect(o).toMatchObject({ ledger: true, operations: true });
    expect(o.transactions.some((t: { status: string }) => t.status === 'VERIFIED')).toBe(true);
    expect(o.transactions.some((t: { status: string }) => t.status === 'GRANTED')).toBe(true);
    expect(o.notifications.length).toBeGreaterThan(0);
    expect(o.testers.length).toBeGreaterThan(0);
    const text = JSON.stringify(o);
    expect(text).not.toMatch(/evidence|sha256|signedTransaction|signedPayload|"h\./i);
  });
});
