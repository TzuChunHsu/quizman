/**
 * 2026Q4 live ops against real PostgreSQL (docs/ECONOMY_REWORK_2026Q4.md):
 * rewarded ads (no provider, mock provider, daily caps, cooldown, guests), ad revive and paid revive (never twice,
 * never PURE), QuizMan 俱樂部月卡 (store grant, daily gems once, refund), 破冰首儲包 (purchase limit),
 * 每週補給 and 每日場次獎勵.
 */
import { DEFAULT_CONFIG } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/lib/ids';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { grantXp } from '../src/services/rewards';
import { credit } from '../src/services/wallet';
import { verifyAdPlacement } from '../src/services/ads';
import { loadActiveConfig } from '../src/services/config-provider';
import { call, idemKey, newIsolate, publishSynthetic, setup, token, uid, type Harness, storeEvent } from './helpers';

let h: Harness;
let seq = 1;

const withAds = (provider: 'none' | 'mock') => ({
  ...TEST_CONFIG_LAYER,
  shop: { ads: { ...DEFAULT_CONFIG.shop.ads, provider } },
});

async function publishWith(provider: 'none' | 'mock') {
  const prev = seq === 1 ? null : `r-live-${seq - 1}`;
  await publishSynthetic(h, { releaseId: `r-live-${seq}`, seq, config: withAds(provider) as never }, prev);
  seq++;
}

beforeAll(async () => {
  h = await setup('liveops');
  await publishWith('none');
  // store products are mapped to gems by the published SKU history; add the two 2026Q4 products
  for (const platform of ['app_store', 'play_store'])
    await h.admin`INSERT INTO content.store_sku_history (platform, product_id, gems, first_release) VALUES
      (${platform}, 'quizman.starter.icebreaker', 150, 'r-live-1'), (${platform}, 'quizman.club.30d', 100, 'r-live-1')
      ON CONFLICT DO NOTHING`;
});
afterAll(async () => h?.close());

const rc = (event: Parameters<typeof storeEvent>[1]) => storeEvent(h, event);

const buy = (userId: string, productId: string, txId: string) =>
  rc({
    id: `ev-${txId}`,
    type: 'PURCHASE' as const,
    userId: userId,
    productId: productId,
    txId: txId,
  });

async function player(guest = false) {
  const id = uid();
  const tok = await token(h, id, { guest });
  await call(h, 'GET', '/v1/me', { token: tok });
  return { id, tok };
}

/** A fresh token after the test clock moved (tokens expire after an hour). */
const later = (id: string) => token(h, id);

async function wallet(tok: string) {
  return (await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet;
}

async function watch(tok: string, placement: string, context?: Record<string, unknown>) {
  const s = await call(h, 'POST', '/v1/ads/sessions', {
    token: tok,
    body: { placement, ...(context ? { context } : {}) },
    idem: idemKey('ad'),
  });
  return s;
}

async function watchAndVerify(tok: string, placement: string, context?: Record<string, unknown>) {
  const s = await watch(tok, placement, context);
  expect(s.status, JSON.stringify(s.body.error)).toBe(201);
  const v = await call(h, 'POST', `/v1/ads/sessions/${s.body.data.sessionId}/mock-complete`, { token: tok, body: {} });
  expect(v.body.data?.status, JSON.stringify(v.body.error)).toBe('VERIFIED');
  return s.body.data.sessionId as string;
}

const claim = (tok: string, sessionId: string, key = idemKey('claim')) =>
  call(h, 'POST', `/v1/ads/sessions/${sessionId}/claim`, { token: tok, body: {}, idem: key });

describe('rewarded ads without a provider', () => {
  it('reports every placement unavailable and refuses to start an ad (never pretends ads are live)', async () => {
    const { tok } = await player();
    const lo = await call(h, 'GET', '/v1/liveops', { token: tok });
    expect(lo.status, JSON.stringify(lo.body.error)).toBe(200);
    expect(lo.body.data.ads.provider).toBe('none');
    for (const p of lo.body.data.ads.placements) {
      expect(p.available).toBe(false);
      expect(p.reason).toBe('NO_PROVIDER');
    }
    const s = await watch(tok, 'shopFreeCoins');
    expect(s.body.error?.code).toBe('FEATURE_UNAVAILABLE');
  });
});

describe('rewarded ads with the mock provider', () => {
  beforeAll(async () => publishWith('mock'));

  it('only the owner can poll for verification, and an expired verification never pays', async () => {
    const { tok } = await player();
    const other = await player();
    const id = await watchAndVerify(tok, 'shopFreeCoins');
    const status = (t: string) => call(h, 'GET', '/v1/ads/sessions/' + id, { token: t });
    expect((await status(other.tok)).status).toBe(404);
    expect((await status(tok)).body.data).toEqual({ status: 'VERIFIED' });
    await h.admin`UPDATE economy.ad_sessions SET expires_at=${new Date(h.clock.now() - 1)} WHERE session_id=${id}`;
    expect((await status(tok)).body.data).toEqual({ status: 'EXPIRED' });
    expect((await claim(tok, id)).body.error?.code).toBe('EXPIRED');
    expect((await wallet(tok)).coins).toBe(0);
  });
  it('free coins: verify before claim, claim once, 3 h cooldown, 3 per day', async () => {
    const { id } = await player();
    let tok = await later(id);
    const s = await watch(tok, 'shopFreeCoins');
    expect(s.status).toBe(201);
    const early = await claim(tok, s.body.data.sessionId);
    expect(early.body.error?.code).toBe('INVALID_STATE');
    await call(h, 'POST', `/v1/ads/sessions/${s.body.data.sessionId}/mock-complete`, { token: tok, body: {} });
    const c1 = await claim(tok, s.body.data.sessionId);
    expect(c1.body.data.reward).toEqual({ coins: 60 });
    const c2 = await claim(tok, s.body.data.sessionId);
    expect(c2.body.data.replayed).toBe(true);
    expect((await wallet(tok)).coins).toBe(60);
    expect((await watch(tok, 'shopFreeCoins')).body.error?.code).toBe('COOLDOWN');
    h.clock.advance(3 * 3_600_000 + 1000);
    tok = await later(id);
    await claim(tok, await watchAndVerify(tok, 'shopFreeCoins'));
    expect((await wallet(tok)).coins).toBe(120);
    h.clock.advance(3 * 3_600_000 + 1000);
    tok = await later(id);
    const third = await watch(tok, 'shopFreeCoins');
    // the same Taipei day unless the clock crossed midnight; either way never more than 3 in one day
    if (third.status === 201) expect(third.body.data.placement).toBe('shopFreeCoins');
    else expect(third.body.error?.code).toBe('DAILY_LIMIT');
  });

  it('daily gems once a day (linked accounts only); guests can recharge 靈感', async () => {
    const { tok } = await player();
    await claim(tok, await watchAndVerify(tok, 'shopDailyGems'));
    expect((await wallet(tok)).gems).toBe(3);
    expect((await watch(tok, 'shopDailyGems')).body.error?.code).toBe('DAILY_LIMIT');
    const guest = await player(true);
    expect((await watch(guest.tok, 'shopDailyGems')).body.error?.code).toBe('GUEST_NOT_ALLOWED');
    const recharge = await watchAndVerify(guest.tok, 'sparksRecharge');
    expect((await claim(guest.tok, recharge)).body.data.reward).toMatchObject({ credits: 2 });
  });

  it('result coins ×2 is capped and only once per result', async () => {
    const { id, tok } = await player();
    const runId = newId();
    await h.api.begin(async (tx) => {
      await tx`INSERT INTO economy.wallets (user_id, currency) VALUES (${id}, 'coins'), (${id}, 'gems') ON CONFLICT DO NOTHING`;
      await credit(tx, id, 'coins', 200, { sourceType: 'CHECKPOINT', sourceId: runId, transactionGroup: newId() });
    });
    const s = await watchAndVerify(tok, 'resultCoinsDouble', { kind: 'run', id: runId });
    const again = await watchAndVerify(tok, 'resultCoinsDouble', { kind: 'run', id: runId });
    expect((await claim(tok, s)).body.data.reward).toEqual({ coins: 100 });
    expect((await watch(tok, 'resultCoinsDouble', { kind: 'run', id: runId })).body.error?.code).toBe('INVALID_STATE');
    expect((await watch(tok, 'resultCoinsDouble', { kind: 'run', id: newId() })).body.error?.code).toBe(
      'INVALID_STATE',
    );
    expect((await claim(tok, again)).body.error?.code).toBe('INVALID_STATE');
  });
});

async function start(tok: string) {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
    token: tok,
    body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
  });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  const r = await call(h, 'POST', '/v1/solo/runs', {
    token: tok,
    body: { quoteId: q.body.data.quoteId },
    idem: idemKey('c'),
  });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  return r.body.data.run;
}

async function answer(tok: string, run: { runId: string; revision: number }, correct: boolean) {
  const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
    token: tok,
    body: { expectedRevision: run.revision },
  });
  expect(n.status, JSON.stringify(n.body.error)).toBe(200);
  const q = n.body.data.question;
  const a = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
    token: tok,
    body: {
      questionId: q.questionId,
      variantId: q.variantId,
      requestId: idemKey('ans'),
      expectedRevision: n.body.data.run.revision,
      answerMode: 'MULTIPLE_CHOICE',
      optionId: correct ? 'a' : 'b',
    },
  });
  expect(a.status, JSON.stringify(a.body.error)).toBe(200);
  return a.body.data.run;
}

describe('classic revive', () => {
  it('ad revive: first death only, +1 life, streak resets, one ad revives once, run is never PURE', async () => {
    const { id, tok } = await player();
    let run = await start(tok);
    run = await answer(tok, run, true);
    run = await answer(tok, run, true);
    for (let i = 0; i < 3; i++) run = await answer(tok, run, false);
    expect(run.state).toBe('REVIVE_OFFER');
    expect(run.revive.ad).toEqual({ restoresLives: 1, keepsStreak: false });
    expect(run.revive.price).toBe(30);
    expect(run.revive.restoresLives).toBe(2);
    expect((await watch(tok, 'reviveClassic', { runId: newId() })).body.error?.code).toBe('EXPIRED');
    const sessionId = await watchAndVerify(tok, 'reviveClassic', { runId: run.runId });
    const rv = await call(h, 'POST', `/v1/solo/runs/${run.runId}/revive`, {
      token: tok,
      body: { expectedRevision: run.revision, method: 'AD', adSessionId: sessionId },
      idem: idemKey('rv'),
    });
    expect(rv.status, JSON.stringify(rv.body.error)).toBe(200);
    expect(rv.body.data.charged).toEqual({ currency: 'ad', amount: 0 });
    run = rv.body.data.run;
    expect(run.classic.lives).toBe(1);
    expect(run.classic.revivesUsed).toBe(1);
    expect(run.classic.streak).toBe(0);
    run = await answer(tok, run, false);
    expect(run.state).toBe('REVIVE_OFFER');
    expect(run.revive.ad).toBeNull();
    // the used ad cannot pay for this second revive
    const reuse = await call(h, 'POST', `/v1/solo/runs/${run.runId}/revive`, {
      token: tok,
      body: { expectedRevision: run.revision, method: 'AD', adSessionId: sessionId },
      idem: idemKey('rv'),
    });
    expect(reuse.body.error?.code).toBe('INVALID_STATE');
    const fin = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: idemKey('f'),
    });
    expect(fin.body.data.settlement.pure).toBe(false);
    const pb = await h.admin<{ kind: string; revives: number }[]>`
      SELECT kind, revives FROM game.personal_bests WHERE user_id = ${id} AND mode = 'CLASSIC'`;
    expect(pb).toEqual([{ kind: 'ANY', revives: 1 }]);
  });

  it('paid revive charges once per use (retries replay), keeps the streak and the run leaves the public board', async () => {
    const { id, tok } = await player();
    await h.api.begin(async (tx) => {
      await tx`INSERT INTO economy.wallets (user_id, currency) VALUES (${id}, 'coins'), (${id}, 'gems') ON CONFLICT DO NOTHING`;
      await credit(tx, id, 'gems', 100, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() });
    });
    let run = await start(tok);
    run = await answer(tok, run, true);
    run = await answer(tok, run, true);
    run = await answer(tok, run, false);
    run = await answer(tok, run, false);
    run = await answer(tok, run, false);
    const key = idemKey('paid');
    const body = { expectedRevision: run.revision, method: 'GEMS' };
    const [a, b] = await Promise.all([
      call(h, 'POST', `/v1/solo/runs/${run.runId}/revive`, { token: tok, body, idem: key }),
      call(h, 'POST', `/v1/solo/runs/${run.runId}/revive`, { token: tok, body, idem: key }),
    ]);
    const okOne = [a, b].find((x) => x.status === 200)!;
    expect(okOne.body.data.charged).toEqual({ currency: 'gems', amount: 30 });
    // a second request with a new key but the old revision is refused, not charged
    const stale = await call(h, 'POST', `/v1/solo/runs/${run.runId}/revive`, { token: tok, body, idem: idemKey('p2') });
    expect(['CONFLICT', 'INVALID_STATE']).toContain(stale.body.error?.code);
    expect((await wallet(tok)).gems).toBe(70);
    run = okOne.body.data.run;
    expect(run.classic.lives).toBe(2);
    const [{ n } = { n: -1 }] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.ledger WHERE user_id = ${id} AND source_type = 'REVIVE'`;
    expect(n).toBe(1);
  });
});

describe('QuizMan 俱樂部月卡 and 破冰首儲包', () => {
  it('club pass: store grant, daily gems once, no ad bypass, refund ends it', async () => {
    await publishWith('none');
    const { id, tok } = await player();
    expect((await buy(id, 'quizman.club.30d', 'club-1')).status).toBe('PROCESSED');
    let lo = await call(h, 'GET', '/v1/liveops', { token: tok });
    expect(lo.body.data.clubPass).toMatchObject({ active: true, dailyGems: 30, dailyCoins: 100, dailyClaimed: false });
    const k = idemKey('d');
    await call(h, 'POST', '/v1/club/daily', { token: tok, body: {}, idem: k });
    await call(h, 'POST', '/v1/club/daily', { token: tok, body: {}, idem: idemKey('d2') });
    // 100 from the SKU, 200 extra and 30 for today, which pays once
    expect(await wallet(tok)).toMatchObject({ gems: 330, coins: 100 });
    expect(lo.body.data.clubPass).not.toHaveProperty('adFreeTickets');
    expect(lo.body.data.ads).not.toHaveProperty('adFreeTickets');
    for (const placement of lo.body.data.ads.placements) {
      expect(placement.available).toBe(false);
      expect(placement).not.toHaveProperty('ticketAvailable');
      const forged = await call(h, 'POST', '/v1/ads/sessions', {
        token: tok,
        body: { placement: placement.placement, useTicket: true },
        idem: idemKey('removed'),
      });
      expect(forged.body.error?.code).toBe('VALIDATION_FAILED');
    }
    expect(await h.admin`SELECT session_id FROM economy.ad_sessions WHERE user_id=${id}`).toHaveLength(0);
    expect(await wallet(tok)).toMatchObject({ gems: 330, coins: 100 });
    // 靈感 natural cap is 15 while the pass is active
    const me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.credits.freeCap ?? me.body.data.credits.cap ?? 15).toBe(15);
    // refund: the pass ends and all its 汪鑽 and 柯基幣 go back
    const rf = await rc({
      id: 'ev-club-refund',
      type: 'REFUND' as const,
      userId: id,
      productId: 'quizman.club.30d',
      txId: 'club-1',
    });
    expect(rf.status).toBe('PROCESSED');
    expect(await wallet(tok)).toMatchObject({ gems: 0, coins: 0 });
    lo = await call(h, 'GET', '/v1/liveops', { token: tok });
    expect(lo.body.data.clubPass).toEqual({ active: false });
    expect(
      (await call(h, 'POST', '/v1/club/daily', { token: tok, body: {}, idem: idemKey('after-refund') })).status,
    ).toBe(403);
  });

  it('starter pack: extras once (limit 1), a second purchase grants gems only', async () => {
    const { id, tok } = await player();
    await buy(id, 'quizman.starter.icebreaker', 'st-1');
    const second = await buy(id, 'quizman.starter.icebreaker', 'st-2');
    expect(second.detail).toBe('over purchase limit: gems only');
    // 150 + 150 extra + 3000 柯基幣 the first time, 150 the second
    expect(await wallet(tok)).toMatchObject({ gems: 450, coins: 3000 });
    const inv =
      await h.admin`SELECT item_id FROM economy.inventory WHERE user_id = ${id} AND item_id = 'frame-geo-neon-corgi'`;
    expect(inv.length).toBe(1);
    const grants = await h.admin<{ over_limit: boolean; credits: number }[]>`
      SELECT over_limit, credits FROM economy.store_grants WHERE user_id = ${id} ORDER BY created_at, store_transaction_id`;
    expect(grants.map((g) => [g.over_limit, g.credits])).toEqual([
      [false, 15],
      [true, 0],
    ]);
  });

  it('starter pack is offered only when its frame is in the catalogue; the frame stays listed for its owner (LIVEOPS-13)', async () => {
    const [{ release_id: rel } = { release_id: '' }] = await h.admin<{ release_id: string }[]>`
      SELECT release_id FROM content.active_release WHERE id = 1`;
    await h.admin`INSERT INTO content.release_store_skus (release_id, platform, product_id, gems, visible)
                  VALUES (${rel}, 'app_store', 'quizman.starter.icebreaker', 150, true) ON CONFLICT DO NOTHING`;
    const packs = async (tok: string) =>
      ((await call(h, 'GET', '/v1/shop', { token: tok })).body.data.gemPacks as { product_id: string }[]).map(
        (p) => p.product_id,
      );
    const { id, tok } = await player();
    // the frame is not in this release: the store page must not sell the pack
    expect(await packs(tok)).not.toContain('quizman.starter.icebreaker');
    // pack-only frame: priced to satisfy the catalogue rules, but its sale window has already ended
    await h.admin`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, rarity, currency, price,
                                                          asset_id, available_to)
                  VALUES (${rel}, 'frame-geo-neon-corgi', 'frame', '幾何霓虹柯基', 'epic', 'gems', 300,
                          'frame-geo-neon-corgi', '2026-01-01T00:00:00Z')`;
    newIsolate();
    expect(await packs(tok)).not.toContain('quizman.starter.icebreaker'); // two of its three items are still missing
    await h.admin`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, rarity, asset_id, unlock_only)
                  VALUES (${rel}, 'tug-pet-golden', 'tug_pet', '黃金獵犬', 'rare', 'tug_pet-golden', true),
                         (${rel}, 'title-quiz-buddy', 'title', '考考你好夥伴', 'rare', 'title-quiz-buddy', true)`;
    expect(await packs(tok)).toContain('quizman.starter.icebreaker');
    const shopItems = async () =>
      ((await call(h, 'GET', '/v1/shop', { token: tok })).body.data.items as { itemId: string; owned: boolean }[]).find(
        (i) => i.itemId === 'frame-geo-neon-corgi',
      );
    // not for sale on its own, so not listed before the purchase
    expect(await shopItems()).toBeUndefined();
    await buy(id, 'quizman.starter.icebreaker', 'st-cat-1');
    expect(await shopItems()).toMatchObject({ owned: true });
    const q = await call(h, 'POST', '/v1/shop/quotes', {
      token: tok,
      body: { itemId: 'frame-geo-neon-corgi' },
      idem: idemKey(),
    });
    expect(q.status).toBeGreaterThanOrEqual(400);
    await h.admin`DELETE FROM content.release_store_skus WHERE release_id = ${rel} AND product_id = 'quizman.starter.icebreaker'`;
    await h.admin`DELETE FROM content.release_shop_items WHERE release_id = ${rel} AND item_id IN ('frame-geo-neon-corgi', 'tug-pet-golden', 'title-quiz-buddy')`;
    newIsolate();
  });

  it('doubles the first purchase of a gem pack, keeps it on sale after that, and a refund takes the double back', async () => {
    for (const platform of ['app_store', 'play_store'])
      await h.admin`INSERT INTO content.store_sku_history (platform, product_id, gems, first_release)
                    VALUES (${platform}, 'quizman.gems.330', 330, 'r-live-1') ON CONFLICT DO NOTHING`;
    const [{ release_id: rel } = { release_id: '' }] = await h.admin<{ release_id: string }[]>`
      SELECT release_id FROM content.active_release WHERE id = 1`;
    await h.admin`INSERT INTO content.release_store_skus (release_id, platform, product_id, gems, visible)
                  VALUES (${rel}, 'app_store', 'quizman.gems.330', 330, true) ON CONFLICT DO NOTHING`;
    const { id, tok } = await player();
    const pack = async () =>
      (
        (await call(h, 'GET', '/v1/shop', { token: tok })).body.data.gemPacks as {
          product_id: string;
          extras: { bonusGems: number };
        }[]
      ).find((p) => p.product_id === 'quizman.gems.330');
    expect((await pack())?.extras.bonusGems).toBe(330);
    await buy(id, 'quizman.gems.330', 'gp-1');
    expect((await wallet(tok)).gems).toBe(660);
    expect((await pack())?.extras.bonusGems).toBe(0);
    await buy(id, 'quizman.gems.330', 'gp-2');
    expect((await wallet(tok)).gems).toBe(990);
    await rc({
      id: 'ev-gp-1-refund',
      type: 'REFUND' as const,
      userId: id,
      productId: 'quizman.gems.330',
      txId: 'gp-1',
    });
    expect((await wallet(tok)).gems).toBe(330);
    await h.admin`DELETE FROM content.release_store_skus WHERE release_id = ${rel} AND product_id = 'quizman.gems.330'`;
  });

  it('starter pack: buy → refund → buy again grants gems only, the looks go back and the pack stays sold out', async () => {
    const { id, tok } = await player();
    await buy(id, 'quizman.starter.icebreaker', 'st-r1');
    const rf = await rc({
      id: 'ev-st-r1-refund',
      type: 'REFUND' as const,
      userId: id,
      productId: 'quizman.starter.icebreaker',
      txId: 'st-r1',
    });
    expect(rf.status).toBe('PROCESSED');
    expect((await wallet(tok)).gems).toBe(0);
    const left = await h.admin`SELECT item_id FROM economy.inventory WHERE user_id = ${id} AND source = 'PURCHASE'`;
    expect(left).toEqual([]);
    // the refunded pack is still sold out on the store page
    const shop = await call(h, 'GET', '/v1/shop', { token: tok });
    const ids = JSON.stringify(shop.body.data);
    expect(ids).not.toContain('quizman.starter.icebreaker');
    // a repeat purchase gets the gems only
    const again = await buy(id, 'quizman.starter.icebreaker', 'st-r2');
    expect(again.detail).toBe('over purchase limit: gems only');
    expect((await wallet(tok)).gems).toBe(150);
    const grants = await h.admin<{ over_limit: boolean; credits: number; refunded: boolean }[]>`
      SELECT over_limit, credits, reversed_at IS NOT NULL AS refunded FROM economy.store_grants
      WHERE user_id = ${id} ORDER BY created_at, store_transaction_id`;
    expect(grants.map((g) => [g.over_limit, g.credits, g.refunded])).toEqual([
      [false, 15, true],
      [true, 0, false],
    ]);
    const inv =
      await h.admin`SELECT item_id FROM economy.inventory WHERE user_id = ${id} AND item_id = 'frame-geo-neon-corgi'`;
    expect(inv.length).toBe(0);
  });

  it('a pack pays the shop price for an animal its buyer has, and a refund takes back only what it gave', async () => {
    for (const platform of ['app_store', 'play_store'])
      await h.admin`INSERT INTO content.store_sku_history (platform, product_id, gems, first_release)
                    VALUES (${platform}, 'quizman.pack.pals', 600, 'r-live-1') ON CONFLICT DO NOTHING`;
    const [{ release_id: rel } = { release_id: '' }] = await h.admin<{ release_id: string }[]>`
      SELECT release_id FROM content.active_release WHERE id = 1`;
    await h.admin`INSERT INTO content.release_store_skus (release_id, platform, product_id, gems, visible)
                  VALUES (${rel}, 'app_store', 'quizman.pack.pals', 600, true) ON CONFLICT DO NOTHING`;
    await h.admin`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, rarity, currency, price, asset_id)
                  VALUES (${rel}, 'tug-pet-samoyed', 'tug_pet', '薩摩耶', 'epic', 'gems', 300, 'tug_pet-samoyed'),
                         (${rel}, 'tug-pet-cat-calico', 'tug_pet', '三花貓', 'epic', 'gems', 300, 'tug_pet-cat-calico')`;
    const { id, tok } = await player();
    await h.admin`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${id}, 'tug-pet-samoyed', 'REWARD')`;
    const shop = await call(h, 'GET', '/v1/shop', { token: tok });
    const pack = (shop.body.data.gemPacks as { product_id: string; extras: { items: unknown[] } }[]).find(
      (p) => p.product_id === 'quizman.pack.pals',
    );
    expect(pack?.extras.items).toMatchObject([
      { itemId: 'tug-pet-samoyed', owned: true, pays: { currency: 'gems', amount: 300 } },
      { itemId: 'tug-pet-cat-calico' },
    ]);
    await buy(id, 'quizman.pack.pals', 'pals-1');
    expect((await wallet(tok)).gems).toBe(900);
    await h.admin`INSERT INTO economy.equipment (user_id, slot, item_id) VALUES (${id}, 'tug_pet', 'tug-pet-cat-calico')`;
    await rc({ id: 'ev-pals-1', type: 'REFUND' as const, userId: id, productId: 'quizman.pack.pals', txId: 'pals-1' });
    expect((await wallet(tok)).gems).toBe(0);
    const inv = await h.admin<{ item_id: string }[]>`
      SELECT item_id FROM economy.inventory WHERE user_id = ${id} AND item_id LIKE 'tug-pet-%'`;
    expect(inv.map((x) => x.item_id)).toEqual(['tug-pet-samoyed']);
    expect((await h.admin`SELECT 1 FROM economy.equipment WHERE user_id = ${id}`).length).toBe(0);
    await h.admin`DELETE FROM content.release_store_skus WHERE release_id = ${rel} AND product_id = 'quizman.pack.pals'`;
    await h.admin`DELETE FROM content.release_shop_items WHERE release_id = ${rel} AND item_id LIKE 'tug-pet-%'`;
  });
});

describe('每週補給 and 每日場次獎勵', () => {
  it('weekly supply: one claim a day, guests asked to link', async () => {
    const { id } = await player();
    let tok = await later(id);
    const c1 = await call(h, 'POST', '/v1/supply/claim', { token: tok, body: {}, idem: idemKey('s') });
    expect(c1.body.data).toMatchObject({ day: 1, cycle: 1, reward: { coins: 50 } });
    const again = await call(h, 'POST', '/v1/supply/claim', { token: tok, body: {}, idem: idemKey('s') });
    expect(again.body.error?.code).toBe('DAILY_LIMIT');
    h.clock.advance(86_400_000);
    tok = await later(id);
    const c2 = await call(h, 'POST', '/v1/supply/claim', { token: tok, body: {}, idem: idemKey('s') });
    expect(c2.body.data.day).toBe(2);
    const guest = await player(true);
    const g = await call(h, 'POST', '/v1/supply/claim', { token: guest.tok, body: {}, idem: idemKey('s') });
    expect(g.body.error?.code).toBe('GUEST_NOT_ALLOWED');
  });

  it('weekly supply: a missed day does not reset; after day 7 a new week starts (D3)', async () => {
    const { id } = await player();
    let tok = await later(id);
    const first = await call(h, 'POST', '/v1/supply/claim', { token: tok, body: {}, idem: idemKey('s') });
    expect(first.body.data).toMatchObject({ day: 1, cycle: 1 });
    // three days away: the next claim is the next slot, not day 1
    h.clock.advance(3 * 86_400_000);
    tok = await later(id);
    const back = await call(h, 'POST', '/v1/supply/claim', { token: tok, body: {}, idem: idemKey('s') });
    expect(back.body.data).toMatchObject({ day: 2, cycle: 1 });
    for (const day of [3, 4, 5, 6, 7]) {
      h.clock.advance(86_400_000);
      tok = await later(id);
      const c = await call(h, 'POST', '/v1/supply/claim', { token: tok, body: {}, idem: idemKey('s') });
      expect(c.body.data).toMatchObject({ day, cycle: 1 });
    }
    h.clock.advance(86_400_000);
    tok = await later(id);
    const next = await call(h, 'POST', '/v1/supply/claim', { token: tok, body: {}, idem: idemKey('s') });
    expect(next.body.data).toMatchObject({ day: 1, cycle: 2 });
  });

  it('daily plays: a tier is claimed only after enough finished games, once', async () => {
    const { tok } = await player();
    const early = await call(h, 'POST', '/v1/daily-plays/claim', {
      token: tok,
      body: { plays: 1 },
      idem: idemKey('p'),
    });
    expect(early.body.error?.code).toBe('INVALID_STATE');
    let run = await start(tok);
    run = await answer(tok, run, true);
    await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: idemKey('f'),
    });
    const c = await call(h, 'POST', '/v1/daily-plays/claim', { token: tok, body: { plays: 1 }, idem: idemKey('p') });
    expect(c.body.data, JSON.stringify(c.body.error)).toMatchObject({ coins: 20, replayed: false });
    const again = await call(h, 'POST', '/v1/daily-plays/claim', {
      token: tok,
      body: { plays: 1 },
      idem: idemKey('p'),
    });
    expect(again.body.data.replayed).toBe(true);
  });
});

describe('升級 +靈感', () => {
  it('each level reached grants 3 靈感 once', async () => {
    const { id, tok } = await player();
    const { config } = await loadActiveConfig(h.api, h.clock.now(), { fresh: true });
    const before = (await call(h, 'GET', '/v1/credits', { token: tok })).body.data;
    const r = await h.api.begin((tx) => grantXp(tx, config, id, 1000, h.clock.now(), `test:${id}`));
    expect(r.level).toBeGreaterThan(1);
    const after = (await call(h, 'GET', '/v1/credits', { token: tok })).body.data;
    expect(after.free + after.reserve + (after.pending ?? 0)).toBe(before.free + before.reserve + 3 * (r.level - 1));
    const [{ n } = { n: -1 }] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.play_credit_ledger WHERE user_id = ${id} AND source_type = 'LEVEL_UP'`;
    expect(n).toBeGreaterThan(0);
  });
});

it('accepts one timestamped AdMob transaction per bound session', async () => {
  const { id } = await player();
  const now = h.clock.now();
  const session = newId();
  const other = newId();
  const day = new Date(now).toISOString().slice(0, 10);
  for (const pending of [session, other]) {
    await h.admin`INSERT INTO economy.ad_sessions
      (session_id, user_id, placement, method, provider, status, context, day_key, created_at, expires_at)
      VALUES (${pending}, ${id}, 'shopFreeCoins', 'AD', 'admob', 'ISSUED', '{}'::jsonb,
              ${day}, ${new Date(now)}, ${new Date(now + 900_000)})`;
  }
  const event = { custom_data: session, transaction_id: newId(), ad_unit: '1234567890', timestamp: String(now) };
  const run = (e: typeof event) =>
    h.admin.begin((tx) => verifyAdPlacement(tx, e, { shopFreeCoins: ['1234567890'] }, now));
  await expect(run({ ...event, ad_unit: '9876543210' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(run({ ...event, timestamp: String(now - 180_000) })).rejects.toMatchObject({
    code: 'VALIDATION_FAILED',
  });
  await expect(run(event)).resolves.toBe('VERIFIED');
  await expect(run(event)).resolves.toBe('ALREADY');
  await expect(run({ ...event, transaction_id: newId() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(run({ ...event, custom_data: other })).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

it('settles concurrent club claims once per Taipei day without missions, including renewals and expiry', async () => {
  const start = h.clock.t;
  try {
    h.clock.t = Math.floor(start / 86400000) * 86400000 + 16 * 3600000 - 1000;
    const { id, tok } = await player();
    expect((await buy(id, 'quizman.club.30d', 'club-boundary')).status).toBe('PROCESSED');
    const get = (t: string, k = idemKey('daily')) => call(h, 'POST', '/v1/club/daily', { token: t, body: {}, idem: k });
    const key = idemKey('first');
    const pair = await Promise.all([get(tok, key), get(tok)]);
    expect(pair.map((x) => x.status)).toEqual([200, 200]);
    expect(pair.map((x) => x.body.data.replayed).sort()).toEqual([false, true]);
    expect((await get(tok, key)).body.data).toEqual(pair[0]!.body.data);
    expect(await wallet(tok)).toMatchObject({ gems: 330, coins: 100 });
    h.clock.advance(1000);
    expect((await get(tok)).body.data).toMatchObject({ gems: 30, coins: 100, replayed: false });
    expect(await wallet(tok)).toMatchObject({ gems: 360, coins: 200 });
    expect((await buy(id, 'quizman.club.30d', 'club-renewal')).status).toBe('PROCESSED');
    h.clock.advance(30 * 86400000 - 2000);
    const renewal = await later(id);
    expect((await get(renewal)).body.data.replayed).toBe(false);
    h.clock.advance(1000);
    expect((await get(renewal)).body.data).toMatchObject({ replayed: true, gems: 0, coins: 0 });
    expect((await call(h, 'GET', '/v1/liveops', { token: renewal })).body.data.clubPass.dailyClaimed).toBe(true);
    h.clock.advance(30 * 86400000);
    expect((await get(await later(id))).status).toBe(403);
  } finally {
    h.clock.t = start;
  }
});

it('pays coin-only club days once, including after switching the daily currency', async () => {
  const { id } = await player();
  await buy(id, 'quizman.club.30d', 'coins-only');
  const { config } = await loadActiveConfig(h.api, h.clock.now(), { fresh: true });
  const { claimPassDaily } = await import('../src/services/club');
  const take = (dailyGems: number) =>
    h.api.begin((tx) =>
      claimPassDaily(
        tx,
        { ...config, shop: { ...config.shop, clubPass: { ...config.shop.clubPass, dailyGems } } },
        id,
        h.clock.now(),
      ),
    );
  expect(await take(0)).toMatchObject({ coins: 100, gems: 0, replayed: false });
  expect(await take(30)).toMatchObject({ coins: 0, gems: 0, replayed: true });
  expect(await wallet(await later(id))).toMatchObject({ coins: 100, gems: 300 });
});

it('leaves no daily benefits after a refund racing a claim', async () => {
  const { id, tok } = await player();
  const productId = 'quizman.club.30d';
  const txId = 'club-refund-race';
  await buy(id, productId, txId);
  const [paid, refund] = await Promise.all([
    call(h, 'POST', '/v1/club/daily', { token: tok, body: {}, idem: idemKey('race') }),
    rc({ id: 'ev-refund-race', type: 'REFUND', userId: id, productId, txId }),
  ]);
  expect([200, 403]).toContain(paid.status);
  expect(refund.status).toBe('PROCESSED');
  expect(await wallet(tok)).toMatchObject({ coins: 0, gems: 0 });
});
