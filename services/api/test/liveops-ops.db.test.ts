import { beforeAll, afterAll, it, expect } from 'vitest';
import { pruneLifecycle } from '../src/jobs/lifecycle';
import { verifyAdPlacement } from '../src/services/ads';
import { setup, uid, signedCall, call, SECRETS, type Harness } from './helpers';
let h: Harness;
beforeAll(async () => {
  h = await setup('liveops_ops', { start: Date.now() });
});
afterAll(async () => h?.close());

it('keeps recent and disputed sessions and grants no direct API delete', async () => {
  const held = uid(),
    old = uid(),
    fresh = uid();
  for (const [user, days] of [
    [held, 100],
    [old, 91],
    [fresh, 89],
  ] as const) {
    await h.admin`INSERT INTO economy.ad_sessions(session_id,user_id,placement,method,provider,day_key,expires_at,created_at)
 VALUES(gen_random_uuid(),${user},'shopDailyGems','AD','admob','old',now()-interval '1 day',now()-${days}*interval '1 day')`;
  }
  await h.admin`INSERT INTO ops.data_holds(subject_type,subject_id,reason,created_by) VALUES('USER',${held},'investigation','test')`;
  await expect(h.api`DELETE FROM economy.ad_sessions`).rejects.toMatchObject({ code: '42501' });
  await expect(h.api`SELECT cleanup.purge_ad_sessions(5001)`).rejects.toThrow();
  expect((await pruneLifecycle(h.api, h.clock.now())).adSessions).toBe(1);
  const kept = await h.admin`SELECT user_id FROM economy.ad_sessions`;
  expect(kept.map((r) => r.user_id).sort()).toEqual([held, fresh].sort());
});

it('requires the bound ad unit, verifies once and projects only aggregate fields over HMAC', async () => {
  const session = uid(),
    user = uid();
  await h.admin`INSERT INTO economy.ad_sessions(session_id,user_id,placement,method,provider,day_key,expires_at,created_at)
 VALUES(${session},${user},'shopDailyGems','AD','admob','today',now()+interval '1 hour',now()-interval '2 minutes')`;
  const verify = (unit: string) =>
    h.api.begin((tx) =>
      verifyAdPlacement(
        tx,
        { custom_data: session, transaction_id: 'first', ad_unit: unit, timestamp: String(h.clock.now()) },
        { shopDailyGems: ['1234567890'] },
        h.clock.now(),
      ),
    );
  await expect(verify('0000000000')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(await verify('1234567890')).toBe('VERIFIED');
  expect(await verify('1234567890')).toBe('ALREADY');
  const path = '/internal/analytics/liveops';
  expect((await call(h, 'GET', path)).status).not.toBe(200);
  const r = await signedCall(h, 'GET', path, undefined, SECRETS.publishSigning);
  expect(r.body.data?.rows).toContainEqual({
    id: 'ad:shopDailyGems:admob',
    started: 1,
    verified: 1,
    granted: 0,
    refunded: 0,
  });
  expect(JSON.stringify(r.body)).not.toContain(user);
  expect(JSON.stringify(r.body)).not.toContain(session);
});

it('refuses retired methods and providers independently in the database', async () => {
  for (const [method, provider] of [
    ['TICKET', 'admob'],
    ['AD', 'ticket'],
    ['TICKET', 'ticket'],
  ] as const) {
    await expect(h.admin`INSERT INTO economy.ad_sessions(session_id,user_id,placement,method,provider,day_key,expires_at)
      VALUES(gen_random_uuid(),gen_random_uuid(),'shopDailyGems',${method},${provider},'fixture',now()+interval '15 minutes')`).rejects.toMatchObject(
      { code: '23514' },
    );
  }
});
