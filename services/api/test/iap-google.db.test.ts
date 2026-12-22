/**
 * ADR 0040 against real PostgreSQL, in a deployment that takes PRODUCTION store events: Google Play purchases through
 * the public routes, Real-time Developer Notifications and the hourly sweep of voided purchases. Google is a fake map
 * of purchase tokens; the client that talks to it is covered by test/google-play.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { sweepVoidedPurchases, type IapJobDeps } from '../src/jobs/iap-reconcile';
import { PlayApiError, type PlayApi, type PlayPurchase, type VoidedPurchase } from '../src/services/google/play-api';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let seq = 1;
const purchases = new Map<string, PlayPurchase | PlayApiError>();
const acknowledged: string[] = [];
let voided: VoidedPurchase[] = [];
const playApi: PlayApi = {
  packageName: 'org.quizman.android',
  async getPurchase(t) {
    const p = purchases.get(t) ?? new PlayApiError('NOT_FOUND', 404);
    if (p instanceof PlayApiError) throw p;
    return p;
  },
  async acknowledge(_productId, t) {
    acknowledged.push(t);
  },
  listVoided: async () => ({ purchases: voided, next: null }),
};

const publish = async (enabled: boolean) => {
  const config = { ...TEST_CONFIG_LAYER, shop: { iap: { enabled } } };
  await publishSynthetic(
    h,
    { releaseId: `r-play-${seq}`, seq, config: config as never },
    seq > 1 ? `r-play-${seq - 1}` : null,
  );
  seq++;
};

beforeAll(async () => {
  h = await setup('iap_google', {
    overrides: { storeEnvironment: 'PRODUCTION', playApi, playPush: async (a) => a === 'Bearer google' },
  });
  await publish(true);
  await h.admin`INSERT INTO content.release_store_skus (release_id, platform, product_id, gems, visible)
    VALUES ('r-play-1', 'play_store', 'gems_60', 60, true) ON CONFLICT DO NOTHING`;
  await h.admin`INSERT INTO content.store_sku_history (platform, product_id, gems, first_release)
    VALUES ('play_store', 'gems_60', 60, 'r-play-1') ON CONFLICT DO NOTHING`;
}, 60_000);
afterAll(async () => h?.close());

async function player(guest = false) {
  const id = uid();
  const tok = await token(h, id, { guest });
  await call(h, 'GET', '/v1/me', { token: tok });
  return { id, tok };
}
const gems = async (tok: string) => (await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet.gems as number;
let n = 1;
/** Google's record of a purchase; returns its token. */
function sold(fields: Partial<PlayPurchase> = {}) {
  const t = `play-token-${n}`;
  purchases.set(t, {
    orderId: `GPA.${n++}`,
    productLineItem: [{ productId: 'gems_60', productOfferDetails: { quantity: 1 } }],
    purchaseStateContext: { purchaseState: 'PURCHASED' },
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    purchaseCompletionTime: new Date(h.clock.now()).toISOString(),
    ...fields,
  });
  return t;
}
const intent = (tok: string) =>
  call(h, 'POST', '/v1/iap/intents', {
    token: tok,
    idem: idemKey(),
    body: { platform: 'play_store', productId: 'gems_60' },
  });
const submit = (tok: string, purchaseToken: string) =>
  call(h, 'POST', '/v1/iap/transactions', {
    token: tok,
    idem: idemKey(),
    body: { platform: 'play_store', purchaseToken },
  });
let msg = 1;
const push = async (notification: Record<string, unknown>, opts: { id?: string; auth?: string } = {}) => {
  const data = btoa(
    JSON.stringify({
      version: '1.0',
      packageName: 'org.quizman.android',
      eventTimeMillis: `${h.clock.now()}`,
      ...notification,
    }),
  );
  const res = await h.app.request('/webhooks/google', {
    method: 'POST',
    headers: { Authorization: opts.auth ?? 'Bearer google', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { messageId: opts.id ?? `m-${msg++}`, data }, subscription: 's' }),
  });
  return { status: res.status, body: (await res.json()) as any };
};

describe('buying on Android', () => {
  it('intent, purchase, grant once, acknowledge once', async () => {
    const a = await player();
    const shop = await call(h, 'GET', '/v1/shop?includeItems=false', {
      token: a.tok,
      headers: { 'X-Client-Platform': 'android' },
    });
    expect(shop.body.data.purchasesEnabled).toBe(true);
    const i = await intent(a.tok);
    expect(i.status, JSON.stringify(i.body.error)).toBe(201);
    const t = sold({ obfuscatedExternalAccountId: i.body.data.appAccountToken });
    const all = await Promise.all(Array.from({ length: 5 }, () => submit(a.tok, t)));
    expect(all.map((r) => r.body.data.status)).toEqual(Array(5).fill('GRANTED'));
    expect(await gems(a.tok)).toBe(60);
    expect(acknowledged).toContain(t);
    const [row] =
      await h.admin`SELECT provider, status, intent_id FROM economy.iap_transactions WHERE store_transaction_id = 'GPA.1'`;
    expect(row).toEqual({ provider: 'google', status: 'GRANTED', intent_id: i.body.data.intentId });
  });

  it('a purchase belongs to the account that started it, whoever sends the token', async () => {
    const owner = await player();
    const other = await player();
    const t = sold({ obfuscatedExternalAccountId: (await intent(owner.tok)).body.data.appAccountToken });
    expect((await submit(other.tok, t)).body.data.status).toBe('OTHER_ACCOUNT');
    expect([await gems(owner.tok), await gems(other.tok)]).toEqual([60, 0]);
  });

  it('an unpaid purchase waits; an unknown token, a wrong state or a Google outage never grants', async () => {
    const a = await player();
    const t = sold({ purchaseStateContext: { purchaseState: 'PENDING' } });
    expect((await submit(a.tok, t)).body.data).toEqual({ status: 'PENDING' });
    expect((await submit(a.tok, 'made-up')).body.error?.code).toBe('SIGNATURE_INVALID');
    expect((await submit(a.tok, sold({ purchaseStateContext: {} }))).body.error?.code).toBe('VALIDATION_FAILED');
    expect(
      (await submit(a.tok, sold({ productLineItem: [{ productId: 'gems_60', productOfferDetails: { quantity: 2 } }] })))
        .body.error?.code,
    ).toBe('VALIDATION_FAILED');
    purchases.set('down', new PlayApiError('RETRYABLE', 503));
    expect((await submit(a.tok, 'down')).body.error?.code).toBe('TEMPORARY_UNAVAILABLE');
    purchases.set('setup', new PlayApiError('REJECTED', 403));
    expect((await submit(a.tok, 'setup')).body.error?.code).toBe('FEATURE_UNAVAILABLE');
    expect(await gems(a.tok)).toBe(0);
  });

  it('a held purchase is not acknowledged, so Google refunds it', async () => {
    const a = await player();
    const t = sold({ obfuscatedExternalAccountId: uid() });
    expect((await submit(a.tok, t)).body.data).toMatchObject({ status: 'VERIFIED', detail: 'unknown purchase intent' });
    const test = sold({ testPurchaseContext: { fopType: 'TEST' } });
    expect((await submit(a.tok, test)).body.data).toMatchObject({ status: 'VERIFIED' }); // not a Sandbox tester
    expect(acknowledged).not.toContain(t);
    expect(acknowledged).not.toContain(test);
    expect(await gems(a.tok)).toBe(0);
  });

  it('with top-ups off nothing new starts, but what was paid is still delivered', async () => {
    const a = await player();
    const t = sold({ obfuscatedExternalAccountId: (await intent(a.tok)).body.data.appAccountToken });
    await publish(false);
    expect((await intent(a.tok)).body.error?.code).toBe('FEATURE_UNAVAILABLE');
    expect((await submit(a.tok, t)).body.data.status).toBe('GRANTED');
    expect(await gems(a.tok)).toBe(60);
    await publish(true);
  });
});

describe('Google Play notifications', () => {
  const inbox = async (tx: string) =>
    h.admin`SELECT notification_type, outcome FROM economy.iap_store_notifications WHERE store_transaction_id = ${tx} ORDER BY received_at`;

  it('grants when the app never reported back, then takes it back on a refund', async () => {
    const a = await player();
    const [row] = await h.admin`
      INSERT INTO economy.iap_purchase_intents (intent_id, user_id, platform, product_id, environment, expires_at)
      VALUES (gen_random_uuid(), ${a.id}, 'play_store', 'gems_60', 'PRODUCTION', now() + interval '1 day') RETURNING intent_id`;
    const t = sold({ obfuscatedExternalAccountId: row!.intent_id });
    const order = (purchases.get(t) as PlayPurchase).orderId!;
    const bought = {
      oneTimeProductNotification: { version: '1.0', notificationType: 1, purchaseToken: t, sku: 'gems_60' },
    };
    expect((await push(bought, { id: 'same' })).body.data).toEqual({ outcome: 'SETTLED', duplicate: false });
    expect((await push(bought, { id: 'same' })).body.data).toEqual({ outcome: 'IGNORED', duplicate: true });
    expect(await gems(a.tok)).toBe(60);
    expect(acknowledged).toContain(t);
    purchases.set(t, { ...(purchases.get(t) as PlayPurchase), purchaseStateContext: { purchaseState: 'CANCELLED' } });
    const refund = { voidedPurchaseNotification: { purchaseToken: t, orderId: order, productType: 2, refundType: 1 } };
    expect((await push(refund)).body.data.outcome).toBe('SETTLED');
    expect(await gems(a.tok)).toBe(0);
    expect(await inbox(order)).toEqual([
      { notification_type: 'ONE_TIME_PRODUCT_PURCHASED', outcome: 'SETTLED' },
      { notification_type: 'VOIDED_PURCHASE', outcome: 'SETTLED' },
    ]);
  });

  it('refuses a sender that is not Google and never loops on an unreadable message', async () => {
    expect((await push({ testNotification: { version: '1.0' } }, { auth: 'Bearer x' })).status).toBe(401);
    expect((await push({ testNotification: { version: '1.0' } })).body.data.outcome).toBe('IGNORED');
    expect((await push({ packageName: 'someone.else', testNotification: {} })).status).toBe(200);
    const partial = { voidedPurchaseNotification: { purchaseToken: 'x', productType: 2, refundType: 2 } };
    expect((await push(partial)).body.data.outcome).toBe('REVIEW');
    // an outage is answered with an error, so Pub/Sub delivers again
    purchases.set('later', new PlayApiError('RETRYABLE', 500));
    const later = { oneTimeProductNotification: { notificationType: 1, purchaseToken: 'later' } };
    expect((await push(later, { id: 'later' })).status).toBe(503);
    purchases.set('later', { ...(purchases.get(sold()) as PlayPurchase) });
    expect((await push(later, { id: 'later' })).body.data).toEqual({ outcome: 'HELD', duplicate: false });
  });

  it('the hourly sweep catches a refund whose notification was lost', async () => {
    const a = await player();
    const t = sold({ obfuscatedExternalAccountId: (await intent(a.tok)).body.data.appAccountToken });
    await submit(a.tok, t);
    expect(await gems(a.tok)).toBe(60);
    const p = purchases.get(t) as PlayPurchase;
    purchases.set(t, { ...p, purchaseStateContext: { purchaseState: 'CANCELLED' } });
    voided = [{ purchaseToken: t, orderId: p.orderId, voidedTimeMillis: `${h.clock.now()}` }];
    const deps = { verifiers: { primary: null }, serverApi: async () => null, storeEnvironment: 'PRODUCTION', playApi };
    const sweep = () => sweepVoidedPurchases(h.api, deps as IapJobDeps, h.clock.now(), () => undefined);
    expect(await sweep()).toEqual({ seen: 1, refunded: 1, failed: 0 });
    expect(await gems(a.tok)).toBe(0);
    expect(await sweep()).toEqual({ seen: 1, refunded: 0, failed: 0 });
  });
});
