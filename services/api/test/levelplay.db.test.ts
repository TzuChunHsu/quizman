import { createHash } from 'node:crypto';
import { DEFAULT_CONFIG } from '@ka/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { signedCall, SECRETS, call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';
import { readLevelPlay } from '../src/services/levelplay';
const app = { appKey: 'iosApp01', unit: 'iosReward01', privateKey: 'fixture-only-levelplay-key' };
let h: Harness;
let seq = 0;
async function publish(provider: 'levelplay' | 'admob') {
  const previous = seq ? 'lp-' + seq : null;
  seq++;
  await publishSynthetic(
    h,
    {
      releaseId: 'lp-' + seq,
      seq,
      config: { ...TEST_CONFIG_LAYER, shop: { ads: { ...DEFAULT_CONFIG.shop.ads, provider } } } as never,
    },
    previous,
  );
}
beforeAll(async () => {
  h = await setup('levelplay');
  await publish('levelplay');
});
afterAll(async () => h?.close());
async function player() {
  const t = await token(h, uid());
  await call(h, 'GET', '/v1/me', { token: t });
  return t;
}
const start = (t: string, lpApp = app.appKey) =>
  call(h, 'POST', '/v1/ads/sessions', { token: t, body: { placement: 'shopFreeCoins', lpApp }, idem: idemKey('ads') });
it('hides ads until configured and allows only matching native applications', async () => {
  const t = await player();
  expect((await call(h, 'GET', '/v1/liveops', { token: t })).body.data.ads.provider).toBe('none');
  expect((await start(t)).status).not.toBe(201);
  h.deps.levelplay = readLevelPlay(JSON.stringify([app]));
  expect((await start(t, 'otherApp')).status).not.toBe(201);
  const status = async (suffix: string) =>
    (await call(h, 'GET', '/v1/liveops' + suffix, { token: t })).body.data.ads.provider;
  expect(await status('')).toBe('none');
  expect(await status('?lpApp=otherApp&lpUnit=' + app.unit)).toBe('none');
  expect(await status('?lpApp=' + app.appKey + '&lpUnit=wrongUnit')).toBe('none');
  expect(await status('?lpApp=' + app.appKey + '&lpUnit=' + app.unit)).toBe('levelplay');
});
it('checks signed account and placement, deduplicates callbacks and allows late claims after cutover', async () => {
  h.deps.levelplay = [app];
  const t = await player();
  const other = await player();
  const a = await start(t);
  expect(a.status, JSON.stringify(a.body.error)).toBe(201);
  const { sessionId, lpAlias } = a.body.data;
  expect(a.body.data.allowedUnits).toEqual([app.unit]);
  expect(lpAlias).toMatch(/^[a-f0-9]{32}$/);
  const b = (await start(other)).body.data;
  const c = (await start(t)).body.data;
  const ts = String(Math.floor(h.clock.now() / 1000));
  function send(id = sessionId, amount = '5', extra = '') {
    const event = 'event123';
    const signature = createHash('md5')
      .update(ts + event + lpAlias + amount + app.privateKey)
      .digest('hex');
    return h.app.request(
      '/webhooks/levelplay-ssv?' +
        new URLSearchParams({
          app: app.appKey,
          uid: lpAlias,
          event,
          timestamp: ts,
          amount,
          signature,
          placement: 'shopFreeCoins',
          dynamicUserId: id.replaceAll('-', ''),
        }) +
        extra,
    );
  }
  const claim = (token: string) =>
    call(h, 'POST', '/v1/ads/sessions/' + sessionId + '/claim', { token, body: {}, idem: idemKey('claim') });
  expect((await send(b.sessionId)).status).toBe(403);
  expect((await send(sessionId, '4')).status).toBe(403);
  expect((await send(sessionId, '5', '&event=override')).status).toBe(401);
  expect((await claim(t)).status).not.toBe(200);
  await publish('admob');
  for (const response of await Promise.all([send(), send()])) {
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('event123:OK');
  }
  expect((await send(c.sessionId)).status).toBe(403);
  expect((await claim(other)).status).not.toBe(200);
  const results = await Promise.all([claim(t), claim(t)]);
  expect(results.map((r) => r.body.data?.replayed).sort()).toEqual([false, true]);
  expect(results[0]!.body.data.reward).toEqual(results[1]!.body.data.reward);
  expect(results[0]!.body.data.reward.coins).toBeGreaterThan(0);
  h.clock.advance(1000);
  const report = await signedCall(h, 'GET', '/internal/analytics/liveops', undefined, SECRETS.publishSigning);
  expect(report.body.data.rows).toContainEqual({
    id: 'ad:shopFreeCoins:levelplay',
    started: 3,
    verified: 1,
    granted: 1,
    refunded: 0,
  });
  for (const secret of [lpAlias, sessionId, app.privateKey, 'event123'])
    expect(JSON.stringify(report.body.data)).not.toContain(secret);
});
