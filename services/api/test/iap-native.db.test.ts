/**
 * ADR 0031 (IAP-02) against real PostgreSQL: the provider-neutral settlement service, purchase intents and the Apple
 * adapter. The verifier is a fake that returns decoded payloads; Apple's own signature, chain and OCSP checks are
 * covered by test/apple-verifier.test.ts and the workerd vectors.
 */
import type { AppleTransaction, AppleVerifier, AppleVerifyOutcome } from '../src/services/apple/verifier';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@ka/shared';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { newId } from '../src/lib/ids';
import { recordAppleTransaction } from '../src/services/iap-apple';
import { createPurchaseIntent } from '../src/services/iap-ledger';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
const RELEASE = 'r-native-1';

beforeAll(async () => {
  h = await setup('iap_native');
  const config = { ...TEST_CONFIG_LAYER, shop: { iap: { enabled: true } } };
  await publishSynthetic(h, { releaseId: RELEASE, seq: 1, config: config as never });
}, 60_000);
afterAll(async () => h?.close());

/** A fake verifier: the "signed transaction" is a JSON string; a `verdict` field simulates a rejected or failed check. */
const verifier: AppleVerifier = {
  environment: 'Sandbox',
  async verifyTransaction(signed: string): Promise<AppleVerifyOutcome<AppleTransaction>> {
    const p = JSON.parse(signed) as AppleTransaction & { verdict?: 'REJECTED' | 'RETRYABLE' };
    if (p.verdict) return { ok: false, kind: p.verdict, status: 'fake' };
    return { ok: true, payload: p };
  },
  async verifyNotification() {
    return { ok: false, kind: 'REJECTED', status: 'unused' };
  },
};

let txSeq = 1000;
const jws = (fields: Partial<AppleTransaction> & { verdict?: string }) =>
  JSON.stringify({
    transactionId: `apple-${txSeq++}`,
    originalTransactionId: 'orig-1',
    productId: 'gems_60',
    bundleId: 'com.quizman.app',
    environment: 'Sandbox',
    purchaseDate: h.clock.now(),
    inAppOwnershipType: 'PURCHASED',
    ...fields,
  });

const record = (signed: string, callerUserId: string | null, source: 'client' | 'notification' = 'client') =>
  recordAppleTransaction(h.api, verifier, {
    signedTransaction: signed,
    source,
    callerUserId,
    storeEnvironment: 'SANDBOX',
    now: h.clock.now(),
  });

async function player(guest = false) {
  const id = uid();
  const tok = await token(h, id, { guest });
  await call(h, 'GET', '/v1/me', { token: tok });
  return { id, tok };
}

const gems = async (userId: string) => {
  const [w] = await h.admin<{ balance: string }[]>`
    SELECT balance::text FROM economy.wallets WHERE user_id = ${userId} AND currency = 'gems'`;
  return Number(w?.balance ?? 0);
};

const intentFor = (userId: string, productId = 'gems_60') =>
  h.api.begin((tx) =>
    createPurchaseIntent(tx, {
      userId,
      platform: 'app_store',
      productId,
      environment: 'SANDBOX',
      releaseId: RELEASE,
      now: h.clock.now(),
    }),
  );

const ledger = async (txId: string) =>
  (
    await h.admin<{ status: string; user_id: string | null; intent_id: string | null; detail: string | null }[]>`
      SELECT status, user_id, intent_id, detail FROM economy.iap_transactions
      WHERE platform = 'app_store' AND store_transaction_id = ${txId} AND environment = 'SANDBOX'`
  )[0];

const txIdOf = (signed: string) => (JSON.parse(signed) as { transactionId: string }).transactionId;

async function ledgerInvariant() {
  const bad = await h.admin`
    SELECT w.user_id, w.currency FROM economy.wallets w
    LEFT JOIN economy.ledger l ON l.user_id = w.user_id AND l.currency = w.currency
    GROUP BY w.user_id, w.currency, w.balance, w.debt HAVING coalesce(sum(l.delta), 0) <> w.balance - w.debt`;
  expect(bad).toEqual([]);
}

describe('store purchase routes', () => {
  it('sells nothing and settles nothing while this deployment cannot verify the store', async () => {
    const { tok } = await player();
    for (const platform of ['app_store', 'play_store']) {
      const intent = await call(h, 'POST', '/v1/iap/intents', {
        token: tok,
        idem: idemKey(),
        body: { platform, productId: 'gems_60' },
      });
      expect(intent.status).toBe(503);
      expect(intent.body.error?.code).toBe('FEATURE_UNAVAILABLE');
      const tx = await call(h, 'POST', '/v1/iap/transactions', {
        token: tok,
        idem: idemKey(),
        body:
          platform === 'app_store' ? { platform, signedTransaction: jws({}) } : { platform, purchaseToken: 'token-1' },
      });
      expect(tx.status).toBe(503);
      expect(tx.body.error?.code).toBe('FEATURE_UNAVAILABLE');
    }
    const shop = await call(h, 'GET', '/v1/shop?includeItems=false', { token: tok });
    expect(shop.body.data.purchasesEnabled).toBe(false);
    expect((await h.admin`SELECT count(*)::int AS n FROM economy.iap_purchase_intents`)[0]?.n).toBe(0);
  });
});

describe('purchase intents', () => {
  it('binds an intent to a linked account for a product on sale; refuses guests and unknown products', async () => {
    const a = await player();
    const intent = await intentFor(a.id);
    expect(intent.appAccountToken).toBe(intent.intentId);
    expect(intent.intentId).toMatch(/^[0-9a-f-]{36}$/);
    const [row] = await h.admin<{ user_id: string; environment: string }[]>`
      SELECT user_id, environment FROM economy.iap_purchase_intents WHERE intent_id = ${intent.intentId}`;
    expect(row).toEqual({ user_id: a.id, environment: 'SANDBOX' });

    // a limited pack already bought: the store is never opened for it, even from a page loaded earlier
    await h.admin`INSERT INTO economy.store_grants (platform, store_transaction_id, environment, user_id, product_id, kind, gems, coins, credits, item_ids, over_limit)
                  VALUES ('app_store', 'limit-1', 'SANDBOX', ${a.id}, 'gems_60', 'BUNDLE', 0, 0, 0, '{}', false)`;
    const limited = {
      ...DEFAULT_CONFIG.shop.products.find((p) => p.kind === 'BUNDLE')!,
      productId: 'gems_60',
      purchaseLimit: 1,
    };
    await expect(
      h.api.begin((tx) =>
        createPurchaseIntent(tx, {
          userId: a.id,
          platform: 'app_store',
          productId: 'gems_60',
          environment: 'SANDBOX',
          releaseId: RELEASE,
          now: h.clock.now(),
          products: [limited],
        }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', details: { reason: 'PURCHASE_LIMIT' } });

    const g = await player(true);
    await expect(intentFor(g.id)).rejects.toMatchObject({ code: 'GUEST_NOT_ALLOWED' });
    await expect(intentFor(a.id, 'gems_9999')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('Apple adapter over the shared settlement service', () => {
  it('grants once to the intent owner; repeats and concurrent submissions never grant twice', async () => {
    const a = await player();
    const intent = await intentFor(a.id);
    const signed = jws({ appAccountToken: intent.appAccountToken.toUpperCase() });
    const before = await gems(a.id);
    const results = await Promise.all(Array.from({ length: 5 }, () => record(signed, a.id)));
    expect(results.map((r) => r.status)).toEqual(Array(5).fill('GRANTED'));
    expect(await gems(a.id)).toBe(before + 60);
    expect(await record(signed, a.id)).toMatchObject({ status: 'GRANTED', productId: 'gems_60' });
    expect(await gems(a.id)).toBe(before + 60);
    const row = await ledger(txIdOf(signed));
    expect(row).toMatchObject({ status: 'GRANTED', user_id: a.id, intent_id: intent.intentId });
    const [events] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.iap_transaction_events WHERE store_transaction_id = ${txIdOf(signed)}`;
    expect(events?.n).toBe(6);
    const [credits] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.ledger WHERE source_type = 'IAP' AND source_id = ${`app_store:SANDBOX:${txIdOf(signed)}`}`;
    expect(credits?.n).toBe(1);
    await ledgerInvariant();
  });

  it('a transaction bound to another account is granted to that account, and the caller only learns that', async () => {
    const owner = await player();
    const other = await player();
    const intent = await intentFor(owner.id);
    const signed = jws({ appAccountToken: intent.appAccountToken });
    const [o0, x0] = [await gems(owner.id), await gems(other.id)];
    expect(await record(signed, other.id)).toEqual({
      status: 'OTHER_ACCOUNT',
      transactionId: txIdOf(signed),
      productId: 'gems_60',
    });
    expect(await gems(owner.id)).toBe(o0 + 60);
    expect(await gems(other.id)).toBe(x0);
  });

  it('an expired intent still settles, because the player paid', async () => {
    const a = await player();
    const intent = await intentFor(a.id);
    h.clock.advance(3 * 24 * 3600_000);
    const before = await gems(a.id);
    expect((await record(jws({ appAccountToken: intent.appAccountToken }), a.id)).status).toBe('GRANTED');
    expect(await gems(a.id)).toBe(before + 60);
  });

  it('without appAccountToken the signed-in caller receives it; a notification without a binding is held', async () => {
    const a = await player();
    const before = await gems(a.id);
    expect((await record(jws({}), a.id)).status).toBe('GRANTED');
    expect(await gems(a.id)).toBe(before + 60);

    const held = jws({});
    expect(await record(held, null, 'notification')).toMatchObject({
      status: 'VERIFIED',
      detail: 'no account binding',
    });
    expect((await ledger(txIdOf(held)))?.user_id).toBeNull();
    // the client path for the same transaction later settles it
    expect((await record(held, a.id)).status).toBe('GRANTED');
    expect(await gems(a.id)).toBe(before + 120);
  });

  it('an unknown or mismatching intent holds the transaction for support and grants nothing', async () => {
    const a = await player();
    const before = await gems(a.id);
    const unknown = jws({ appAccountToken: newId() });
    expect(await record(unknown, a.id)).toMatchObject({ status: 'VERIFIED', detail: 'unknown purchase intent' });
    const intent = await intentFor(a.id);
    const other = jws({ appAccountToken: intent.appAccountToken, productId: 'quizman.other' });
    expect(await record(other, a.id)).toMatchObject({
      status: 'VERIFIED',
      detail: 'purchase intent does not match the transaction',
    });
    expect(await gems(a.id)).toBe(before);
  });

  it('a guest is never granted; the same transaction settles after the account is linked', async () => {
    const g = await player(true);
    const signed = jws({});
    expect(await record(signed, g.id)).toMatchObject({
      status: 'VERIFIED',
      detail: 'guest account (link Google, Facebook or Apple to buy)',
    });
    expect(await gems(g.id)).toBe(0);
    await h.admin`UPDATE game.profiles SET is_guest = false WHERE user_id = ${g.id}`;
    expect((await record(signed, g.id)).status).toBe('GRANTED');
    expect(await gems(g.id)).toBe(60);
  });

  it('family-shared purchases are rejected for good', async () => {
    const a = await player();
    const signed = jws({ inAppOwnershipType: 'FAMILY_SHARED' });
    expect((await record(signed, a.id)).status).toBe('REJECTED');
    expect((await record(signed, a.id)).status).toBe('REJECTED');
    expect(await gems(a.id)).toBe(0);
  });

  it('a revoked transaction reverses the grant once, and a refund that arrives first blocks the late purchase', async () => {
    const a = await player();
    const purchase = { transactionId: `apple-refund-${txSeq++}` };
    const before = await gems(a.id);
    expect((await record(jws(purchase), a.id)).status).toBe('GRANTED');
    const revoked = jws({ ...purchase, revocationDate: h.clock.now(), revocationReason: 0 });
    expect((await record(revoked, a.id)).status).toBe('REFUNDED');
    expect((await record(revoked, a.id)).status).toBe('REFUNDED');
    // an older copy of the purchase cannot bring the grant back
    expect((await record(jws(purchase), a.id)).status).toBe('REFUNDED');
    expect(await gems(a.id)).toBe(before);

    const early = { transactionId: `apple-early-${txSeq++}` };
    expect((await record(jws({ ...early, revocationDate: h.clock.now() }), a.id)).status).toBe('REFUNDED');
    expect((await record(jws(early), a.id)).status).toBe('REFUNDED');
    expect(await gems(a.id)).toBe(before);
    await ledgerInvariant();
  });

  it('keeps sandbox and production apart and records nothing it could not verify', async () => {
    const a = await player();
    const prod = jws({ environment: 'Production' });
    await expect(record(prod, a.id)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(record(jws({ verdict: 'REJECTED' }), a.id)).rejects.toMatchObject({ code: 'SIGNATURE_INVALID' });
    await expect(record(jws({ verdict: 'RETRYABLE' }), a.id)).rejects.toMatchObject({ code: 'TEMPORARY_UNAVAILABLE' });
    const [n] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.iap_transactions WHERE store_transaction_id = ${txIdOf(prod)}`;
    expect(n?.n).toBe(0);
    expect(await gems(a.id)).toBe(0);
  });
});

describe('ledger guards (migration 0057)', () => {
  it('verdicts only move forward, identity is immutable, events and intents are append-only', async () => {
    const a = await player();
    const signed = jws({});
    await record(signed, a.id);
    const id = txIdOf(signed);
    await expect(
      h.api`UPDATE economy.iap_transactions SET status = 'VERIFIED' WHERE store_transaction_id = ${id}`,
    ).rejects.toThrow(/cannot become/);
    await expect(
      h.api`UPDATE economy.iap_transactions SET user_id = ${uid()} WHERE store_transaction_id = ${id}`,
    ).rejects.toThrow(/immutable/);
    await expect(h.api`DELETE FROM economy.iap_transactions WHERE store_transaction_id = ${id}`).rejects.toThrow();
    await expect(
      h.api`UPDATE economy.iap_transaction_events SET detail = 'x' WHERE store_transaction_id = ${id}`,
    ).rejects.toThrow();
    await expect(h.api`DELETE FROM economy.iap_purchase_intents`).rejects.toThrow();
  });
});
