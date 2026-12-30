import { completeMatchLocks } from '../src/services/activity-lock';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { verifyToken, type WsTicketClaims } from '@ka/shared';
import { expireReservationsAndRooms, rolloverSeason } from '../src/jobs/tasks';
import { call, newIsolate, publishSynthetic, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const answerMode = 'MULTIPLE_CHOICE';

beforeAll(async () => {
  h = await setup('activity_lock');
  await publishSynthetic(h, { releaseId: 'activity-1', seq: 1 });
  await rolloverSeason(h.api, h.clock.now());
});
afterAll(async () => h?.close());

async function queue(userId: string, sessionId = userId) {
  const bearer = await token(h, userId, { sessionId });
  const res = await call(h, 'POST', '/v1/matchmaking/tickets', { token: bearer, body: { answerMode } });
  expect(res.status, JSON.stringify(res.body.error)).toBe(201);
  const claims = await verifyToken<WsTicketClaims>(SECRETS.ticket, res.body.data.ws.ticket, h.clock.now());
  return { bearer, claims: claims!, lock: { userId, lockId: claims!.lid, sessionId } };
}

it('issues short-lived, distinct queue tickets bound to the verified session and one current lock', async () => {
  const userId = uid();
  const sessionId = uid();
  const first = await queue(userId, sessionId);
  const renewed = await queue(userId, sessionId);
  expect(first.claims).toMatchObject({ v: 2, sid: sessionId, sub: userId, iat: h.clock.now() });
  expect(first.claims.exp - first.claims.iat).toBe(30_000);
  expect(first.claims.lid).toMatch(/^[a-f0-9-]{36}$/);
  expect(renewed.claims.lid).toBe(first.claims.lid);
  expect(renewed.claims.jti).not.toBe(first.claims.jti);
  const otherToken = await token(h, userId, { sessionId: uid() });
  const other = await call(h, 'POST', '/v1/matchmaking/tickets', { token: otherToken, body: { answerMode } });
  expect(other.body.error?.code).toBe('CONFLICT');
  const missingToken = await token(h, uid(), { sessionId: null });
  const missing = await call(h, 'POST', '/v1/matchmaking/tickets', { token: missingToken, body: { answerMode } });
  expect(missing.body.error?.code).toBe('UNAUTHORIZED');
});

it('does not overwrite a newer queue lock, converts both exact locks atomically, and replays the same match', async () => {
  const first = await queue(uid());
  const second = await queue(uid());
  const path = '/internal/activity-locks';
  const ready = await signedCall(h, 'POST', `${path}/ranked-state`, { answerMode }, SECRETS.serviceSigning);
  expect(ready.status).toBe(200);
  const { seasonId, releaseId } = ready.body.data;
  const matchId = uid();
  const handoff = { matchId, seasonId, releaseId, answerMode, players: [first.lock, second.lock] };
  expect((await call(h, 'DELETE', '/v1/matchmaking', { token: first.bearer })).status).toBe(200);
  const replacement = await queue(first.lock.userId);
  const stale = await signedCall(h, 'POST', `${path}/match`, handoff, SECRETS.serviceSigning);
  expect(stale.body.error).toMatchObject({ code: 'CONFLICT', details: { staleUserIds: [first.lock.userId] } });
  const matching = { ...handoff, players: [second.lock, replacement.lock] };
  const matched = await signedCall(h, 'POST', `${path}/match`, matching, SECRETS.serviceSigning);
  expect(matched.body.data).toEqual({ ok: true });
  const cancelAfterPair = await call(h, 'DELETE', '/v1/matchmaking', { token: replacement.bearer });
  expect(cancelAfterPair.body.error).toMatchObject({ code: 'CONFLICT', details: { reason: 'MATCH_ALREADY_PAIRED' } });
  const recover = () => call(h, 'POST', '/v1/matchmaking/tickets', { token: replacement.bearer, body: { answerMode } });
  const waitingForRoom = await recover();
  expect(waitingForRoom.body.error?.code).toBe('TEMPORARY_UNAVAILABLE');
  h.realtimeMembers.set(matchId, new Set([replacement.lock.userId, second.lock.userId]));
  const recovery = await recover();
  expect(recovery.body.data).toMatchObject({
    matchId,
    seasonId,
    rating: 1000,
    ws: { url: `ws://rt.test/rooms/${matchId}/ws` },
  });
  const recoveredTicket = await verifyToken<WsTicketClaims>(
    SECRETS.ticket,
    recovery.body.data.ws.ticket,
    h.clock.now(),
  );
  expect(recoveredTicket).toMatchObject({
    kind: 'ROOM',
    ref: matchId,
    lid: replacement.lock.lockId,
    sid: replacement.lock.sessionId,
  });
  const otherSession = await call(h, 'POST', '/v1/matchmaking/tickets', {
    token: await token(h, replacement.lock.userId, { sessionId: uid() }),
    body: { answerMode },
  });
  expect(otherSession.body.error?.code).toBe('CONFLICT');
  const replay = await signedCall(h, 'POST', `${path}/match`, matching, SECRETS.serviceSigning);
  expect(replay.body.data).toEqual({ ok: true });
  const rows =
    await h.admin`SELECT state, match_id FROM game.activity_reservations WHERE user_id IN (${first.lock.userId}, ${second.lock.userId})`;
  expect(rows).toEqual([
    { state: 'IN_MATCH', match_id: matchId },
    { state: 'IN_MATCH', match_id: matchId },
  ]);
  const events =
    await h.admin`SELECT event_id FROM game.activity_lock_events WHERE lock_id IN (${replacement.lock.lockId}, ${second.lock.lockId}) AND to_state = 'IN_MATCH'`;
  expect(events).toHaveLength(2);

  const identity = { ...replacement.lock, refId: matchId, answerMode };
  const valid = await signedCall(h, 'POST', `${path}/validate`, identity, SECRETS.serviceSigning);
  expect(valid.body.data).toEqual({ ok: true });

  const changes = [
    { ...replacement.lock, refId: matchId, eventId: uid(), to: 'DISCONNECTED', reason: 'socket disconnected' },
    { ...replacement.lock, refId: matchId, eventId: uid(), to: 'IN_MATCH', reason: 'socket reconnected' },
  ];
  expect((await signedCall(h, 'POST', `${path}/transitions`, { changes }, SECRETS.serviceSigning)).status).toBe(200);
  expect(
    (await signedCall(h, 'POST', `${path}/transitions`, { changes: changes.slice(0, 1) }, SECRETS.serviceSigning))
      .status,
  ).toBe(200);
  expect(
    await h.admin`SELECT state FROM game.activity_reservations WHERE user_id = ${replacement.lock.userId}`,
  ).toEqual([{ state: 'IN_MATCH' }]);

  const waiting = [await queue(uid()), await queue(uid())];
  h.clock.advance(1);
  await h.admin`UPDATE game.seasons SET ends_at = ${new Date(h.clock.now())} WHERE season_id = ${seasonId}`;
  newIsolate();
  const closed = await signedCall(h, 'POST', `${path}/ranked-state`, { answerMode }, SECRETS.serviceSigning);
  expect(closed.body.error).toMatchObject({ code: 'TEMPORARY_UNAVAILABLE', details: { reason: 'NO_ACTIVE_SEASON' } });
  const lateReplay = await signedCall(h, 'POST', `${path}/match`, matching, SECRETS.serviceSigning);
  expect(lateReplay.body.data).toEqual({ ok: true });
  expect((await rolloverSeason(h.api, h.clock.now())).action).toBe('none');
  await h.api.begin((tx) => completeMatchLocks(tx, matchId, h.clock.now()));
  expect((await rolloverSeason(h.api, h.clock.now())).action).toBe('rolled');
  newIsolate();
  const oldSeason = await signedCall(
    h,
    'POST',
    `${path}/match`,
    {
      ...handoff,
      matchId: uid(),
      players: waiting.map(({ lock }) => lock),
    },
    SECRETS.serviceSigning,
  );
  expect(oldSeason.body.error).toMatchObject({ code: 'CONFLICT', message: 'ranked release or season changed' });
});

it('records expiration once and refuses tickets that still name the abandoned lock', async () => {
  const { lock } = await queue(uid());
  const now = h.clock.now();
  await h.admin`UPDATE game.activity_reservations SET expires_at = ${new Date(now)} WHERE lock_id = ${lock.lockId}`;
  const expiry = await expireReservationsAndRooms(h.api, now);
  expect(expiry.reservations).toBe(1);
  expect((await expireReservationsAndRooms(h.api, now)).reservations).toBe(0);
  const checked = await signedCall(
    h,
    'POST',
    '/internal/activity-locks/validate',
    { ...lock, refId: `ranked:${answerMode}`, answerMode },
    SECRETS.serviceSigning,
  );
  expect(checked.body.error?.code).toBe('FORBIDDEN');
  expect(
    await h.admin`SELECT from_state, to_state FROM game.activity_lock_events WHERE lock_id = ${lock.lockId} ORDER BY revision`,
  ).toEqual([
    { from_state: null, to_state: 'MATCHMAKING' },
    { from_state: 'MATCHMAKING', to_state: 'ABANDONED' },
  ]);
});

it('denies a pre-deletion queue ticket even if a restored reservation still looks active', async () => {
  const { bearer, lock } = await queue(uid());
  const input = { ...lock, refId: `ranked:${answerMode}`, answerMode };
  const validate = () => signedCall(h, 'POST', '/internal/activity-locks/validate', input, SECRETS.serviceSigning);
  expect((await validate()).status).toBe(200);
  const deleted = await call(h, 'POST', '/v1/me/delete', { token: bearer, body: { confirm: 'DELETE' } });
  expect(deleted.status).toBe(200);
  expect((await validate()).status).toBe(403);
  // A partial legacy restore can retain reservation state. A deleted profile must still deny admission.
  await h.admin`UPDATE game.activity_reservations SET state = 'MATCHMAKING' WHERE user_id = ${lock.userId}`;
  expect((await validate()).status).toBe(403);
  expect(await h.admin`SELECT state FROM game.activity_reservations WHERE user_id = ${lock.userId}`).toEqual([
    { state: 'MATCHMAKING' },
  ]);
});

// B09: concurrent entry from several devices and activities never leaves two activities or a stuck lock.
it('lets exactly one of many concurrent room / queue / solo entries win, from any device', async () => {
  const userId = uid();
  const [{ topic_id: topicId } = { topic_id: '' }] = await h.admin<{ topic_id: string }[]>`
    SELECT topic_id FROM content.release_topics LIMIT 1`;
  const sessions = Array.from({ length: 4 }, () => uid());
  const bearers = await Promise.all(sessions.map((s) => token(h, userId, { sessionId: s })));
  await call(h, 'GET', '/v1/me', { token: bearers[0]! });
  const quote = await call(h, 'POST', '/v1/solo/entry-quotes', {
    token: bearers[0]!,
    body: { mode: 'CLASSIC', answerMode },
  });
  expect(quote.status, JSON.stringify(quote.body.error)).toBe(201);
  const attempts = bearers.flatMap((bearer, i) => [
    call(h, 'POST', '/v1/matchmaking/tickets', { token: bearer, body: { answerMode } }),
    call(h, 'POST', '/v1/rooms', {
      token: bearer,
      body: {
        answerMode,
        topicIds: [topicId],
        difficulty: 'MIXED',
        questionCount: 10,
        timeLimitMs: 15_000,
        maxPlayers: 4,
      },
    }),
    ...(i === 0
      ? [
          call(h, 'POST', '/v1/solo/runs', {
            token: bearer,
            body: { quoteId: quote.body.data.quoteId },
            idem: `race-${userId}`,
          }),
        ]
      : []),
  ]);
  const results = await Promise.all(attempts);
  const won = results.filter((r) => r.status === 201);
  expect(won).toHaveLength(1);
  for (const r of results.filter((x) => x.status !== 201))
    expect(['CONFLICT', 'ACTIVE_RUN_EXISTS', 'ACTIVITY_LOCKED']).toContain(r.body.error?.code);
  const locks = await h.admin<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.activity_reservations
    WHERE user_id = ${userId} AND state IN ('LOBBY', 'MATCHMAKING', 'IN_MATCH', 'DISCONNECTED')`;
  const runs = await h.admin<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.solo_runs WHERE user_id = ${userId} AND state NOT IN ('FINISHED', 'CANCELLED')`;
  expect(locks[0]!.n + runs[0]!.n).toBe(1);
});

it('hands a queue over to another device after the first one leaves, and an expired lock never sticks', async () => {
  const userId = uid();
  const a = await queue(userId, uid());
  const otherSession = uid();
  const blocked = await call(h, 'POST', '/v1/matchmaking/tickets', {
    token: await token(h, userId, { sessionId: otherSession }),
    body: { answerMode },
  });
  expect(blocked.body.error?.code).toBe('CONFLICT');
  expect((await call(h, 'DELETE', '/v1/matchmaking', { token: a.bearer })).status).toBe(200);
  const b = await queue(userId, otherSession);
  expect(b.claims.lid).not.toBe(a.claims.lid);
  expect(b.claims.sid).toBe(otherSession);

  // the device disappears without leaving: once the lease passes, the reaper frees the player
  h.clock.advance(10 * 60_000);
  await expireReservationsAndRooms(h.api, h.clock.now());
  const c = await queue(userId, uid());
  expect(c.claims.lid).not.toBe(b.claims.lid);
});
