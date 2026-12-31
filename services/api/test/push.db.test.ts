/** Push notifications (ADR 0049): who gets what, never twice, never over the limit, and what the CMS may change. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runScheduled } from '../src/jobs/tasks';
import { createExpoPush, PushRefused, type PushMessage, type PushSender } from '../src/services/expo-push';
import { CLAIM, forgetPushOffered, MAX_DEVICES, prunePush, runPush } from '../src/services/push';
import { ACCOUNT_RESTORE_MS } from '../src/services/profiles';
import { call, publishSynthetic, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const owner = randomUUID();
const at = (s: string) => Date.parse(`${s}+08:00`);
const EVENING = at('2027-01-05T19:00:00');

/** Takes everything, except what the test tells it not to. */
class FakePush implements PushSender {
  sent: PushMessage[] = [];
  refuse = false;
  dead = new Set<string>();
  lost = new Set<string>();
  async send(m: readonly PushMessage[]) {
    if (this.refuse) throw new PushRefused('429:TOO_MANY_REQUESTS');
    this.sent.push(...m);
    return m.map((x) => (this.dead.has(x.to) ? { error: 'DeviceNotRegistered' } : { id: `t:${x.to}` }));
  }
  async receipts(ids: readonly string[]) {
    return new Map(ids.map((id) => [id, this.lost.has(id.slice(2)) ? 'DeviceNotRegistered' : null]));
  }
}
let fake: FakePush;
let n = 0;

beforeAll(async () => {
  h = await setup('push');
  await publishSynthetic(h, { releaseId: 'push', seq: 1 } as never);
  await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES (${owner}, 'OWNER', true)`;
});
afterAll(() => h.close());
beforeEach(async () => {
  fake = new FakePush();
  h.deps.push = fake;
  h.clock.t = EVENING;
  await h.admin`DELETE FROM game.push_sends`;
  await h.admin`DELETE FROM game.push_devices`;
  await h.admin`DELETE FROM game.push_rules`;
  forgetPushOffered();
  await settings({});
});

const signed = (path: string, body?: unknown, method = 'POST') =>
  signedCall(h, method as 'POST', path, body, SECRETS.publishSigning);
const settings = (o: object, staffId = owner) =>
  signed('/internal/push/settings', {
    settings: { enabled: true, dailyCap: 1, invitesCapped: true, quietFrom: 1320, quietTo: 540, ...o },
    staffId,
  });
const base = {
  kind: 'DAILY',
  enabled: true,
  title: '{name}，任務在等你',
  body: '今天的寶箱還沒開',
  screen: 'MISSIONS',
  audience: 'ALL',
  platform: null,
  idleMin: 1,
  idleMax: null,
  sendMinute: 19 * 60,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  daysBefore: [],
  sendAt: null,
  startsAt: null,
  endsAt: null,
  priority: 50,
};
const rule = async (o: object = {}, staffId = owner) => {
  const pushId = randomUUID();
  const r = await signed('/internal/push/rules', { rule: { pushId, ...base, ...o }, staffId });
  return { pushId, r };
};
/** A player with a phone that last opened the app `idle` days ago. */
const player = async (o: { idle?: number; guest?: boolean; platform?: string } = {}) => {
  const id = uid();
  const t = await token(h, id, o.guest ? { guest: true } : {});
  const me = await call(h, 'GET', '/v1/me', { token: t });
  const device = `ExponentPushToken[device-${++n}-xxxx]`;
  const r = await call(h, 'PUT', '/v1/me/push/device', {
    token: t,
    body: { token: device, platform: o.platform ?? 'ios' },
  });
  expect(r.status).toBe(200);
  await h.admin`UPDATE game.push_devices SET last_seen_at = ${new Date(h.clock.t - (o.idle ?? 1) * 86_400_000)} WHERE token = ${device}`;
  return { id, t, device, name: me.body.data.nickname as string };
};
const run = () => runPush(h.api, fake, h.clock.t);
const to = () => fake.sent.map((m) => m.to).sort();

describe('scheduled notifications', () => {
  it('reaches players who have not opened the app today, once, with their name', async () => {
    const { pushId } = await rule();
    const a = await player();
    await player({ idle: 0 });
    expect(await run()).toMatchObject({ sent: 1, failed: 0 });
    expect(fake.sent[0]).toMatchObject({
      to: a.device,
      title: `${a.name}，任務在等你`,
      data: { screen: 'MISSIONS', sendId: expect.any(String) },
    });
    h.clock.advance(60_000);
    expect(await run()).toMatchObject({ sent: 0 });

    // opened counts once, and only for the player who got it
    const sendId = fake.sent[0]!.data.sendId;
    const b = await player();
    for (const t of [b.t, a.t, a.t]) await call(h, 'POST', '/v1/me/push/opened', { token: t, body: { sendId } });
    const report = (await signed('/internal/push/report', undefined, 'GET')).body.data;
    expect(report.rules.find((x: { pushId: string }) => x.pushId === pushId)).toMatchObject({
      sent: 1,
      opened: 1,
      failed: 0,
    });
  });

  it('keeps the daily limit across notifications, the important one first', async () => {
    await rule({ title: '普通', priority: 10 });
    await rule({ title: '重要', priority: 90 });
    await player();
    await run();
    expect(fake.sent.map((m) => m.title)).toEqual(['重要']);
    await settings({ dailyCap: 2 });
    await run();
    expect(fake.sent.map((m) => m.title)).toEqual(['重要', '普通']);
  });

  it('obeys the main switch, the quiet hours, the audience, the platform and the player', async () => {
    await rule({ audience: 'REGISTERED', platform: 'ios', idleMax: 7 });
    const yes = await player();
    await player({ guest: true });
    await player({ platform: 'android' });
    await player({ idle: 8 });
    const off = await player();
    await call(h, 'PATCH', '/v1/me/settings', { token: off.t, body: { pushDaily: false } });
    await settings({ enabled: false });
    expect(await run()).toMatchObject({ sent: 0 });
    await settings({ quietFrom: 1080, quietTo: 540 });
    expect(await run()).toMatchObject({ sent: 0 });
    await settings({});
    await run();
    expect(to()).toEqual([yes.device]);
  });

  it('counts down to the end of the season for players who played ranked in it', async () => {
    const [s] = await h.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`;
    const id = s?.season_id ?? randomUUID();
    if (!s)
      await h.admin`INSERT INTO game.seasons (season_id, name, starts_at, ends_at, status, ruleset_hash)
        VALUES (${id}, 'S1', ${new Date(EVENING - 30 * 86_400_000)}, ${new Date(at('2027-01-08T00:00:00'))}, 'ACTIVE', 'h')`;
    else
      await h.admin`UPDATE game.seasons SET ends_at = ${new Date(at('2027-01-08T00:00:00'))} WHERE season_id = ${id}`;
    await rule({
      kind: 'SEASON_END',
      title: '賽季倒數',
      body: '剩 {days} 天',
      screen: 'RANKED',
      idleMin: 0,
      daysBefore: [3, 1],
    });
    const a = await player();
    await player();
    await h.admin`INSERT INTO game.ratings (season_id, answer_mode, user_id, rating, games) VALUES (${id}, 'MULTIPLE_CHOICE', ${a.id}, 1200, 3)`;
    await run();
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({ to: a.device, body: '剩 3 天' });
    h.clock.advance(86_400_000);
    expect(await run()).toMatchObject({ sent: 0 });
  });

  it('works through more players than one claim holds', async () => {
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias)
      SELECT gen_random_uuid(), 'bulk' || i, 'bulk' || i FROM generate_series(1, ${CLAIM + 20}) i`;
    await h.admin`INSERT INTO game.push_devices (token, user_id, platform, last_seen_at)
      SELECT 'ExponentPushToken[bulk-' || p.nickname || ']', p.user_id, 'android', ${new Date(EVENING - 86_400_000)}
      FROM game.profiles p WHERE p.nickname LIKE 'bulk%'`;
    await rule();
    expect(await run()).toMatchObject({ sent: CLAIM + 20 });
    expect(new Set(to()).size).toBe(CLAIM + 20);
  });
});

describe('when the push service misbehaves', () => {
  it('tries again after a refusal and never after an answer nobody saw', async () => {
    await rule();
    await player();
    fake.refuse = true;
    expect(await run()).toMatchObject({ sent: 0, refused: '429:TOO_MANY_REQUESTS' });
    fake.refuse = false;
    expect(await run()).toMatchObject({ sent: 1 });

    await player();
    const silent: PushSender = {
      send: async () => Promise.reject(new Error('timeout')),
      receipts: async () => new Map(),
    };
    expect(await runPush(h.api, silent, h.clock.t)).toMatchObject({ sent: 0, failed: 1 });
    expect(await run()).toMatchObject({ sent: 0 });
  });

  it('forgets phones that are gone, at once or when the receipt says so', async () => {
    const { pushId } = await rule();
    const [a, b, c] = [await player(), await player(), await player()];
    fake.dead.add(a.device);
    fake.lost.add(b.device);
    expect(await run()).toMatchObject({ sent: 2, failed: 1 });
    h.clock.advance(16 * 60_000);
    expect(await run()).toMatchObject({ receipts: 2, sent: 0 });
    const left = await h.admin<{ token: string }[]>`SELECT token FROM game.push_devices`;
    expect(left.map((x) => x.token)).toEqual([c.device]);
    const [r] = await h.admin`SELECT sent::int, failed::int FROM game.push_rules WHERE push_id = ${pushId}`;
    expect(r).toEqual({ sent: 1, failed: 2 });
  });

  it('sends what Expo documents and reads its tickets and receipts', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const answers = [
      {
        data: [
          { status: 'ok', id: 'x1' },
          { status: 'error', details: { error: 'DeviceNotRegistered' } },
        ],
      },
      { data: { x1: { status: 'ok' } } },
      { errors: [{ code: 'TOO_MANY_REQUESTS' }] },
    ];
    const expo = createExpoPush('secret', (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(answers[calls.length - 1]), { status: calls.length === 3 ? 429 : 200 });
    }) as never);
    const m = { to: 'ExponentPushToken[aaaaaaaa]', title: 't', body: 'b', ttl: 60, data: {} };
    expect(await expo.send([m, m])).toEqual([{ id: 'x1' }, { error: 'DeviceNotRegistered' }]);
    expect(await expo.receipts(['x1'])).toEqual(new Map([['x1', null]]));
    await expect(expo.send([m])).rejects.toBeInstanceOf(PushRefused);
    expect(calls[0]!.url).toBe('https://exp.host/--/api/v2/push/send');
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe('Bearer secret');
  });
});

describe('friend invitations', () => {
  const invite = async (from: string, dest: string) => {
    const id = randomUUID();
    await h.admin`INSERT INTO game.friend_invitations (invitation_id, from_user, to_user, room_id, room_code, created_at, expires_at)
      VALUES (${id}, ${from}, ${dest}, ${randomUUID()}, 'ABCDEF', ${new Date(h.clock.t)}, ${new Date(h.clock.t + 600_000)})`;
    return id;
  };
  it('tells a friend whose app is closed, with the room, inside the daily limit unless told otherwise', async () => {
    await rule({
      kind: 'FRIEND_INVITE',
      title: '{friend}找你對戰',
      body: '房間開好了',
      screen: null,
      sendMinute: null,
      idleMin: 0,
    });
    const [a, b, c] = [await player(), await player(), await player()];
    await h.admin`INSERT INTO game.presence (user_id, state, seen_at) VALUES (${c.id}, 'ONLINE', ${new Date(h.clock.t)})`;
    await invite(a.id, b.id);
    await invite(a.id, c.id);
    await run();
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({
      to: b.device,
      title: `${a.name}找你對戰`,
      data: { room: 'ABCDEF' },
      ttl: 600,
    });
    await invite(a.id, b.id);
    expect(await run()).toMatchObject({ sent: 0 });
    await settings({ invitesCapped: false });
    expect(await run()).toMatchObject({ sent: 1 });
  });
});

describe('the CMS side', () => {
  it('lets only the Owner change anything, logs it, and explains a refusal', async () => {
    expect((await rule({}, randomUUID())).r.status).toBe(403);
    expect((await settings({}, randomUUID())).status).toBe(403);
    expect((await rule({ sendMinute: 23 * 60 })).r.body.error!.details).toMatchObject({ reason: 'QUIET_HOURS' });
    expect((await rule({ sendMinute: 23 * 60, enabled: false })).r.status).toBe(200);
    expect((await rule({ body: '{friend}' })).r.status).toBe(400);
    const { pushId, r } = await rule();
    expect(r.body.data.nextAt).toBe(new Date(EVENING + 86_400_000).toISOString());
    expect((await signed(`/internal/push/rules/${pushId}/delete`, { staffId: owner })).status).toBe(200);
    const log = await h.admin<
      { action: string }[]
    >`SELECT action FROM ops.audit_log WHERE target = ${pushId} ORDER BY id`;
    expect(log.map((x) => x.action)).toEqual(['push_rule_save', 'push_rule_delete']);
    expect((await call(h, 'GET', '/internal/push/report')).status).toBeGreaterThanOrEqual(400);
  });

  it('sends a test to one player whatever the switches say, and counts it nowhere', async () => {
    const { pushId } = await rule({ enabled: false });
    await settings({ enabled: false });
    const a = await player();
    await h.admin`INSERT INTO game.friend_codes (user_id, code) VALUES (${a.id}, 'ABCD2345') ON CONFLICT (user_id) DO NOTHING`;
    const [f] = await h.admin<{ code: string }[]>`SELECT code FROM game.friend_codes WHERE user_id = ${a.id}`;
    const test = (friendCode: string) => signed(`/internal/push/rules/${pushId}/test`, { friendCode, staffId: owner });
    expect((await test(f!.code)).body.data).toEqual({ outcome: 'SENT', phones: 1 });
    expect(to()).toEqual([a.device]);
    expect((await test('ZZZZ9999')).body.data).toEqual({ outcome: 'NO_PLAYER' });
    await call(h, 'POST', '/v1/me/push/device/remove', { token: a.t, body: { token: a.device } });
    expect((await test(f!.code)).body.data).toEqual({ outcome: 'NO_DEVICE' });
    expect(await h.admin`SELECT 1 FROM game.push_sends`).toHaveLength(0);
  });

  it('reports reach, the next time and today’s numbers without naming anybody', async () => {
    await rule();
    const a = await player();
    await player({ idle: 0, platform: 'android' });
    const before = (await signed('/internal/push/report', undefined, 'GET')).body.data;
    expect(before.rules[0]).toMatchObject({ reach: 1, sent: 0 });
    expect(before.totals).toEqual({ players: 2, phones: 2, ios: 1, today: 0, opened: 0 });
    expect(JSON.stringify(before)).not.toContain(a.id);
    await run();
    expect((await signed('/internal/push/report', undefined, 'GET')).body.data.totals.today).toBe(1);
  });
});

describe('phones', () => {
  it('belong to whoever signed in last, at most five each, and go with the account', async () => {
    const [a, b] = [await player(), await player()];
    await call(h, 'PUT', '/v1/me/push/device', { token: b.t, body: { token: a.device, platform: 'ios' } });
    const mine = async (id: string) => (await h.admin`SELECT 1 FROM game.push_devices WHERE user_id = ${id}`).length;
    expect([await mine(a.id), await mine(b.id)]).toEqual([0, 2]);
    // somebody else's phone cannot be removed
    await call(h, 'POST', '/v1/me/push/device/remove', { token: a.t, body: { token: a.device } });
    expect(await mine(b.id)).toBe(2);
    for (let i = 0; i < 6; i++) {
      h.clock.advance(1000);
      await call(h, 'PUT', '/v1/me/push/device', {
        token: b.t,
        body: { token: `ExponentPushToken[more-${i}-xxxx]`, platform: 'ios' },
      });
    }
    expect(await mine(b.id)).toBe(MAX_DEVICES);
    expect(
      (await call(h, 'PUT', '/v1/me/push/device', { token: b.t, body: { token: 'nonsense', platform: 'ios' } })).status,
    ).toBe(400);

    await h.admin`UPDATE game.profiles SET deleted_at = ${new Date(h.clock.t - ACCOUNT_RESTORE_MS)} WHERE user_id = ${b.id}`;
    await h.admin`INSERT INTO ops.account_deletion_jobs (user_id, status) VALUES (${b.id}, 'PENDING') ON CONFLICT DO NOTHING`;
    await runScheduled(h.api, h.clock.t, () => undefined, { push: fake });
    expect(await mine(b.id)).toBe(0);
  });

  it('are offered only while the switch is on, and old rows are cleared', async () => {
    const a = await player();
    const offered = async () => (await call(h, 'GET', '/v1/liveops', { token: a.t })).body.data.push;
    expect(await offered()).toBe(true);
    await settings({ enabled: false });
    expect(await offered()).toBe(false);
    // a fresh database has no settings row at all, which means off
    await h.admin`DELETE FROM game.push_settings`;
    forgetPushOffered();
    expect(await offered()).toBe(false);
    expect(await run()).toMatchObject({ sent: 0 });
    await settings({});
    await rule();
    await run();
    expect(await prunePush(h.api, h.clock.t + 13 * 86_400_000)).toEqual({ sends: 0, devices: 0 });
    expect(await prunePush(h.api, h.clock.t + 15 * 86_400_000)).toMatchObject({ sends: 1 });
    expect(await prunePush(h.api, h.clock.t + 200 * 86_400_000)).toMatchObject({ devices: 1 });
  });
});
