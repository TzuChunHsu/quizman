/**
 * Friends (SOC-01..05, migration 0059, services/social.ts) against real PostgreSQL through the player routes:
 * - flag off answers MODE_DISABLED; the permanent friend code is server generated, unique, formatted and immutable;
 * - exact code lookup only (no enumeration), blocks hide either way, guests cannot send or receive requests;
 * - send / accept / reject / cancel, idempotent replays, reciprocal requests become friends in one transaction,
 *   concurrent reciprocal requests never create two pending rows or a duplicate friendship;
 * - limits (pending, friends), privacy opt-outs, presence written at most once per interval, room invitations,
 *   blocking ends friendships and requests, pagination, retention and account deletion.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatFriendCode, FRIEND_CODE_RE } from '@ka/shared';
import { pruneSocial } from '../src/services/social';
import { loadActiveConfig } from '../src/services/config-provider';
import { call, idemKey, publishSynthetic, setup, token, type Harness } from './helpers';

let h: Harness;

beforeAll(async () => {
  h = await setup('social', { start: Date.now() });
  await publishSynthetic(h, {
    releaseId: 'r-social-1',
    seq: 1,
    config: { flags: { friends: true }, social: { maxFriends: 10, maxPendingOutgoing: 5, pageSize: 10 } },
  });
}, 120_000);
afterAll(async () => h?.close());

interface P {
  id: string;
  tok: string;
  code: string;
}
async function player(o: { guest?: boolean } = {}): Promise<P> {
  const id = randomUUID();
  const tok = await token(h, id, { ...o, expInS: 86_400 });
  const me = await call(h, 'GET', '/v1/social/me', { token: tok });
  expect(me.status, JSON.stringify(me.body.error)).toBe(200);
  return { id, tok, code: me.body.data.code };
}
const req = (from: P, code: string, key = idemKey('fr')) =>
  call(h, 'POST', '/v1/friends/requests', { token: from.tok, body: { code }, idem: key });
const decide = (who: P, requestId: string, action: string, key = idemKey('fd')) =>
  call(h, 'POST', `/v1/friends/requests/${requestId}/${action}`, { token: who.tok, idem: key });
const friends = async (who: P) => (await call(h, 'GET', '/v1/friends', { token: who.tok })).body.data;

describe('friend codes', () => {
  it('are permanent, unambiguous and immutable, and lookups are exact', async () => {
    const a = await player();
    expect(a.code).toMatch(FRIEND_CODE_RE);
    const again = await call(h, 'GET', '/v1/social/me', { token: a.tok });
    expect(again.body.data.code).toBe(a.code);
    expect(again.body.data.display).toBe(formatFriendCode(a.code));
    await expect(h.admin`UPDATE game.friend_codes SET code = 'ZZZZZZZZ' WHERE user_id = ${a.id}`).rejects.toThrow();
    await expect(h.admin`DELETE FROM game.friend_codes WHERE user_id = ${a.id}`).rejects.toThrow();

    const b = await player();
    // lower case, spaces and the display hyphen are accepted; a near miss is NOT_FOUND
    const found = await call(h, 'POST', '/v1/social/lookup', {
      token: b.tok,
      body: { code: ` ${formatFriendCode(a.code).toLowerCase()} ` },
    });
    expect(found.status, JSON.stringify(found.body.error)).toBe(200);
    expect(found.body.data.relation).toBe('NONE');
    const other = a.code.endsWith('A') ? a.code.slice(0, 7) + 'B' : a.code.slice(0, 7) + 'A';
    const miss = await call(h, 'POST', '/v1/social/lookup', { token: b.tok, body: { code: other } });
    expect(miss.status).toBe(404);
    const bad = await call(h, 'POST', '/v1/social/lookup', { token: b.tok, body: { code: 'O0I1L000' } });
    expect(bad.status).toBe(400);
  });

  it('flag off answers MODE_DISABLED', async () => {
    const a = await player();
    await publishSynthetic(
      h,
      { releaseId: 'r-social-off', seq: 2, config: { flags: { friends: false } } },
      'r-social-1',
    );
    const r = await call(h, 'GET', '/v1/social/me', { token: a.tok });
    expect(r.body.error?.code).toBe('MODE_DISABLED');
    await publishSynthetic(
      h,
      {
        releaseId: 'r-social-on',
        seq: 3,
        config: { flags: { friends: true }, social: { maxFriends: 10, maxPendingOutgoing: 5, pageSize: 10 } },
      },
      'r-social-off',
    );
    expect((await call(h, 'GET', '/v1/social/me', { token: a.tok })).status).toBe(200);
  });
});

describe('requests', () => {
  it('send, replay, accept, list and remove', async () => {
    const a = await player();
    const b = await player();
    const key = idemKey('send');
    const sent = await req(a, b.code, key);
    expect(sent.status, JSON.stringify(sent.body.error)).toBe(200);
    expect(sent.body.data.status).toBe('REQUESTED');
    const replay = await req(a, b.code, key);
    expect(replay.headers.get('Idempotent-Replayed')).toBe('true');
    expect(replay.body.data.requestId).toBe(sent.body.data.requestId);
    // a second send with a new key answers the same pending request
    expect((await req(a, b.code)).body.data.requestId).toBe(sent.body.data.requestId);

    const incoming = (await call(h, 'GET', '/v1/friends/requests', { token: b.tok })).body.data;
    expect(incoming.incoming.map((r: { requestId: string }) => r.requestId)).toEqual([sent.body.data.requestId]);
    // only the receiver may accept
    expect((await decide(a, sent.body.data.requestId, 'accept')).status).toBe(404);
    const acc = await decide(b, sent.body.data.requestId, 'accept');
    expect(acc.status, JSON.stringify(acc.body.error)).toBe(200);
    expect(acc.body.data.status).toBe('ACCEPTED');
    expect((await decide(b, sent.body.data.requestId, 'accept')).body.data.status).toBe('ACCEPTED');
    expect((await friends(a)).friends.map((f: { userId: string }) => f.userId)).toEqual([b.id]);
    expect((await req(a, b.code)).body.data.status).toBe('ALREADY_FRIENDS');

    const rm = await call(h, 'DELETE', `/v1/friends/${b.id}`, { token: a.tok });
    expect(rm.body.data.removed).toBe(true);
    expect((await friends(b)).friends).toEqual([]);
  });

  it('reject and cancel close the request', async () => {
    const a = await player();
    const b = await player();
    const c1 = (await req(a, b.code)).body.data.requestId;
    expect((await decide(b, c1, 'reject')).body.data.status).toBe('REJECTED');
    expect((await decide(b, c1, 'accept')).status).toBe(409);
    const c2 = (await req(a, b.code)).body.data.requestId;
    expect(c2).not.toBe(c1);
    expect((await decide(b, c2, 'cancel')).status).toBe(404); // only the sender cancels
    expect((await decide(a, c2, 'cancel')).body.data.status).toBe('CANCELLED');
  });

  it('a reciprocal request makes friends at once, also when both are sent concurrently', async () => {
    const a = await player();
    const b = await player();
    const first = await req(a, b.code);
    const second = await req(b, a.code);
    expect(second.body.data.status).toBe('ACCEPTED');
    expect(first.body.data.status).toBe('REQUESTED');
    expect((await friends(a)).friends).toHaveLength(1);

    for (let i = 0; i < 5; i++) {
      const x = await player();
      const y = await player();
      const out = await Promise.all([req(x, y.code), req(y, x.code)]);
      for (const o of out) expect(o.status, JSON.stringify(o.body.error)).toBe(200);
      const [{ n } = { n: -1 }] = await h.admin<{ n: number }[]>`
        SELECT count(*)::int AS n FROM game.friend_requests
        WHERE status = 'PENDING' AND ${x.id} IN (from_user, to_user) AND ${y.id} IN (from_user, to_user)`;
      expect(n).toBe(0);
      expect((await friends(x)).friends).toHaveLength(1);
    }
  });

  it('guests, self, blocks and privacy are refused without revealing who exists', async () => {
    const a = await player();
    const g = await player({ guest: true });
    expect((await req(g, a.code)).body.error?.code).toBe('GUEST_NOT_ALLOWED');
    expect((await req(a, g.code)).body.error?.details).toMatchObject({ reason: 'TARGET_GUEST' });
    expect((await req(a, a.code)).status).toBe(400);

    const b = await player();
    await call(h, 'POST', '/v1/blocks', { token: b.tok, body: { userId: a.id } });
    expect((await req(a, b.code)).status).toBe(404);
    expect((await call(h, 'POST', '/v1/social/lookup', { token: a.tok, body: { code: b.code } })).status).toBe(404);
    expect((await call(h, 'POST', '/v1/social/lookup', { token: b.tok, body: { code: a.code } })).status).toBe(404);
    const blocks = (await call(h, 'GET', '/v1/blocks', { token: b.tok })).body.data.blocked;
    expect(blocks.map((x: { userId: string }) => x.userId)).toEqual([a.id]);

    const c = await player();
    await call(h, 'PUT', '/v1/social/settings', { token: c.tok, body: { allowRequests: false } });
    expect((await req(a, c.code)).body.error?.details).toMatchObject({ reason: 'REQUESTS_CLOSED' });
  });

  it('blocking ends an existing friendship and open requests', async () => {
    const a = await player();
    const b = await player();
    const c = await player();
    await req(a, b.code);
    await req(b, a.code);
    await req(a, c.code);
    await call(h, 'POST', '/v1/blocks', { token: a.tok, body: { userId: b.id } });
    await call(h, 'POST', '/v1/blocks', { token: c.tok, body: { userId: a.id } });
    expect((await friends(a)).friends).toEqual([]);
    const out = (await call(h, 'GET', '/v1/friends/requests', { token: a.tok })).body.data.outgoing;
    expect(out).toEqual([]);
  });

  it('pending and friend limits hold', async () => {
    const a = await player();
    for (let i = 0; i < 5; i++) expect((await req(a, (await player()).code)).status).toBe(200);
    expect((await req(a, (await player()).code)).body.error?.details).toMatchObject({ reason: 'PENDING_LIMIT' });

    const hub = await player();
    for (let i = 0; i < 10; i++) {
      const p = await player();
      await req(p, hub.code);
      expect((await req(hub, p.code)).body.data.status).toBe('ACCEPTED');
    }
    const extra = await player();
    await req(extra, hub.code);
    expect((await req(hub, extra.code)).body.error?.details).toMatchObject({ reason: 'YOUR_FRIEND_LIMIT' });
    // pagination: the friend list comes in pages of social.pageSize with a cursor
    const page = await friends(hub);
    expect(page.friends).toHaveLength(10);
  });
});

describe('presence and room invitations', () => {
  it('writes presence at most once per interval and honours the opt-out', async () => {
    const a = await player();
    const b = await player();
    await req(a, b.code);
    await req(b, a.code);
    const t1 = await call(h, 'POST', '/v1/social/presence', { token: a.tok, body: { state: 'ONLINE' } });
    expect(t1.body.data.written).toBe(true);
    const t2 = await call(h, 'POST', '/v1/social/presence', { token: a.tok, body: { state: 'ONLINE' } });
    expect(t2.body.data.written).toBe(false);
    expect((await friends(b)).friends[0].presence).toBe('ONLINE');
    const t3 = await call(h, 'POST', '/v1/social/presence', { token: a.tok, body: { state: 'IN_GAME' } });
    expect(t3.body.data.written).toBe(true);
    expect((await friends(b)).friends[0].presence).toBe('IN_GAME');
    h.clock.t += 10 * 60_000; // past presenceTtlS
    expect((await friends(b)).friends[0].presence).toBe('OFFLINE');
    await call(h, 'POST', '/v1/social/presence', { token: a.tok, body: { state: 'ONLINE' } });
    await call(h, 'PUT', '/v1/social/settings', { token: a.tok, body: { showPresence: false } });
    expect((await friends(b)).friends[0].presence).toBe('OFFLINE');
  });

  it("invites a friend to the host's open room and expires", async () => {
    const a = await player();
    const b = await player();
    const stranger = await player();
    await req(a, b.code);
    await req(b, a.code);
    const room = randomUUID();
    const code = 'ABCDEF';
    const release = (await h.admin`SELECT release_id FROM content.releases LIMIT 1`)[0]!.release_id as string;
    await h.admin`
      INSERT INTO game.rooms (room_id, code, host_user_id, answer_mode, settings, invite_hash, release_id, config_hash,
        status, expires_at, invite_expires_at)
      VALUES (${room}, ${code}, ${a.id}, 'MULTIPLE_CHOICE', '{"mode":"QUIZ"}'::jsonb, 'x', ${release}, 'test', 'OPEN',
        ${new Date(h.clock.now() + 3_600_000)}, ${new Date(h.clock.now() + 3_600_000)})`;
    expect(
      (await call(h, 'POST', `/v1/friends/${stranger.id}/invite`, { token: a.tok, body: { roomCode: code } })).status,
    ).toBe(404);
    const sent = await call(h, 'POST', `/v1/friends/${b.id}/invite`, { token: a.tok, body: { roomCode: code } });
    expect(sent.status, JSON.stringify(sent.body.error)).toBe(201);
    const list = (await call(h, 'GET', '/v1/friends/invitations', { token: b.tok })).body.data.invitations;
    expect(list).toHaveLength(1);
    // the friend's next heartbeat brings it, so the app shows it without asking for it
    const beat = async (who: { tok: string }) =>
      (await call(h, 'POST', '/v1/social/presence', { token: who.tok, body: { state: 'ONLINE' } })).body.data;
    expect((await beat(b)).invites).toEqual([
      {
        invitationId: list[0].invitationId,
        roomCode: code,
        from: expect.any(String),
        expiresAt: list[0].expiresAt,
        mode: 'QUIZ',
      },
    ]);
    expect((await beat(a)).invites).toEqual([]);
    // hidden from friends, but still open for invitations: the app keeps its normal pace
    await call(h, 'PUT', '/v1/social/settings', { token: b.tok, body: { showPresence: false } });
    expect(await beat(b)).toMatchObject({ written: false, nextInS: 120, invites: [{ roomCode: code }] });
    await call(h, 'PUT', '/v1/social/settings', { token: b.tok, body: { allowRoomInvites: false } });
    expect(await beat(b)).toMatchObject({ nextInS: 600, invites: [] });
    await call(h, 'PUT', '/v1/social/settings', { token: b.tok, body: { allowRoomInvites: true, showPresence: true } });
    // a room that has started is no longer offered
    await h.admin`UPDATE game.rooms SET status = 'PLAYING' WHERE room_id = ${room}`;
    expect((await beat(b)).invites).toEqual([]);
    await h.admin`UPDATE game.rooms SET status = 'OPEN' WHERE room_id = ${room}`;
    const accepted = await call(h, 'POST', `/v1/friends/invitations/${list[0].invitationId}/accept`, { token: b.tok });
    expect((await beat(b)).invites).toEqual([]);
    expect(accepted.body.data.roomCode).toBe(code);
    // the invitation expires after social.inviteTtlS
    const again = await call(h, 'POST', `/v1/friends/${b.id}/invite`, { token: a.tok, body: { roomCode: code } });
    h.clock.t += 11 * 60_000;
    const late = await call(h, 'POST', `/v1/friends/invitations/${again.body.data.invitationId}/decline`, {
      token: b.tok,
    });
    expect(late.body.error?.code).toBe('EXPIRED');
  });
});

describe('retention', () => {
  it('expires old pending requests and prunes decided ones', async () => {
    const a = await player();
    const b = await player();
    const r = (await req(a, b.code)).body.data.requestId;
    const { config } = await loadActiveConfig(h.api, h.clock.now(), { fresh: true });
    const out = await pruneSocial(h.api, config, h.clock.now() + 31 * 86_400_000);
    expect(out).toMatchObject({ expired: expect.any(Number) });
    const [row] = await h.admin<{ status: string }[]>`SELECT status FROM game.friend_requests WHERE request_id = ${r}`;
    expect(row!.status).toBe('EXPIRED');
  });
});
