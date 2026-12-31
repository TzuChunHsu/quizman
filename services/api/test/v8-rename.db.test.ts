/**
 * V8 §9: the rename rules come from the back office. The number of free changes and the price are config keys
 * (user.freeNicknameChanges, user.nicknameChangePrice, user.nicknameChangeCurrency) that the Owner edits in the CMS and
 * publishes; a new release changes them with no code change. Synthetic values in a throwaway database.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credit } from '../src/services/wallet';
import { newId } from '../src/lib/ids';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
const user = (o: Record<string, unknown>) => ({
  flags: { paidRename: true },
  user: { nicknameChangeCooldownMs: 0, nicknameChangeCurrency: 'coins', ...o },
});

beforeAll(async () => {
  h = await setup('v8_rename', { start: Date.now() });
  await publishSynthetic(h, {
    releaseId: 'r-v8-rn-1',
    seq: 1,
    config: user({ freeNicknameChanges: 2, nicknameChangePrice: 7 }),
  } as never);
});
afterAll(async () => h?.close());

async function player() {
  const id = uid();
  const tok = await token(h, id, { expInS: 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  await h.api.begin((tx) =>
    credit(tx, id, 'coins', 1_000, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
  );
  return { id, tok };
}
const quote = async (tok: string) => (await call(h, 'GET', '/v1/me/nickname/quote', { token: tok })).body.data;
const rename = (tok: string, nickname: string, expect_?: unknown) =>
  call(h, 'POST', '/v1/me/nickname', {
    token: tok,
    body: { nickname, ...(expect_ ? { expect: expect_ } : {}) },
    idem: idemKey(),
  });

describe('rename rules from the back office', () => {
  it('gives the configured number of free changes, then charges the configured price', async () => {
    const p = await player();
    expect(await quote(p.tok)).toMatchObject({ free: true, freeLeft: 2 });
    expect((await rename(p.tok, '改名一號')).body.data).toMatchObject({ kind: 'FREE', charged: 0 });
    expect(await quote(p.tok)).toMatchObject({ free: true, freeLeft: 1 });
    expect((await rename(p.tok, '改名二號')).body.data).toMatchObject({ kind: 'FREE', charged: 0 });
    const q = await quote(p.tok);
    expect(q).toMatchObject({ free: false, freeLeft: 0, price: 7, currency: 'coins' });
    const paid = await rename(p.tok, '改名三號', { price: q.price, currency: q.currency, expiresAt: q.expiresAt });
    expect(paid.body.data, JSON.stringify(paid.body.error)).toMatchObject({ kind: 'PAID', charged: 7 });
  });

  it('follows a newly published price without a code change', async () => {
    const p = await player();
    await publishSynthetic(
      h,
      {
        releaseId: 'r-v8-rn-2',
        seq: 2,
        config: user({ freeNicknameChanges: 0, nicknameChangePrice: 12 }),
      } as never,
      'r-v8-rn-1',
    );
    const q = await quote(p.tok);
    expect(q).toMatchObject({ free: false, freeLeft: 0, price: 12 });
    // a quote with the old price is refused, never charged
    const stale = await rename(p.tok, '舊價格', { price: 7, currency: 'coins', expiresAt: q.expiresAt });
    expect(stale.body.error?.code).toBe('PRICE_CHANGED');
  });
});

describe('owner-enabled gems rename', () => {
  it('quotes the configured default gems price and debits it once after the two free changes', async () => {
    await publishSynthetic(
      h,
      {
        releaseId: 'r-v8-rn-gems',
        seq: 3,
        config: { flags: { paidRename: true }, user: { nicknameChangeCooldownMs: 0 } },
      } as never,
      'r-v8-rn-2',
    );
    const p = await player();
    expect(await quote(p.tok)).toMatchObject({ enabled: true, free: true, freeLeft: 2 });
    expect((await rename(p.tok, '候場玩家')).body.data).toMatchObject({ kind: 'FREE', charged: 0 });
    expect((await rename(p.tok, '登台玩家')).body.data).toMatchObject({ kind: 'FREE', charged: 0 });
    expect(await quote(p.tok)).toMatchObject({
      free: false,
      freeLeft: 0,
      price: 30,
      currency: 'gems',
      affordable: false,
    });
    await h.api.begin((tx) =>
      credit(tx, p.id, 'gems', 50, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
    );
    const q = await quote(p.tok);
    expect(q).toMatchObject({ free: false, currency: 'gems', price: 30, balance: 50, affordable: true });
    const wrong = await rename(p.tok, '聚光玩家', { price: q.price, currency: 'coins', expiresAt: q.expiresAt });
    expect(wrong.body.error?.code).toBe('PRICE_CHANGED');
    const opts = {
      token: p.tok,
      idem: idemKey(),
      body: { nickname: '聚光玩家', expect: { price: q.price, currency: q.currency, expiresAt: q.expiresAt } },
    };
    const first = await call(h, 'POST', '/v1/me/nickname', opts);
    const replay = await call(h, 'POST', '/v1/me/nickname', opts);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ nickname: '聚光玩家', kind: 'PAID', charged: 30, currency: 'gems' });
    expect(replay.status).toBe(200);
    expect(replay.body.data).toEqual(first.body.data);
    expect(await quote(p.tok)).toMatchObject({ balance: 20, currency: 'gems' });
    const receipts = await h.admin<{ currency: string; price: number }[]>`
      SELECT currency, price FROM game.nickname_changes WHERE user_id = ${p.id} AND kind = 'PAID'`;
    expect(receipts).toEqual([{ currency: 'gems', price: 30 }]);
  });
});
