/**
 * Announcements V2 (takeover spec §5, migration 0049) against real PostgreSQL, through the signed release publish,
 * the admin request/approval path and the authenticated player routes:
 * - typed category, priority, pinning and urgency survive publishing and order the lobby (urgent, pinned, priority);
 * - audience, platform and app-version targeting hide notices from everyone else, also for read receipts;
 * - schedule and expiry, release isolation and rollback (the previous release's notices come back);
 * - emergency withdrawal hides a notice at once in every release, including after a rollback, and only an approved
 *   restore shows it again;
 * - the release refuses inconsistent notices (urgent without an end, link plus screen, unknown picture).
 */
import { randomUUID } from 'node:crypto';
import { canonicalJson, sha256 } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticManifest } from '../src/dev/synthetic';
import { announcementVisibleTo } from '@ka/shared';
import { clearConfigCache } from '../src/services/config-provider';
import { activate, publish } from '../src/services/releases';
import { SECRETS, call, idemKey, setup, signedCall, token, type Harness } from './helpers';

let h: Harness;
const ops1 = randomUUID();
const ops2 = randomUUID();
const support = randomUUID();
const MEDIA = {
  mediaVersionId: '11111111-1111-4111-8111-111111111111',
  objectKey: `${'c'.repeat(64)}.webp`,
  sha256: 'c'.repeat(64),
  mime: 'image/webp' as const,
  width: 960,
  height: 540,
  bytes: 40_000,
  alt: '活動橫幅',
  rightsRef: 'rights/test-banner',
};
const N = {
  plain: '20000000-0000-4000-8000-000000000001',
  pinned: '20000000-0000-4000-8000-000000000002',
  urgent: '20000000-0000-4000-8000-000000000003',
  high: '20000000-0000-4000-8000-000000000004',
  android: '20000000-0000-4000-8000-000000000005',
  iosOld: '20000000-0000-4000-8000-000000000006',
  guests: '20000000-0000-4000-8000-000000000007',
  registered: '20000000-0000-4000-8000-000000000008',
  later: '20000000-0000-4000-8000-000000000009',
  expired: '20000000-0000-4000-8000-00000000000a',
  second: '20000000-0000-4000-8000-00000000000b',
};
type Notice = Record<string, unknown> & { announcementId: string; title: string; body: string };

async function release(releaseId: string, seq: number, announcements: Notice[], expectedActive: string | null) {
  const manifest = { ...syntheticManifest({ releaseId, seq }), media: [MEDIA], announcements };
  const body = { manifest, manifestHash: await sha256(canonicalJson(manifest)) };
  const r = await publish(h.api, body, {
    poolGate: 'warn',
    activate: { expectedActive },
    actor: 'test',
    now: h.clock.now(),
  });
  clearConfigCache();
  return r;
}

const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'notice test', params: {}, idempotencyKey: idemKey('adm'), ...b },
    SECRETS.publishSigning,
  );
const decide = (requestId: string, approver: string) =>
  signedCall(
    h,
    'POST',
    `/internal/admin/actions/${requestId}/decisions`,
    { approver, decision: 'APPROVE' },
    SECRETS.publishSigning,
  );

async function viewer(o: { guest?: boolean } = {}) {
  const id = randomUUID();
  const tok = await token(h, id, { ...o, expInS: 7 * 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return tok;
}
const client = (platform?: string, version?: string) => ({
  ...(platform ? { 'X-Client-Platform': platform } : {}),
  ...(version ? { 'X-Client-Version': version } : {}),
});
async function home(tok: string, headers: Record<string, string>) {
  const r = await call(h, 'GET', '/v1/home', { token: tok, headers });
  expect(r.status, JSON.stringify(r.body.error)).toBe(200);
  return r.body.data as {
    announcements: { announcement_id: string; category: string; urgent: boolean; pinned: boolean; read: boolean }[];
    unreadCount: number;
  };
}
async function center(tok: string, headers: Record<string, string>) {
  const r = await call(h, 'GET', '/v1/announcements?limit=20', { token: tok, headers });
  expect(r.status, JSON.stringify(r.body.error)).toBe(200);
  return r.body.data as {
    releaseId: string;
    items: { announcement_id: string; image: unknown; action_screen: string | null }[];
    pinned: { announcement_id: string }[];
  };
}
const ids = (rows: { announcement_id: string }[]) => rows.map((r) => r.announcement_id);

let start: number;
beforeAll(async () => {
  h = await setup('announcements_v2', { start: Date.now() });
  start = h.clock.now();
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${ops1}, 'OPS'), (${ops2}, 'OPS'), (${support}, 'SUPPORT')`;
  const iso = (ms: number) => new Date(start + ms).toISOString();
  await release(
    'r-notice-1',
    1,
    [
      { announcementId: N.plain, title: '一般公告', body: '內容', startsAt: iso(-60_000) },
      {
        announcementId: N.pinned,
        title: '置頂',
        body: '置頂內容',
        startsAt: iso(-120_000),
        pinned: true,
        priority: 10,
        category: 'EVENT',
        mediaVersionId: MEDIA.mediaVersionId,
        actionScreen: 'TOPICS',
      },
      {
        announcementId: N.urgent,
        title: '緊急維護',
        body: '今晚維護',
        startsAt: iso(-180_000),
        endsAt: iso(3_600_000),
        urgent: true,
        category: 'MAINTENANCE',
      },
      { announcementId: N.high, title: '高優先', body: '內容', startsAt: iso(-240_000), priority: 50 },
      { announcementId: N.android, title: '安卓限定', body: '內容', startsAt: iso(-1_000), platforms: ['android'] },
      {
        announcementId: N.iosOld,
        title: 'iOS 舊版請更新',
        body: '內容',
        startsAt: iso(-1_000),
        platforms: ['ios'],
        maxAppVersion: '1.3.9',
        category: 'UPDATE',
      },
      { announcementId: N.guests, title: '訪客', body: '綁定帳號', startsAt: iso(-1_000), audience: 'GUESTS' },
      { announcementId: N.registered, title: '會員', body: '內容', startsAt: iso(-1_000), audience: 'REGISTERED' },
      { announcementId: N.later, title: '明天', body: '內容', startsAt: iso(86_400_000) },
      { announcementId: N.expired, title: '快結束', body: '內容', startsAt: iso(-1_000), endsAt: iso(60_000) },
    ],
    null,
  );
}, 120_000);
afterAll(async () => h?.close());

describe('announcements V2', () => {
  it('orders the lobby urgent, pinned, priority, newest and counts unread notices', async () => {
    const tok = await viewer();
    const d = await home(tok, client('android', '1.4.0'));
    expect(ids(d.announcements).slice(0, 3)).toEqual([N.urgent, N.pinned, N.high]);
    expect(d.announcements[0]).toMatchObject({ category: 'MAINTENANCE', urgent: true, read: false });
    // plain, pinned, urgent, high, android, registered, expired-soon
    expect(d.unreadCount).toBe(7);
    const preview = await call(h, 'GET', '/v1/home?preview=1', { token: tok, headers: client('android', '1.4.0') });
    expect(ids(preview.body.data.announcements)).toEqual([N.urgent, N.pinned, N.high]);
  });

  it('targets audience, platform and app version, and an unknown client sees only untargeted notices', async () => {
    const member = await viewer();
    const guest = await viewer({ guest: true });
    const seen = async (tok: string, headers: Record<string, string>) =>
      new Set(ids((await home(tok, headers)).announcements));
    const android = await seen(member, client('android', '1.4.0'));
    expect(android.has(N.android) && android.has(N.registered)).toBe(true);
    expect(android.has(N.iosOld) || android.has(N.guests)).toBe(false);
    const oldIos = await seen(member, client('ios', '1.3.2'));
    expect(oldIos.has(N.iosOld) && !oldIos.has(N.android)).toBe(true);
    expect((await seen(member, client('ios', '1.4.0'))).has(N.iosOld)).toBe(false);
    const guestView = await seen(guest, client('android', '1.4.0'));
    expect(guestView.has(N.guests) && !guestView.has(N.registered)).toBe(true);
    const unknown = await seen(member, client(undefined, 'not-a-version'));
    expect([N.android, N.iosOld, N.guests].some((id) => unknown.has(id))).toBe(false);
    expect(unknown.has(N.plain)).toBe(true);
    // the shared rule the CMS preview uses gives the same answer
    expect(
      announcementVisibleTo(
        { audience: 'ALL', platforms: ['ios'], minAppVersion: null, maxAppVersion: '1.3.9' },
        { isGuest: false, platform: 'ios', appVersion: '1.3.2' },
      ),
    ).toBe(true);
    expect(
      announcementVisibleTo(
        { audience: 'ALL', platforms: ['ios'], minAppVersion: null, maxAppVersion: '1.3.9' },
        { isGuest: false, platform: 'ios', appVersion: '1.10.0' },
      ),
    ).toBe(false);
    // a notice outside the viewer's targeting cannot be marked read either
    const hidden = await call(h, 'PUT', `/v1/announcements/r-notice-1/${N.iosOld}/read`, {
      token: member,
      headers: client('android', '1.4.0'),
    });
    expect(hidden.status).toBe(404);
  });

  it('puts pinned notices on a shelf above the stream with picture and in-app action', async () => {
    const tok = await viewer();
    const d = await center(tok, client('android', '1.4.0'));
    expect(ids(d.pinned)).toEqual([N.pinned]);
    expect(ids(d.items)).not.toContain(N.pinned);
    expect(ids(d.items)).not.toContain(N.later);
    expect(d.pinned[0]).toMatchObject({ action_screen: 'TOPICS', category: 'EVENT' });
    // no media service in the test harness: the picture falls back to null rather than an unsigned link
    expect(d.pinned[0]).toHaveProperty('image', null);
    const next = await call(
      h,
      'GET',
      `/v1/announcements?limit=2&releaseId=r-notice-1&after=${d.items[1]!.announcement_id}`,
      {
        token: tok,
        headers: client('android', '1.4.0'),
      },
    );
    expect(next.status).toBe(200);
    expect(next.body.data).not.toHaveProperty('pinned');
  });

  it('expires and starts notices on schedule', async () => {
    const tok = await viewer();
    try {
      h.clock.advance(61_000);
      let seen = new Set(ids((await home(tok, client('android', '1.4.0'))).announcements));
      expect(seen.has(N.expired)).toBe(false);
      h.clock.advance(86_400_000);
      seen = new Set(ids((await home(tok, client('android', '1.4.0'))).announcements));
      expect(seen.has(N.later)).toBe(true);
      expect(seen.has(N.urgent)).toBe(false); // the urgent notice ended after an hour
    } finally {
      h.clock.t = start;
    }
  });

  it('withdraws at once without approval, survives rollback, and restores only with a second person', async () => {
    const tok = await viewer();
    const before = await home(tok, client('android', '1.4.0'));
    expect(ids(before.announcements)).toContain(N.plain);
    const w = await act({ action: 'announcement_withdraw', targetId: N.plain, requestedBy: support });
    expect(w.status, JSON.stringify(w.body.error)).toBe(201);
    expect(w.body.data.status).toBe('EXECUTED');
    expect(ids((await home(tok, client('android', '1.4.0'))).announcements)).not.toContain(N.plain);
    const read = await call(h, 'PUT', `/v1/announcements/r-notice-1/${N.plain}/read`, {
      token: tok,
      headers: client('android', '1.4.0'),
    });
    expect(read.status).toBe(404);

    // a newer release that carries the same notice id does not bring it back; rolling back does not either
    await release(
      'r-notice-2',
      2,
      [
        { announcementId: N.plain, title: '一般公告', body: '內容' },
        { announcementId: N.second, title: '第二版', body: '內容' },
      ],
      'r-notice-1',
    );
    expect(ids((await home(tok, client('android', '1.4.0'))).announcements)).toEqual([N.second]);
    await h.api.begin((tx) => activate(tx, 'r-notice-1', 'r-notice-2', 'test', 'rollback', h.clock.now()));
    clearConfigCache();
    const rolled = ids((await home(tok, client('android', '1.4.0'))).announcements);
    expect(rolled).toContain(N.urgent); // the previous release's notices are back
    expect(rolled).not.toContain(N.second); // and the newer release's are gone
    expect(rolled).not.toContain(N.plain); // the withdrawal still holds

    // restoring needs someone other than the requester
    const r = await act({ action: 'announcement_restore', targetId: N.plain, requestedBy: ops1 });
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('PENDING');
    expect((await decide(r.body.data.requestId, ops1)).status).toBe(403);
    expect(ids((await home(tok, client('android', '1.4.0'))).announcements)).not.toContain(N.plain);
    const ok = await decide(r.body.data.requestId, ops2);
    expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
    expect(ids((await home(tok, client('android', '1.4.0'))).announcements)).toContain(N.plain);
    const [row] = await h.admin<{ restored_by: string }[]>`
      SELECT restored_by FROM content.announcement_withdrawals WHERE announcement_id = ${N.plain}`;
    expect(row?.restored_by).toBe(ops1);
    const audit = await h.admin<{ action: string }[]>`
      SELECT action FROM ops.audit_log WHERE target = ${N.plain} ORDER BY created_at`;
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['execute:announcement_withdraw', 'execute:announcement_restore']),
    );
    // unknown notices and malformed ids are refused
    expect((await act({ action: 'announcement_withdraw', targetId: randomUUID(), requestedBy: support })).status).toBe(
      404,
    );
    expect((await act({ action: 'announcement_withdraw', targetId: 'nope', requestedBy: support })).status).toBe(400);
  });

  it('refuses inconsistent notices before anything is stored', async () => {
    const bad = async (n: Notice, seq: number) => {
      await expect(release(`r-notice-bad-${seq}`, 100 + seq, [n], null)).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    };
    const id = randomUUID();
    await bad({ announcementId: id, title: 't', body: 'b', urgent: true }, 1);
    await bad({ announcementId: id, title: 't', body: 'b', linkUrl: 'https://example.com', actionScreen: 'SHOP' }, 2);
    await bad({ announcementId: id, title: 't', body: 'b', mediaVersionId: randomUUID() }, 3);
    await bad({ announcementId: id, title: 't', body: 'b', minAppVersion: '2.0.0', maxAppVersion: '1.0.0' }, 4);
    await bad({ announcementId: id, title: 't', body: 'b', actionScreen: 'PURCHASE' }, 5);
    await bad(
      { announcementId: id, title: 't', body: 'b', startsAt: '2027-01-02T00:00:00Z', endsAt: '2027-01-01T00:00:00Z' },
      6,
    );
    const [count] = await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM content.releases WHERE release_id LIKE 'r-notice-bad-%'`;
    expect(count?.n).toBe(0);
  });
});
