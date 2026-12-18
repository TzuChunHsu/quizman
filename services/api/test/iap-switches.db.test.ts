/**
 * ADR 0030 against real PostgreSQL: the global shop switch (flags.purchases) and the top-up switch (shop.iap.enabled)
 * only stop new purchases. The 造型館 stays open with top-ups off, and store settlement (webhook grants, early refunds,
 * refunds, pending-delivery checks, Club Pass days) keeps working with both switches off, without granting twice.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { newId } from '../src/lib/ids';
import { credit } from '../src/services/wallet';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let seq = 1;

async function publishWith(purchases: boolean, iap: Record<string, unknown>) {
  const prev = seq === 1 ? null : `r-sw-${seq - 1}`;
  const config = { ...TEST_CONFIG_LAYER, flags: { ...TEST_CONFIG_LAYER.flags, purchases }, shop: { iap } };
  await publishSynthetic(h, { releaseId: `r-sw-${seq}`, seq, config: config as never }, prev);
  seq++;
}

beforeAll(async () => {
  h = await setup('iap_switches');
  await publishWith(true, { enabled: true, provider: 'revenuecat' });
  for (const platform of ['app_store', 'play_store'])
    await h.admin`INSERT INTO content.store_sku_history (platform, product_id, gems, first_release) VALUES
      (${platform}, 'quizman.club.30d', 100, 'r-sw-1') ON CONFLICT DO NOTHING`;
}, 60_000);
afterAll(async () => h?.close());

const rc = (event: Record<string, unknown>) =>
  Promise.resolve(
    h.app.request('/webhooks/revenuecat', {
      method: 'POST',
      headers: { Authorization: 'Bearer rc-test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
    }),
  ).then(async (r: Response) => ({ status: r.status, body: (await r.json()) as any }));

const storeEvent = (userId: string, productId: string, txId: string, type: string, id = `ev-${type}-${txId}`) => ({
  id,
  type,
  app_user_id: userId,
  product_id: productId,
  transaction_id: txId,
  environment: 'SANDBOX',
  store: 'APP_STORE',
  purchased_at_ms: h.clock.now(),
});

async function player() {
  const id = uid();
  const tok = await token(h, id);
  await call(h, 'GET', '/v1/me', { token: tok });
  return { id, tok };
}
const wallet = async (tok: string) => (await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet;
const store = async (tok: string) => (await call(h, 'GET', '/v1/shop?includeItems=false', { token: tok })).body.data;
const catalog = async (tok: string) =>
  (await call(h, 'GET', '/v1/shop/catalog', { token: tok, headers: { 'X-Client-Version': '1.0.0' } })).body.data;
const delivery = async (tok: string, productId: string, transactionId: string) =>
  (
    await call(h, 'POST', '/v1/shop/delivery', {
      token: tok,
      body: { productId, platform: 'app_store', transactionId },
    })
  ).body.data;
async function buyCosmetic(tok: string) {
  const q = await call(h, 'POST', '/v1/shop/quotes', { token: tok, body: { itemId: 'title_scholar' } });
  if (q.status !== 201) return q;
  return call(h, 'POST', '/v1/shop/purchases', { token: tok, body: { quoteId: q.body.data.quoteId }, idem: idemKey() });
}
async function ledgerInvariant() {
  const bad = await h.admin`
    SELECT w.user_id, w.currency FROM economy.wallets w
    LEFT JOIN economy.ledger l ON l.user_id = w.user_id AND l.currency = w.currency
    GROUP BY w.user_id, w.currency, w.balance, w.debt HAVING coalesce(sum(l.delta), 0) <> w.balance - w.debt`;
  expect(bad).toEqual([]);
}

describe('store top-up controls (ADR 0030)', () => {
  it('both switches on: top-ups and the 造型館 are offered', async () => {
    const { tok } = await player();
    const s = await store(tok);
    expect(s.purchasesEnabled).toBe(true);
    expect(s.storeProvider).toBe('revenuecat');
    expect(s.gemPacks.length).toBeGreaterThan(0);
    expect((await catalog(tok)).purchasesEnabled).toBe(true);
  });

  it('top-ups off: no new top-ups, the 造型館 still sells, store settlement still grants once', async () => {
    const { id, tok } = await player();
    // bought while top-ups were on; the store reports it after the switch
    await publishWith(true, { enabled: false, provider: 'revenuecat' });
    const s = await store(tok);
    expect(s).toMatchObject({ purchasesEnabled: false, storeProvider: null, gemPacks: [] });
    expect((await catalog(tok)).purchasesEnabled).toBe(true);

    expect(await delivery(tok, 'gems_60', 'sw-tx-1')).toEqual({ status: 'PENDING' });
    expect((await rc(storeEvent(id, 'gems_60', 'sw-tx-1', 'NON_RENEWING_PURCHASE'))).body.data.status).toBe(
      'PROCESSED',
    );
    expect(await delivery(tok, 'gems_60', 'sw-tx-1')).toEqual({ status: 'GRANTED' });
    // a redelivery under a new event id grants nothing more
    expect(
      (await rc(storeEvent(id, 'gems_60', 'sw-tx-1', 'NON_RENEWING_PURCHASE', 'ev-sw-again'))).body.data.status,
    ).toBe('IGNORED');
    expect((await wallet(tok)).gems).toBe(60);

    // the 造型館 sells with 汪鑽 while top-ups are off
    const bought = await buyCosmetic(tok);
    expect(bought.status, JSON.stringify(bought.body.error)).toBe(200);
    expect((await wallet(tok)).gems).toBe(10);
    await ledgerInvariant();
  });

  it('global shop off: nothing new is sold, but grants, early refunds, refunds and Club Pass days still settle', async () => {
    const a = await player();
    const b = await player();
    const club = await player();
    await publishWith(true, { enabled: true, provider: 'revenuecat' });
    expect(
      (await rc(storeEvent(club.id, 'quizman.club.30d', 'sw-club-1', 'NON_RENEWING_PURCHASE'))).body.data.status,
    ).toBe('PROCESSED');

    await publishWith(false, { enabled: false, provider: 'revenuecat' });
    expect(await store(a.tok)).toMatchObject({ purchasesEnabled: false, gemPacks: [] });
    expect((await catalog(a.tok)).purchasesEnabled).toBe(false);
    await h.api.begin((tx) =>
      credit(tx, a.id, 'gems', 50, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
    );
    const refused = await buyCosmetic(a.tok);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await wallet(a.tok)).gems).toBe(50);

    // a late store grant and its refund
    expect((await rc(storeEvent(a.id, 'gems_60', 'sw-tx-2', 'NON_RENEWING_PURCHASE'))).body.data.status).toBe(
      'PROCESSED',
    );
    expect((await wallet(a.tok)).gems).toBe(110);
    expect((await rc(storeEvent(a.id, 'gems_60', 'sw-tx-2', 'REFUND'))).body.data.status).toBe('PROCESSED');
    expect(await delivery(a.tok, 'gems_60', 'sw-tx-2')).toEqual({ status: 'REFUNDED' });
    expect((await wallet(a.tok)).gems).toBe(50);

    // a refund that arrives before its purchase still wins
    expect((await rc(storeEvent(b.id, 'gems_60', 'sw-tx-3', 'REFUND'))).body.data.status).toBe('PROCESSED');
    expect((await rc(storeEvent(b.id, 'gems_60', 'sw-tx-3', 'NON_RENEWING_PURCHASE'))).body.data.status).toBe(
      'PROCESSED',
    );
    expect(await wallet(b.tok)).toMatchObject({ gems: 0, gemsDebt: 0 });

    // a Club Pass bought before the switch stays active and its refund still ends it
    let lo = await call(h, 'GET', '/v1/liveops', { token: club.tok });
    expect(lo.body.data.clubPass).toMatchObject({ active: true });
    expect((await rc(storeEvent(club.id, 'quizman.club.30d', 'sw-club-1', 'REFUND'))).body.data.status).toBe(
      'PROCESSED',
    );
    lo = await call(h, 'GET', '/v1/liveops', { token: club.tok });
    expect(lo.body.data.clubPass).toEqual({ active: false });
    await ledgerInvariant();
  });

  it('switching back on does not grant a settled transaction again', async () => {
    const { id, tok } = await player();
    expect((await rc(storeEvent(id, 'gems_60', 'sw-tx-4', 'NON_RENEWING_PURCHASE'))).body.data.status).toBe(
      'PROCESSED',
    );
    await publishWith(true, { enabled: true, provider: 'revenuecat' });
    expect(await store(tok)).toMatchObject({ purchasesEnabled: true });
    expect((await rc(storeEvent(id, 'gems_60', 'sw-tx-4', 'NON_RENEWING_PURCHASE', 'ev-sw-4b'))).body.data.status).toBe(
      'IGNORED',
    );
    expect((await wallet(tok)).gems).toBe(60);
    await ledgerInvariant();
  });
});
