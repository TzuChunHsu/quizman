/**
 * What the busiest requests may cost (docs/SERVER_LOAD.md). A player's phone sends these on every launch or every few
 * minutes, so a statement added to one of them is multiplied by everybody who has the app. Raise a number here only
 * together with the reason. bench/request-cost.ts prints the same for every endpoint, with bytes and CPU.
 */
import { connect } from '@ka/db';
import { DEFAULT_CONFIG } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startWireProxy, type WireProxy } from '../bench/wire-proxy';
import { createApp } from '../src/app';
import { rolloverSeason } from '../src/jobs/tasks';
import { ADMIN_URL, call, newIsolate, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let proxy: WireProxy;
const players = [uid(), uid(), uid()];

beforeAll(async () => {
  h = await setup('request_budget');
  await publishSynthetic(h, {
    releaseId: 'r-budget-1',
    seq: 1,
    config: {
      flags: { friends: true, referrals: true, missions: true },
      shop: { ads: { ...DEFAULT_CONFIG.shop.ads, provider: 'levelplay' } },
    },
  });
  await rolloverSeason(h.api, h.clock.now());
  const target = new URL(ADMIN_URL);
  proxy = await startWireProxy({ targetHost: target.hostname, targetPort: Number(target.port || 5432) });
  const url = new URL(ADMIN_URL);
  url.port = String(proxy.port);
  url.pathname = '/ka_test_request_budget';
  url.username = 'quizman_api';
  url.password = 'quizman_api_test';
  h.deps.sql = connect({ url: url.toString(), max: 4 });
  h.deps.levelplay = [{ appKey: 'iosApp01', unit: 'iosUnit01', privateKey: 'test-budget-fixture' }];
  h.app = createApp(h.deps);
  for (const u of players) {
    expect((await call(h, 'GET', '/v1/me', { token: await token(h, u) })).status).toBe(200);
    await h.admin`INSERT INTO game.ratings (season_id, answer_mode, user_id, rating, games, wins)
      SELECT season_id, 'MULTIPLE_CHOICE', ${u}, ${1000 + players.indexOf(u)}, 3, 1 FROM game.seasons WHERE status = 'ACTIVE'`;
  }
});
afterAll(async () => {
  await h?.deps.sql.end();
  await proxy?.close();
  await h?.close();
});

async function statements(method: string, path: string, user: string | null, body?: unknown) {
  const t = user ? await token(h, user) : undefined;
  proxy.reset();
  const r = await call(h, method, path, { token: t, body });
  expect(r.status, `${path}: ${JSON.stringify(r.body?.error)}`).toBe(200);
  return proxy.snapshot().statements;
}

describe('statements of a request in a warm isolate', () => {
  it('includes the LevelPlay migration check in the existing two-statement budget', async () => {
    const path = '/v1/liveops?lpApp=iosApp01&lpUnit=iosUnit01';
    const t = await token(h, players[0]!);
    await statements('GET', path, players[0]!);
    proxy.reset();
    const r = await call(h, 'GET', path, { token: t });
    expect(r.body.data.ads.provider).toBe('levelplay');
    expect(proxy.snapshot().statements).toBeLessThanOrEqual(2);
  });
  it.each([
    ['GET', '/v1/config', 1],
    ['GET', '/v1/me', 2],
    ['GET', '/v1/me/mail/unread-count', 2],
    ['GET', '/v1/liveops', 2],
    ['GET', '/v1/me/missions', 7],
    ['GET', '/v1/ranked/availability', 2],
    ['GET', '/v1/shop/rotation', 2],
    ['GET', '/v1/me/wardrobe', 4],
    ['GET', '/v1/referral', 4],
    ['POST', '/v1/social/presence', 2],
  ] as const)('%s %s: at most %i', async (method, path, limit) => {
    const body = method === 'POST' ? { state: 'ONLINE' } : undefined;
    await statements(method, path, players[0]!, body);
    await statements(method, path, players[1]!, body);
    const again = await statements(method, path, players[1]!, body);
    expect(again).toBeLessThanOrEqual(limit);
  });
});

describe('the leaderboard', () => {
  const path = '/v1/leaderboards/ranked?answerMode=MULTIPLE_CHOICE&top=100';

  it('is read once for everybody, and again when its time is over', async () => {
    newIsolate();
    expect(await statements('GET', path, null)).toBeGreaterThan(0);
    for (let i = 0; i < 25; i++) expect(await statements('GET', path, null)).toBe(0);
    h.clock.advance(31_000);
    const [first, ...rest] = await Promise.all(Array.from({ length: 20 }, () => call(h, 'GET', path)));
    expect(first!.status).toBe(200);
    for (const r of rest) expect(r.body.data.ladder).toEqual(first!.body.data.ladder);
  });

  it('carries what a phone needs to find its own place', async () => {
    newIsolate();
    const { data } = (await call(h, 'GET', path)).body;
    expect(data.ladder).toEqual([
      [1002, 1],
      [1001, 1],
      [1000, 1],
    ]);
    expect(data.entries.map((e: { rating: number }) => e.rating)).toEqual([1002, 1001, 1000]);
    expect(Date.parse(data.asOf)).toBe(h.clock.now());
    // a page further down is the old answer without them
    expect(
      (await call(h, 'GET', '/v1/leaderboards/ranked?answerMode=MULTIPLE_CHOICE')).body.data.ladder,
    ).toBeUndefined();
  });
});

it('omits only unchanged static fields and keeps the validator across representations', async () => {
  const full = await call(h, 'GET', '/v1/config');
  const hash = full.body.data.staticHash;
  expect(hash).toBeTruthy();
  const partial = await call(h, 'GET', '/v1/config', { headers: { 'X-QuizMan-Static': hash } });
  expect(partial.body.data.partial).toBe(true);
  expect(partial.body.data.config).not.toHaveProperty('ui');
  expect(partial.body.data.config.flags).toEqual(full.body.data.config.flags);
  expect(partial.body.data.config.maintenance).toBe(full.body.data.config.maintenance);
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
  expect(bytes(partial.body.data)).toBeLessThan(bytes(full.body.data));
  const changed = await call(h, 'GET', '/v1/config', { headers: { 'X-QuizMan-Static': 'stale' } });
  expect(changed.body.data).toEqual(full.body.data);
  const notModified = await h.app.request('/v1/config', {
    headers: { 'X-QuizMan-Static': hash, 'If-None-Match': full.headers.get('etag')! },
  });
  expect(notModified.status).toBe(304);
});
