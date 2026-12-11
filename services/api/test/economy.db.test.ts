/**
 * Economy invariants against real PostgreSQL (T02B-03/04, T06-01..04, T07-02..05):
 * IAP webhook grant/refund with debt, shop purchase once under concurrency, credit exchange daily cap under concurrency,
 * one active run under concurrent creates, and the ledger invariant Σdelta = balance − debt.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/lib/ids';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { clearConfigCache } from '../src/services/config-provider';
import { activate } from '../src/services/releases';
import { credit } from '../src/services/wallet';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('economy');
  await publishSynthetic(h, { releaseId: 'r-eco-1', seq: 1 });
});
afterAll(async () => h?.close());

const rc = (event: Record<string, unknown>, auth = 'Bearer rc-test') =>
  Promise.resolve(
    h.app.request('/webhooks/revenuecat', {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
    }),
  ).then(async (r: Response) => ({ status: r.status, body: (await r.json()) as any }));

async function grantCoins(userId: string, amount: number) {
  await h.api.begin((tx) =>
    credit(tx, userId, 'coins', amount, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
  );
}

async function ledgerInvariant() {
  const bad = await h.admin`
    SELECT w.user_id, w.currency, w.balance, w.debt, coalesce(sum(l.delta), 0)::bigint AS total
    FROM economy.wallets w LEFT JOIN economy.ledger l ON l.user_id = w.user_id AND l.currency = w.currency
    GROUP BY w.user_id, w.currency, w.balance, w.debt HAVING coalesce(sum(l.delta), 0) <> w.balance - w.debt`;
  expect(bad).toEqual([]);
}

describe('IAP webhook', () => {
  it('rejects bad auth, grants once, refund creates debt that blocks paid spending', async () => {
    const userId = uid();
    const tok = await token(h, userId);
    await call(h, 'GET', '/v1/me', { token: tok });
    const base = {
      type: 'NON_RENEWING_PURCHASE',
      app_user_id: userId,
      product_id: 'gems_60',
      transaction_id: 'tx-1',
      environment: 'SANDBOX',
      store: 'APP_STORE',
      purchased_at_ms: h.clock.now(),
    };
    expect((await rc({ id: 'ev-1', ...base }, 'Bearer wrong')).status).toBe(401);
    expect((await rc({ id: 'ev-1', ...base })).body.data.status).toBe('PROCESSED');
    expect((await rc({ id: 'ev-1', ...base })).body.data.status).toBe('DUPLICATE');
    expect((await rc({ id: 'ev-2', ...base })).body.data.status).toBe('IGNORED'); // same store transaction, new event id
    expect(
      (await rc({ id: 'ev-3', ...base, environment: 'PRODUCTION', transaction_id: 'tx-p' })).body.data.status,
    ).toBe('IGNORED');
    let me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.wallet.gems).toBe(60);

    // spend 50 gems on a cosmetic
    const q = await call(h, 'POST', '/v1/shop/quotes', { token: tok, body: { itemId: 'title_scholar' } });
    const p = await call(h, 'POST', '/v1/shop/purchases', {
      token: tok,
      body: { quoteId: q.body.data.quoteId },
      idem: idemKey('buy'),
    });
    expect(p.status, JSON.stringify(p.body.error)).toBe(200);

    // refund the 60-gem purchase → 10 reversed + 50 debt
    expect(
      (
        await rc({
          id: 'ev-4',
          type: 'CANCELLATION',
          cancel_reason: 'CUSTOMER_SUPPORT',
          app_user_id: userId,
          product_id: 'gems_60',
          transaction_id: 'tx-1',
          environment: 'SANDBOX',
          store: 'APP_STORE',
        })
      ).body.data.status,
    ).toBe('PROCESSED');
    me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.wallet).toMatchObject({ gems: 0, gemsDebt: 50 });
    // the next purchase pays down debt first
    await rc({ id: 'ev-5', ...base, transaction_id: 'tx-2' });
    me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.wallet).toMatchObject({ gems: 10, gemsDebt: 0 });
    await ledgerInvariant();
  });
});

describe('IAP webhook order (KI-REV-05)', () => {
  const event = (userId: string, txId: string, type: 'NON_RENEWING_PURCHASE' | 'REFUND', id: string) => ({
    id,
    type,
    app_user_id: userId,
    product_id: 'gems_60',
    transaction_id: txId,
    environment: 'SANDBOX',
    store: 'PLAY_STORE',
    purchased_at_ms: h.clock.now(),
  });
  const gems = async (tok: string) => (await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet;

  it('a refund that arrives first means the late purchase grants nothing', async () => {
    const userId = uid();
    const tok = await token(h, userId);
    await call(h, 'GET', '/v1/me', { token: tok });
    const refund = await rc(event(userId, 'tx-early', 'REFUND', 'ev-early-r'));
    expect(refund.body.data).toMatchObject({ status: 'PROCESSED', detail: 'refund kept until its purchase arrives' });
    expect((await rc(event(userId, 'tx-early', 'REFUND', 'ev-early-r2'))).body.data.status).toBe('IGNORED');
    const purchase = await rc(event(userId, 'tx-early', 'NON_RENEWING_PURCHASE', 'ev-early-p'));
    expect(purchase.body.data.status).toBe('PROCESSED');
    expect(await gems(tok)).toMatchObject({ gems: 0, gemsDebt: 0 });
    const [t] = await h.admin<{ status: string }[]>`
      SELECT status FROM economy.store_transactions WHERE store_transaction_id = 'tx-early'`;
    expect(t!.status).toBe('REFUNDED');
    // a duplicate purchase event with a new id still grants nothing
    expect((await rc(event(userId, 'tx-early', 'NON_RENEWING_PURCHASE', 'ev-early-p2'))).body.data.status).toBe(
      'IGNORED',
    );
    expect(await gems(tok)).toMatchObject({ gems: 0, gemsDebt: 0 });
    await ledgerInvariant();
  });

  it('purchase and refund processed at the same moment end refunded in either order', async () => {
    for (let i = 0; i < 10; i++) {
      const userId = uid();
      const tok = await token(h, userId);
      await call(h, 'GET', '/v1/me', { token: tok });
      const tx = `tx-race-${i}`;
      const pair = [
        rc(event(userId, tx, 'NON_RENEWING_PURCHASE', `ev-race-p-${i}`)),
        rc(event(userId, tx, 'REFUND', `ev-race-r-${i}`)),
      ];
      await Promise.all(i % 2 ? pair.reverse() : pair);
      expect(await gems(tok)).toMatchObject({ gems: 0, gemsDebt: 0 });
      const [t] = await h.admin<{ status: string }[]>`
        SELECT status FROM economy.store_transactions WHERE store_transaction_id = ${tx}`;
      expect(t!.status).toBe('REFUNDED');
    }
    await ledgerInvariant();
  });
});

describe('IAP webhook negatives (B14)', () => {
  const raw = (body: string, auth?: string) =>
    Promise.resolve(
      h.app.request('/webhooks/revenuecat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
        body,
      }),
    ).then(async (r: Response) => ({ status: r.status, body: (await r.json()) as any }));
  const purchase = (userId: string, id: string, extra: Record<string, unknown> = {}) => ({
    id,
    type: 'NON_RENEWING_PURCHASE',
    app_user_id: userId,
    product_id: 'gems_60',
    transaction_id: `tx-${id}`,
    environment: 'SANDBOX',
    store: 'APP_STORE',
    purchased_at_ms: h.clock.now(),
    ...extra,
  });
  const inbox = async (id: string) =>
    h.admin<{ status: string }[]>`SELECT status FROM economy.store_event_inbox WHERE event_id = ${id}`;

  it('refuses unauthenticated and malformed calls before storing anything', async () => {
    const userId = uid();
    const ev = JSON.stringify({ event: purchase(userId, 'ev-neg-1') });
    expect((await raw(ev)).status).toBe(401);
    expect((await raw(ev, 'rc-test')).status).toBe(401); // the configured header value is "Bearer rc-test"
    expect((await raw('{"event":', 'Bearer rc-test')).body.error?.code).toBe('VALIDATION_FAILED');
    const noEnv = JSON.stringify({ event: { ...purchase(userId, 'ev-neg-2'), environment: 'STAGING' } });
    expect((await raw(noEnv, 'Bearer rc-test')).body.error?.code).toBe('VALIDATION_FAILED');
    expect(await inbox('ev-neg-1')).toEqual([]);
    expect(await inbox('ev-neg-2')).toEqual([]);
  });

  it('grants nothing for unknown products, anonymous ids, unknown or deleted players and other stores', async () => {
    const userId = uid();
    const tok = await token(h, userId);
    await call(h, 'GET', '/v1/me', { token: tok });
    const cases: [Record<string, unknown>, string][] = [
      [purchase(userId, 'ev-neg-3', { product_id: 'gems_999999' }), 'unknown product'],
      [
        purchase(userId, 'ev-neg-4', { app_user_id: '$RCAnonymousID:abc' }),
        'anonymous RevenueCat id (not linked to a player)',
      ],
      [purchase(uid(), 'ev-neg-5'), 'unknown or deleted player'],
      [purchase(userId, 'ev-neg-6', { store: 'STRIPE' }), 'unsupported store'],
      [purchase(userId, 'ev-neg-7', { transaction_id: null }), 'missing transaction/product'],
      [purchase(userId, 'ev-neg-8', { type: 'TEST' }), 'test event'],
    ];
    for (const [ev, detail] of cases) expect((await rc(ev)).body.data).toEqual({ status: 'IGNORED', detail });
    expect((await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet.gems).toBe(0);
    await ledgerInvariant();
  });

  it('grants nothing to a guest; the same account gets gems once linked (Owner decision 2026-12-11)', async () => {
    const userId = uid();
    await call(h, 'GET', '/v1/me', { token: await token(h, userId, { guest: true }) });
    expect((await rc(purchase(userId, 'ev-guest-1'))).body.data).toEqual({
      status: 'IGNORED',
      detail: 'guest account (link Google, Facebook or Apple to buy)',
    });
    const rows = await h.admin`SELECT 1 FROM economy.store_transactions WHERE user_id = ${userId}`;
    expect(rows).toHaveLength(0);
    const linked = await token(h, userId); // Supabase keeps the user id when a provider is linked
    expect((await call(h, 'GET', '/v1/me', { token: linked })).body.data.isGuest).toBe(false);
    expect((await rc(purchase(userId, 'ev-guest-2'))).body.data.status).toBe('PROCESSED');
    expect((await call(h, 'GET', '/v1/me', { token: linked })).body.data.wallet.gems).toBe(60);
    await ledgerInvariant();
  });

  it('20 deliveries of the same event at once grant once', async () => {
    const userId = uid();
    const tok = await token(h, userId);
    await call(h, 'GET', '/v1/me', { token: tok });
    const ev = purchase(userId, 'ev-neg-dup');
    const out = await Promise.all(Array.from({ length: 20 }, () => rc(ev)));
    expect(out.every((r) => r.status === 200)).toBe(true);
    expect(out.filter((r) => r.body.data.status === 'PROCESSED')).toHaveLength(1);
    expect((await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet.gems).toBe(60);
    // the inbox keeps the event as processed even if a late delivery raced the first one
    expect(await inbox('ev-neg-dup')).toEqual([{ status: 'PROCESSED' }]);
    await ledgerInvariant();
  });

  it("a refund that names another player still reverses only the buyer's gems", async () => {
    const buyer = uid();
    const other = uid();
    const tb = await token(h, buyer);
    const to = await token(h, other);
    await call(h, 'GET', '/v1/me', { token: tb });
    await call(h, 'GET', '/v1/me', { token: to });
    await rc(purchase(other, 'ev-neg-other-p'));
    await rc(purchase(buyer, 'ev-neg-buy'));
    const refund = { ...purchase(other, 'ev-neg-ref'), type: 'REFUND', transaction_id: 'tx-ev-neg-buy' };
    expect((await rc(refund)).body.data.status).toBe('PROCESSED');
    expect((await call(h, 'GET', '/v1/me', { token: tb })).body.data.wallet).toMatchObject({ gems: 0, gemsDebt: 0 });
    expect((await call(h, 'GET', '/v1/me', { token: to })).body.data.wallet).toMatchObject({ gems: 60, gemsDebt: 0 });
    await ledgerInvariant();
  });
});

describe('concurrency', () => {
  it('100 concurrent exchanges respect the daily cap (5) and never overdraw', async () => {
    const userId = uid();
    const tok = await token(h, userId);
    await call(h, 'GET', '/v1/me', { token: tok });
    await grantCoins(userId, 10_000);
    const quotes = await Promise.all(
      Array.from({ length: 100 }, () =>
        call(h, 'POST', '/v1/credits/exchange-quotes', { token: tok, body: { offerId: 'credit-coins-100' } }),
      ),
    );
    const results = await Promise.all(
      quotes.map((q) =>
        call(h, 'POST', '/v1/credits/exchanges', {
          token: tok,
          body: { quoteId: q.body.data.quoteId },
          idem: idemKey('ex'),
        }),
      ),
    );
    const okCount = results.filter((r) => r.status === 200).length;
    expect(okCount).toBe(5);
    expect(
      results.filter((r) => r.status !== 200).every((r) => ['DAILY_LIMIT', 'CONFLICT'].includes(r.body.error!.code)),
    ).toBe(true);
    const me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.wallet.coins).toBe(10_000 - 500);
    expect(me.body.data.credits.reserve).toBe(5);
    await ledgerInvariant();
  });

  it('100 concurrent purchases of one item → exactly one order and one charge (T06-02, B14)', async () => {
    const userId = uid();
    const tok = await token(h, userId);
    await call(h, 'GET', '/v1/me', { token: tok });
    await grantCoins(userId, 10_000);
    const quotes = await Promise.all(
      Array.from({ length: 100 }, () =>
        call(h, 'POST', '/v1/shop/quotes', { token: tok, body: { itemId: 'frame_chalk' } }),
      ),
    );
    const valid = quotes.filter((q) => q.status === 201);
    const results = await Promise.all(
      valid.map((q) =>
        call(h, 'POST', '/v1/shop/purchases', {
          token: tok,
          body: { quoteId: q.body.data.quoteId },
          idem: idemKey('p'),
        }),
      ),
    );
    expect(results.filter((r) => r.status === 200).length).toBe(1);
    // a used quote replayed 20 times under one new Idempotency-Key gets one consistent answer and no second order
    const ok200 = results.findIndex((r) => r.status === 200);
    const key = idemKey('replay');
    const replays = await Promise.all(
      Array.from({ length: 20 }, () =>
        call(h, 'POST', '/v1/shop/purchases', {
          token: tok,
          body: { quoteId: valid[ok200]!.body.data.quoteId },
          idem: key,
        }),
      ),
    );
    expect(new Set(replays.map((r) => `${r.status}:${r.body.error?.code ?? ''}`)).size).toBe(1);
    const [{ n } = { n: -1 }] = await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM economy.shop_orders WHERE user_id = ${userId}`;
    expect(n).toBe(1);
    const me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.wallet.coins).toBe(10_000 - 300);
    await ledgerInvariant();
  });

  it('50 concurrent run creations → one active run, one credit charged', async () => {
    const userId = uid();
    const tok = await token(h, userId);
    await call(h, 'GET', '/v1/me', { token: tok });
    const quotes = await Promise.all(
      Array.from({ length: 50 }, () =>
        call(h, 'POST', '/v1/solo/entry-quotes', {
          token: tok,
          body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
        }),
      ),
    );
    const valid = quotes.filter((q) => q.status === 201);
    const runs = await Promise.all(
      valid.map((q) =>
        call(h, 'POST', '/v1/solo/runs', { token: tok, body: { quoteId: q.body.data.quoteId }, idem: idemKey('r') }),
      ),
    );
    expect(runs.filter((r) => r.status === 201).length).toBe(1);
    const credits = await call(h, 'GET', '/v1/credits', { token: tok });
    expect(credits.body.data.free).toBe(4);
    const [{ n } = { n: -1 }] = await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM economy.entry_spends WHERE user_id = ${userId}`;
    expect(n).toBe(1);
  });

  it('play credits regenerate 1/h up to the free cap (lazy accrual)', async () => {
    const userId = uid();
    const tok = await token(h, userId, { expInS: 86_400 });
    await call(h, 'GET', '/v1/me', { token: tok });
    for (let i = 0; i < 2; i++) {
      const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
        token: tok,
        body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
      });
      const r = await call(h, 'POST', '/v1/solo/runs', {
        token: tok,
        body: { quoteId: q.body.data.quoteId },
        idem: idemKey('r'),
      });
      await call(h, 'POST', `/v1/solo/runs/${r.body.data.run.runId}/finish`, {
        token: tok,
        body: { expectedRevision: r.body.data.run.revision },
        idem: idemKey('f'),
      });
    }
    expect((await call(h, 'GET', '/v1/credits', { token: tok })).body.data.free).toBe(3);
    h.clock.advance(3_600_000 + 1000);
    expect((await call(h, 'GET', '/v1/credits', { token: tok })).body.data.free).toBe(4);
    h.clock.advance(10 * 3_600_000);
    expect((await call(h, 'GET', '/v1/credits', { token: tok })).body.data.free).toBe(5);
  });
});

describe('daily caps and the Taipei day (B14 cross-midnight)', () => {
  it('the exchange cap resets at Taipei midnight, not UTC midnight, and a quote counts on the day it is used', async () => {
    const saved = h.clock.t;
    try {
      const userId = uid();
      h.clock.t = Date.parse('2026-12-10T23:59:00.000Z'); // 07:59 on 12/11 in Taipei
      let tok = await token(h, userId);
      await call(h, 'GET', '/v1/me', { token: tok });
      await grantCoins(userId, 5_000);
      // the test token is minted on the fake clock; mint a fresh one after each jump
      const at = async (iso: string) => {
        h.clock.t = Date.parse(iso);
        tok = await token(h, userId);
      };
      const exchange = async () => {
        const q = await call(h, 'POST', '/v1/credits/exchange-quotes', {
          token: tok,
          body: { offerId: 'credit-coins-100' },
        });
        expect(q.status).toBe(201);
        return { quote: q.body.data, use: () => use(q.body.data.quoteId) };
      };
      const use = (quoteId: string) =>
        call(h, 'POST', '/v1/credits/exchanges', { token: tok, body: { quoteId }, idem: idemKey('mid') });

      for (let i = 0; i < 3; i++) expect((await (await exchange()).use()).status).toBe(200);
      await at('2026-12-11T00:01:00.000Z'); // UTC midnight passed, still 12/11 in Taipei
      for (let i = 0; i < 2; i++) expect((await (await exchange()).use()).status).toBe(200);
      const sixth = await exchange();
      expect(sixth.quote.remainingToday).toBe(0);
      expect((await sixth.use()).body.error?.code).toBe('DAILY_LIMIT');

      await at('2026-12-11T15:59:30.000Z'); // 23:59:30 in Taipei
      const lateQuote = await exchange();
      expect(lateQuote.quote.remainingToday).toBe(0);
      await at('2026-12-11T16:00:10.000Z'); // 00:00:10 on 12/12 in Taipei, quote still valid
      expect((await lateQuote.use()).status).toBe(200);
      for (let i = 0; i < 4; i++) expect((await (await exchange()).use()).status).toBe(200);
      expect((await (await exchange()).use()).body.error?.code).toBe('DAILY_LIMIT');

      const days = await h.admin<{ day_key: string; n: number }[]>`
        SELECT day_key, count(*)::int AS n FROM economy.credit_exchanges WHERE user_id = ${userId}
        GROUP BY day_key ORDER BY day_key`;
      expect(days).toEqual([
        { day_key: '2026-12-11', n: 5 },
        { day_key: '2026-12-12', n: 5 },
      ]);
      const me = await call(h, 'GET', '/v1/me', { token: tok });
      expect(me.body.data.wallet.coins).toBe(5_000 - 1_000);
      await ledgerInvariant();
    } finally {
      h.clock.t = saved;
    }
  });

  it('concurrent exchanges on both sides of Taipei midnight give exactly one cap per day (T02B-05)', async () => {
    const saved = h.clock.t;
    try {
      const userId = uid();
      h.clock.t = Date.parse('2026-12-20T15:59:58.000Z'); // 23:59:58 on 12/20 in Taipei
      let tok = await token(h, userId, { expInS: 86_400 });
      await call(h, 'GET', '/v1/me', { token: tok });
      await grantCoins(userId, 10_000);
      const quotes = async (n: number) =>
        Promise.all(
          Array.from({ length: n }, () =>
            call(h, 'POST', '/v1/credits/exchange-quotes', { token: tok, body: { offerId: 'credit-coins-100' } }),
          ),
        );
      const useAll = (qs: Awaited<ReturnType<typeof quotes>>) =>
        Promise.all(
          qs.map((q) =>
            call(h, 'POST', '/v1/credits/exchanges', {
              token: tok,
              body: { quoteId: q.body.data.quoteId },
              idem: idemKey('mn'),
            }),
          ),
        );
      const before = await quotes(20);
      const late = await quotes(20); // asked for on 12/20, used after midnight
      expect((await useAll(before)).filter((r) => r.status === 200)).toHaveLength(5);
      h.clock.t = Date.parse('2026-12-20T16:00:01.000Z'); // 00:00:01 on 12/21 in Taipei
      tok = await token(h, userId, { expInS: 86_400 });
      const after = await useAll(late);
      expect(after.filter((r) => r.status === 200)).toHaveLength(5);
      expect(
        after.filter((r) => r.status !== 200).every((r) => ['DAILY_LIMIT', 'CONFLICT'].includes(r.body.error!.code)),
      ).toBe(true);
      const days = await h.admin<{ day_key: string; n: number }[]>`
        SELECT day_key, count(*)::int AS n FROM economy.credit_exchanges WHERE user_id = ${userId}
        GROUP BY day_key ORDER BY day_key`;
      expect(days).toEqual([
        { day_key: '2026-12-20', n: 5 },
        { day_key: '2026-12-21', n: 5 },
      ]);
      const me = await call(h, 'GET', '/v1/me', { token: tok });
      expect(me.body.data.wallet.coins).toBe(10_000 - 1_000);
      await ledgerInvariant();
    } finally {
      h.clock.t = saved;
    }
  });
});

describe('IDOR on value-moving endpoints (B14)', () => {
  it("another player cannot spend someone else's shop or exchange quote, or equip an item they do not own", async () => {
    const alice = uid();
    const bob = uid();
    const aTok = await token(h, alice);
    const bTok = await token(h, bob);
    for (const t of [aTok, bTok]) await call(h, 'GET', '/v1/me', { token: t });
    await grantCoins(alice, 1_000);
    await grantCoins(bob, 1_000);

    const shopQuote = await call(h, 'POST', '/v1/shop/quotes', { token: aTok, body: { itemId: 'frame_chalk' } });
    expect(shopQuote.status).toBe(201);
    const exQuote = await call(h, 'POST', '/v1/credits/exchange-quotes', {
      token: aTok,
      body: { offerId: 'credit-coins-100' },
    });
    expect(exQuote.status).toBe(201);

    // Bob replays Alice's quote ids, even under the same Idempotency-Key Alice will use
    const key = idemKey('idor');
    const bShop = await call(h, 'POST', '/v1/shop/purchases', {
      token: bTok,
      body: { quoteId: shopQuote.body.data.quoteId },
      idem: key,
    });
    expect(bShop.body.error?.code).toBe('NOT_FOUND');
    const bEx = await call(h, 'POST', '/v1/credits/exchanges', {
      token: bTok,
      body: { quoteId: exQuote.body.data.quoteId },
      idem: idemKey('idor-ex'),
    });
    expect(bEx.body.error?.code).toBe('NOT_FOUND');

    // Alice's quote is untouched and her own request under the same key is not answered from Bob's attempt
    const aShop = await call(h, 'POST', '/v1/shop/purchases', {
      token: aTok,
      body: { quoteId: shopQuote.body.data.quoteId },
      idem: key,
    });
    expect(aShop.status).toBe(200);

    const bEquip = await call(h, 'POST', '/v1/me/equipment', {
      token: bTok,
      body: { slot: 'frame', itemId: 'frame_chalk' },
    });
    expect(bEquip.body.error?.code).toBe('FORBIDDEN');
    const aEquip = await call(h, 'POST', '/v1/me/equipment', {
      token: aTok,
      body: { slot: 'frame', itemId: 'frame_chalk' },
    });
    expect(aEquip.status).toBe(200);

    const a = (await call(h, 'GET', '/v1/me', { token: aTok })).body.data;
    const b = (await call(h, 'GET', '/v1/me', { token: bTok })).body.data;
    expect(a.wallet.coins).toBe(1_000 - 300);
    expect(b.wallet.coins).toBe(1_000);
    const [{ n } = { n: -1 }] = await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM economy.inventory WHERE user_id = ${bob} AND item_id = 'frame_chalk'`;
    expect(n).toBe(0);
    await ledgerInvariant();
  });
});

describe('credit policy changes while a player is away (KI-REV-08, B06)', () => {
  it('each regeneration policy counts from its activation time, not from the next visit, and is ledgered', async () => {
    const saved = h.clock.t;
    const H = 3_600_000;
    try {
      const userId = uid();
      const t0 = Date.parse('2026-12-12T00:00:00.000Z');
      h.clock.t = t0;
      let tok = await token(h, userId);
      await call(h, 'GET', '/v1/me', { token: tok });
      // the player has used every free credit at t0 (set directly; spending is covered elsewhere)
      await h.admin`UPDATE economy.play_credit_state SET free_balance = 0, regen_anchor_at = ${new Date(t0)} WHERE user_id = ${userId}`;
      await h.admin`INSERT INTO economy.play_credit_ledger (user_id, source_type, source_id, component_id, free_delta, reserve_delta, free_after, reserve_after, config_version, transaction_group)
        VALUES (${userId}, 'TEST_SPEND', ${userId}, '', -5, 0, 0, 0, 'credit-v1', ${newId()})`;

      // at t0+2h a release halves the regeneration interval
      h.clock.t = t0 + 2 * H;
      await publishSynthetic(
        h,
        {
          releaseId: 'r-eco-pol',
          seq: 2,
          config: { ...TEST_CONFIG_LAYER, credits: { version: 'credit-v2-test', regenIntervalMs: H / 2 } },
        },
        'r-eco-1',
      );

      // the player comes back at t0+3h: 2 credits from the hourly policy, then 2 from the half-hourly one
      h.clock.t = t0 + 3 * H;
      tok = await token(h, userId);
      const view = (await call(h, 'GET', '/v1/credits', { token: tok })).body.data;
      expect(view.free).toBe(4);
      expect(view.configVersion).toBe('credit-v2-test');

      // a write locks the row and saves the same result, with the regeneration in the ledger
      await grantCoins(userId, 100);
      const q = await call(h, 'POST', '/v1/credits/exchange-quotes', {
        token: tok,
        body: { offerId: 'credit-coins-100' },
      });
      expect(
        (
          await call(h, 'POST', '/v1/credits/exchanges', {
            token: tok,
            body: { quoteId: q.body.data.quoteId },
            idem: idemKey('pol'),
          })
        ).status,
      ).toBe(200);
      const [st] = await h.admin<{ free_balance: number; reserve_balance: number; regen_policy_version: string }[]>`
        SELECT free_balance, reserve_balance, regen_policy_version FROM economy.play_credit_state WHERE user_id = ${userId}`;
      expect(st).toEqual({ free_balance: 4, reserve_balance: 1, regen_policy_version: 'credit-v2-test' });
      const [sum] = await h.admin<{ free: number; reserve: number }[]>`
        SELECT coalesce(sum(free_delta), 0)::int AS free, coalesce(sum(reserve_delta), 0)::int AS reserve
        FROM economy.play_credit_ledger WHERE user_id = ${userId}`;
      expect(sum).toEqual({ free: 4, reserve: 1 });
    } finally {
      await h.api.begin((tx) => activate(tx, 'r-eco-1', 'r-eco-pol', 'test', 'restore after policy test', h.clock.t));
      clearConfigCache();
      h.clock.t = saved;
    }
  });
});
