import { DEFAULT_CONFIG } from '@ka/shared';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import worker, { MatchmakerDO, RoomDO } from '../../realtime/src/index';
import type { RealtimeEnv } from '../../realtime/src/api-client';
import { emptyQueue, enqueue } from '../../realtime/src/matchmaker-core';
import { createRoomState, join } from '../../realtime/src/room-core';
import { signedRealtimeClient } from '../src/env';
import { deliverRealtimeDeletions } from '../src/services/deletion-realtime-outbox';
import { requestDeletion } from '../src/services/profiles';
import { SECRETS, setup, signedCall, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('realtime_deletion_chain');
});
afterAll(async () => {
  await h?.close();
});

function mockSocket(userId: string, lockId: string, connectionId: string) {
  const socket = {
    readyState: 1,
    deserializeAttachment: () => ({ userId, lockId, connectionId, sessionId: 'fixture-session' }),
    close: vi.fn(() => {
      socket.readyState = 3;
    }),
    send: vi.fn(),
  };
  return socket;
}

function storageFixture(key: string, initial: unknown, sockets: ReturnType<typeof mockSocket>[]) {
  const map = new Map([[key, initial]]);
  const ctx = {
    storage: {
      get: async (k: string) => structuredClone(map.get(k)),
      transaction: async (run: (tx: DurableObjectTransaction) => Promise<void>) => {
        const next = new Map(map);
        await run({
          put: async (k: string, value: unknown) => next.set(k, structuredClone(value)),
          setAlarm: async () => undefined,
          deleteAlarm: async () => undefined,
        } as unknown as DurableObjectTransaction);
        for (const [k, value] of next) map.set(k, value);
      },
    },
    getWebSockets: (tag?: string) =>
      sockets.filter((ws) => ws.readyState === 1 && (!tag || ws.deserializeAttachment().userId === tag)),
  } as unknown as DurableObjectState;
  return { ctx, snapshot: () => structuredClone(map.get(key)) };
}

it('delivers both ranked notices across the signed entry and real DO logic, preserving only the interrupted target', async () => {
  const primary = { userId: uid(), lockId: uid() };
  const peer = { userId: uid(), lockId: uid() };
  const roomId = uid();
  const now = h.clock.now();
  const releaseId = 'revocation-chain-fixture';
  const mode = 'MULTIPLE_CHOICE';
  const sockets = {
    room: [mockSocket(primary.userId, primary.lockId, 'room-a'), mockSocket(peer.userId, peer.lockId, 'room-b')],
    queue: [mockSocket(primary.userId, primary.lockId, 'queue-a'), mockSocket(peer.userId, peer.lockId, 'queue-b')],
  };
  const start = createRoomState({
    roomId,
    matchId: roomId,
    code: null,
    kind: 'RANKED',
    hostId: null,
    seasonId: uid(),
    expected: [primary.userId, peer.userId],
    expectedLocks: { [primary.userId]: primary.lockId, [peer.userId]: peer.lockId },
    settings: {
      answerMode: mode,
      topicIds: [],
      difficulty: 'MIXED',
      questionCount: 10,
      timeLimitMs: 15_000,
      maxPlayers: 2,
      comboClimax: true,
      speedEnabled: true,
      pressureTrial: false,
    },
    releaseId,
    configHash: 'fixture',
    now,
    cfg: DEFAULT_CONFIG,
  });
  const state = [primary, peer].reduce(
    (state, p, i) =>
      join(
        DEFAULT_CONFIG,
        state,
        {
          ...p,
          nickname: 'fixture',
          connectionId: i ? 'room-b' : 'room-a',
          sessionId: 'fixture-session',
        },
        now,
      ).state,
    start,
  );
  const queue = [primary, peer].reduce(
    (q, p) =>
      enqueue(q, {
        ...p,
        nickname: 'fixture',
        rating: 1_000,
        seasonId: uid(),
        releaseId,
        joinedAt: now,
        sessionId: 'fixture-session',
      }),
    emptyQueue(mode),
  );
  const roomStorage = storageFixture('room', { state, pendingSettlement: false }, sockets.room);
  const queueStorage = storageFixture('queue-v2', { queue, pending: [] }, sockets.queue);

  const seen: string[] = [];
  let room: RoomDO;
  const namespace = (expected: string, target: () => { fetch(req: Request): Promise<Response> }) =>
    ({
      idFromName: (name: string) => name,
      get: (name: string) => {
        expect(name).toBe(expected);
        seen.push(name);
        return target();
      },
    }) as unknown as DurableObjectNamespace;
  const env: RealtimeEnv = {
    SERVICE_SIGNING_SECRET: SECRETS.serviceSigning,
    TICKET_SECRET: SECRETS.ticket,
    ROOMS: namespace(roomId, () => room),
    MATCHMAKER: namespace(mode, () => queueDO),
    API: { fetch: async (_req: Request) => Response.json({ data: { config: DEFAULT_CONFIG } }) },
  };
  room = new RoomDO(roomStorage.ctx, env);
  const queueDO: MatchmakerDO = new MatchmakerDO(queueStorage.ctx, env);
  const signed = signedRealtimeClient(
    (path, init) => worker.fetch(new Request('https://fixture.invalid' + path, init), env),
    SECRETS.serviceSigning,
    Date.now,
  );

  for (const p of [primary, peer]) {
    await h.admin`INSERT INTO game.profiles (user_id,nickname,public_alias) VALUES (${p.userId},'fixture',${p.userId})`;
    await h.admin`INSERT INTO game.activity_reservations
      (user_id,lock_id,kind,ref_id,answer_mode,match_id,state,session_id,expires_at)
      VALUES (${p.userId},${p.lockId},'MATCH',${'ranked:' + mode},${mode},${roomId},'IN_MATCH',
        'fixture-session', now() + interval '30 minutes')`;
  }
  const remove = () => h.api.begin((tx) => requestDeletion(tx, primary.userId, now));
  await Promise.all([remove(), remove()]);
  socksFailOnce(sockets.room[0]!);
  expect(await deliverRealtimeDeletions(h.api, now, signed.revokeAccount!, { userId: primary.userId })).toEqual({
    claimed: 2,
    acknowledged: 1,
  });
  expect(seen.sort()).toEqual([roomId, mode].sort());
  expect(sockets.queue[0]!.close).toHaveBeenCalledOnce();
  expect(sockets.room[1]!.close).not.toHaveBeenCalled();
  expect(sockets.queue[1]!.close).not.toHaveBeenCalled();
  const remaining = () => h.admin`SELECT target_kind,attempts FROM ops.account_deletion_realtime_outbox
    WHERE user_id = ${primary.userId}`;
  expect(await remaining()).toEqual([{ target_kind: 'ROOM', attempts: 1 }]);

  room = new RoomDO(roomStorage.ctx, env);
  const ping = JSON.stringify({ v: 1, type: 'PING', requestId: 'after-delete', payload: { clientTime: now } });
  await room.webSocketMessage(sockets.room[0] as unknown as WebSocket, ping);
  await room.webSocketMessage(sockets.room[1] as unknown as WebSocket, ping);
  expect(sockets.room[0]!.send).not.toHaveBeenCalled();
  expect(sockets.room[1]!.send).toHaveBeenCalledOnce();
  expect(roomStorage.snapshot()).toMatchObject({
    state,
    accountBlocks: { [primary.userId]: primary.lockId },
    pendingSettlement: false,
  });
  expect(
    await deliverRealtimeDeletions(h.api, now + 60_000, signed.revokeAccount!, { userId: primary.userId }),
  ).toEqual({ claimed: 1, acknowledged: 1 });
  expect(await remaining()).toEqual([]);
  expect(await h.admin`SELECT state FROM game.activity_reservations WHERE user_id=${peer.userId}`).toEqual([
    { state: 'IN_MATCH' },
  ]);
  expect(await h.admin`SELECT 1 FROM ops.settlement_inbox WHERE match_id=${roomId}`).toEqual([]);

  // A stale restored reservation or consumed delivery must not grant the deleted account access again.
  // This is a synthetic stale-row reconstruction, not a production restore.
  await h.admin`UPDATE game.activity_reservations SET state='IN_MATCH' WHERE lock_id=${primary.lockId}`;
  const stale = await signedCall(
    h,
    'POST',
    '/internal/activity-locks/validate',
    {
      ...primary,
      sessionId: 'fixture-session',
      refId: roomId,
      answerMode: mode,
    },
    SECRETS.serviceSigning,
  );
  expect(stale.status).toBe(403);
  const restoredAt = new Date(now + 120_000);
  await h.admin`INSERT INTO ops.account_deletion_realtime_outbox
    (user_id,lock_id,target_kind,target_ref,queued_at,retry_at)
    VALUES(${primary.userId},${primary.lockId},'ROOM',${roomId},${restoredAt},${restoredAt})`;
  expect(
    await deliverRealtimeDeletions(h.api, restoredAt.getTime(), signed.revokeAccount!, { userId: primary.userId }),
  ).toEqual({ claimed: 1, acknowledged: 1 });
  expect(sockets.room[1]!.close).not.toHaveBeenCalled();
  expect(await h.admin`SELECT state FROM game.activity_reservations WHERE user_id=${peer.userId}`).toEqual([
    { state: 'IN_MATCH' },
  ]);
});

function socksFailOnce(socket: ReturnType<typeof mockSocket>) {
  socket.close.mockImplementationOnce(() => {
    throw new Error('simulated delayed close');
  });
}
