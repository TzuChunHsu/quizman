/**
 * Friend-room shared entry (Owner policy P3): quote → room reserves with the player's quote → start keeps it,
 * or a release returns the credits once. Idempotent, guest-safe, and never usable as a solo run quote.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pruneLifecycle } from '../src/jobs/lifecycle';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { SECRETS, call, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
beforeAll(async () => {
  h = await setup('room_entry');
  const r = await publishSynthetic(h, {
    releaseId: 'r-entry-1',
    seq: 1,
    config: { ...TEST_CONFIG_LAYER, flags: { roomSharedEntry: true } } as never,
  });
  topicId = r.manifest.topics[0]!.topicId;
});
afterAll(async () => h?.close());

async function room(host: string) {
  const created = await call(h, 'POST', '/v1/rooms', {
    token: await token(h, host),
    body: {
      answerMode: 'MULTIPLE_CHOICE',
      topicIds: [topicId],
      difficulty: 'MIXED',
      questionCount: 10,
      timeLimitMs: 15_000,
      maxPlayers: 4,
    },
  });
  expect(created.status, JSON.stringify(created.body.error)).toBe(201);
  const roomId = created.body.data.roomId as string;
  h.realtimeMembers.set(roomId, new Set([host]));
  return roomId;
}

const credits = async (u: string) => (await call(h, 'GET', '/v1/credits', { token: await token(h, u) })).body.data;
const reserve = (b: object) => signedCall(h, 'POST', '/internal/room-entries/reserve', b, SECRETS.serviceSigning);
const release = (b: object) => signedCall(h, 'POST', '/internal/room-entries/release', b, SECRETS.serviceSigning);

describe('friend-room shared entry', () => {
  it('quotes the Topic Challenge entry, takes it once, and returns it once on release', async () => {
    const host = uid();
    const roomId = await room(host);
    const before = await credits(host);
    const q = await call(h, 'POST', `/v1/rooms/${roomId}/entry-quotes`, { token: await token(h, host) });
    expect(q.status, JSON.stringify(q.body.error)).toBe(201);
    expect(q.body.data).toMatchObject({ roomId, cost: 1, resource: 'play_credit', coversWholeRoom: true });

    const reservationId = uid();
    const body = { roomId, userId: host, quoteId: q.body.data.quoteId, reservationId };
    const otherRoom = await room(uid());
    expect((await reserve({ ...body, roomId: otherRoom })).body.error?.code).toBe('NOT_FOUND');
    const r1 = await reserve(body);
    expect((await reserve({ ...body, roomId: otherRoom })).body.error?.code).toBe('CONFLICT');
    expect(r1.status, JSON.stringify(r1.body.error)).toBe(200);
    expect(r1.body.data).toMatchObject({ cost: 1, replayed: false });
    const r2 = await reserve(body);
    expect(r2.body.data).toMatchObject({ replayed: true });
    const after = await credits(host);
    expect(after.free + after.reserve).toBe(before.free + before.reserve - 1);

    // the same quote cannot pay a second reservation, and a room quote can never start a solo run
    expect((await reserve({ ...body, reservationId: uid() })).body.error?.code).toBe('CONFLICT');
    const solo = await call(h, 'POST', '/v1/solo/runs', {
      token: await token(h, host),
      body: { quoteId: q.body.data.quoteId },
      idem: uid(),
    });
    expect(solo.body.error?.code).toBe('NOT_FOUND');

    const rel = await release({ userId: host, reservationId, reason: 'PAYER_LEFT' });
    expect(rel.body.data).toEqual({ released: true, reason: 'REFUNDED' });
    const back = await credits(host);
    expect(back.free + back.reserve).toBe(before.free + before.reserve);
    expect((await release({ userId: host, reservationId, reason: 'PAYER_LEFT' })).body.data).toEqual({
      released: false,
      reason: 'ALREADY_RELEASED',
    });
    expect((await release({ userId: host, reservationId: uid(), reason: 'CANCELLED' })).body.data).toEqual({
      released: false,
      reason: 'NOT_CHARGED',
    });
    // a released reservation cannot be reused
    expect((await reserve(body)).body.error?.code).toBe('CONFLICT');
  });

  it('prunes an expired unused quote while preserving a paid quote for retry and a single refund', async () => {
    const userId = uid();
    const roomId = await room(userId);
    const auth = { token: await token(h, userId) };
    const create = () => call(h, 'POST', `/v1/rooms/${roomId}/entry-quotes`, auth);
    const [held, unused] = await Promise.all([create(), create()]);
    expect([held.status, unused.status]).toEqual([201, 201]);
    const quoteId = held.body.data.quoteId as string;
    const unusedId = unused.body.data.quoteId as string;
    expect(quoteId).not.toBe(unusedId);
    const reservationId = uid();
    const request = { roomId, userId, quoteId, reservationId };
    const before = await credits(userId);
    expect((await reserve(request)).status).toBe(200);
    // SQL policy uses the DB clock while the job uses its injected clock; age both beyond the audited cutoff.
    const clock = Math.min(h.clock.now(), Date.now());
    const expired = new Date(clock - 7 * 86_400_000);
    await h.admin`UPDATE economy.entry_quotes SET expires_at=${expired}
      WHERE quote_id IN (${quoteId},${unusedId})`;
    await pruneLifecycle(h.api, clock);
    expect(await h.admin`SELECT quote_id FROM economy.entry_quotes WHERE quote_id IN (${quoteId},${unusedId})`).toEqual(
      [{ quote_id: quoteId }],
    );
    expect((await reserve(request)).body.data).toMatchObject({ replayed: true, cost: 1 });
    expect((await reserve({ ...request, quoteId: unusedId, reservationId: uid() })).body.error?.code).toBe('NOT_FOUND');
    const refund = { userId, reservationId, reason: 'PAYER_LEFT' };
    expect((await release(refund)).body.data).toEqual({ released: true, reason: 'REFUNDED' });
    expect((await release(refund)).body.data).toEqual({ released: false, reason: 'ALREADY_RELEASED' });
    const after = await credits(userId);
    expect(after.free + after.reserve).toBe(before.free + before.reserve);
  });

  it('serializes competing payers, duplicate deliveries and refunds at the database boundary', async () => {
    const host = uid();
    const roomId = await room(host);
    const players = [host, uid()];
    const claims = await Promise.all(
      players.map(async (userId) => {
        h.realtimeMembers.get(roomId)!.add(userId);
        const before = await credits(userId);
        const q = await call(h, 'POST', `/v1/rooms/${roomId}/entry-quotes`, { token: await token(h, userId) });
        expect(q.status).toBe(201);
        return {
          before: before.free + before.reserve,
          request: { roomId, userId, quoteId: q.body.data.quoteId, reservationId: uid() },
        };
      }),
    );
    const results = await Promise.all(claims.map((c) => reserve(c.request)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.findIndex((r) => r.status === 200);
    expect(results[1 - winner]!.body.error?.code).toBe('CONFLICT');
    const { userId, reservationId } = claims[winner]!.request;
    for (const claim of claims) {
      const balance = await credits(claim.request.userId);
      expect(balance.free + balance.reserve).toBe(claim.before - Number(claim.request.userId === userId));
    }
    const refund = { userId, reservationId, reason: 'PAYER_LEFT' };
    const refunds = await Promise.all([release(refund), release(refund)]);
    expect(refunds.map((r) => r.body.data.released).sort()).toEqual([false, true]);
    const balance = await credits(userId);
    expect(balance.free + balance.reserve).toBe(claims[winner]!.before);
    const retry = claims[1 - winner]!.request;
    const next = await Promise.all([reserve(retry), reserve(retry)]);
    expect(next.map((r) => r.body.data.replayed).sort()).toEqual([false, true]);
  });

  it('refuses new quotes and unspent valid quotes when an open room has expired', async () => {
    const host = uid();
    const roomId = await room(host);
    const auth = { token: await token(h, host) };
    const path = `/v1/rooms/${roomId}/entry-quotes`;
    const q = await call(h, 'POST', path, auth);
    expect(q.status).toBe(201);
    const deadline = new Date(h.clock.now());
    await h.admin`UPDATE game.rooms SET expires_at = ${deadline}, invite_expires_at = ${deadline} WHERE room_id = ${roomId}`;
    expect((await call(h, 'POST', path, auth)).body.error?.code).toBe('INVALID_STATE');
    const late = await reserve({ roomId, userId: host, quoteId: q.body.data.quoteId, reservationId: uid() });
    expect(late.body.error?.code).toBe('INVALID_STATE');
  });

  it('refuses non-members and rooms that are no longer open; guests pay like a Topic Challenge', async () => {
    const host = uid();
    const roomId = await room(host);
    const outsider = uid();
    const no = await call(h, 'POST', `/v1/rooms/${roomId}/entry-quotes`, { token: await token(h, outsider) });
    expect(no.body.error?.code).toBe('NOT_FOUND');

    const guest = uid();
    h.realtimeMembers.get(roomId)!.add(guest);
    const g = await call(h, 'POST', `/v1/rooms/${roomId}/entry-quotes`, {
      token: await token(h, guest, { guest: true }),
    });
    expect(g.status, JSON.stringify(g.body.error)).toBe(201);

    const q = await call(h, 'POST', `/v1/rooms/${roomId}/entry-quotes`, { token: await token(h, host) });
    await h.admin`UPDATE game.rooms SET status = 'PLAYING' WHERE room_id = ${roomId}`;
    const late = await reserve({ roomId, userId: host, quoteId: q.body.data.quoteId, reservationId: uid() });
    expect(late.body.error?.code).toBe('INVALID_STATE');
    expect((await credits(host)).free).toBeGreaterThan(0);
  });

  it('refuses another player’s quote and an expired quote', async () => {
    const host = uid();
    const roomId = await room(host);
    const q = await call(h, 'POST', `/v1/rooms/${roomId}/entry-quotes`, { token: await token(h, host) });
    const other = await reserve({ roomId, userId: uid(), quoteId: q.body.data.quoteId, reservationId: uid() });
    expect(other.body.error?.code).toBe('NOT_FOUND');
    h.clock.advance(24 * 3_600_000);
    const expired = await reserve({ roomId, userId: host, quoteId: q.body.data.quoteId, reservationId: uid() });
    expect(expired.body.error?.code).toBe('QUOTE_EXPIRED');
  });
});

describe('flag off', () => {
  it('the quote endpoint is disabled while roomSharedEntry is off', async () => {
    const r2 = await publishSynthetic(h, { releaseId: 'r-entry-2', seq: 2 }, 'r-entry-1');
    topicId = r2.manifest.topics[0]!.topicId;
    const host = uid();
    const roomId = await room(host);
    const q = await call(h, 'POST', `/v1/rooms/${roomId}/entry-quotes`, { token: await token(h, host) });
    expect(q.body.error?.code).toBe('MODE_DISABLED');
  });
});
