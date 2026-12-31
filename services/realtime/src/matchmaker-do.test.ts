import { DEFAULT_CONFIG, verifyToken, WS_MAX_INBOUND_BYTES, type PlayerLooks, type WsTicketClaims } from '@ka/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchmakerDO } from './matchmaker-do';
import { emptyQueue, enqueue, type QueueTicket } from './matchmaker-core';
import type { RealtimeEnv } from './api-client';

function fixture(
  releaseId: string,
  options: {
    mode?: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
    config?: typeof DEFAULT_CONFIG;
    rtt?: Record<string, number[]>;
    users?: string[];
    looks?: Record<string, PlayerLooks>;
  } = {},
) {
  const config = options.config ?? DEFAULT_CONFIG;
  vi.stubGlobal('WebSocket', { OPEN: 1 });
  const now = 1_000_000;
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const tickets = (options.users ?? ['a', 'b']).map(
    (userId) =>
      ({
        userId,
        nickname: userId,
        lockId: crypto.randomUUID(),
        sessionId: `${userId}-session`,
        seasonId: 'season-1',
        releaseId,
        rating: 1000,
        joinedAt: now,
        prompted: false,
        ...(options.rtt?.[userId] ? { rttMs: options.rtt[userId] } : {}),
        ...(options.looks?.[userId] ? { looks: options.looks[userId] } : {}),
      }) satisfies QueueTicket,
  );
  const sockets = tickets.map((ticket) => {
    let attachment: object = { userId: ticket.userId, lockId: ticket.lockId, sessionId: ticket.sessionId };
    return {
      readyState: 1,
      deserializeAttachment: () => attachment as { userId: string },
      serializeAttachment: (value: object) => {
        attachment = value;
      },
      send: vi.fn<(message: string) => void>(),
      close: vi.fn(),
    };
  });
  const queue = tickets.reduce(enqueue, emptyQueue(options.mode ?? 'MULTIPLE_CHOICE'));
  const storage = new Map<string, unknown>([['queue-v2', { queue, pending: [] }]]);
  const tx = {
    put: async (key: string, value: unknown) => {
      storage.set(key, structuredClone(value));
    },
    setAlarm: vi.fn(async () => undefined),
    deleteAlarm: vi.fn(async () => undefined),
  };
  const ctx = {
    storage: {
      get: async (key: string) => structuredClone(storage.get(key)),
      transaction: async (operation: (value: typeof tx) => unknown) => operation(tx),
    },
    getWebSockets: (userId: string) => sockets.filter((socket) => socket.deserializeAttachment().userId === userId),
  } as unknown as DurableObjectState;
  const api = vi.fn(async (_request: Request): Promise<Response> => Response.json({ data: { ok: true } }));
  const ranked = vi.fn(
    async (): Promise<Response> => Response.json({ data: { seasonId: 'season-1', releaseId, configHash: 'hash' } }),
  );
  const room = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ok: true }));
  const env = {
    SERVICE_SIGNING_SECRET: 'service-key',
    TICKET_SECRET: 'ticket-key',
    PUBLIC_WS_URL: 'ws://127.0.0.1:8788',
    API: {
      fetch: async (req: Request) => {
        const { pathname } = new URL(req.url);
        if (pathname.endsWith('/ranked-state')) return ranked();
        if (pathname.startsWith('/internal/configs/')) return Response.json({ data: { config } });
        return api(req);
      },
    },
    ROOMS: { idFromName: (id: string) => id, get: () => ({ fetch: room }) },
  } as unknown as RealtimeEnv;
  return { create: () => new MatchmakerDO(ctx, env), sockets, api, room, tx, ranked, storage, tickets };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('deletion of a ranked queue socket', () => {
  it('fences the exact queued lock for a deleted user without cancelling another player', async () => {
    const a = '00000000-0000-4000-8000-000000000001';
    const b = '00000000-0000-4000-8000-000000000002';
    const c = fixture('deletion-exact-lock', { users: [a, b] });
    const target = c.tickets[0]!;
    const other = c.tickets[1]!;
    const endpoint = (mode: string, lockId: string) =>
      new Request('https://queue/account-revoked', {
        method: 'POST',
        body: JSON.stringify({ kind: 'QUEUE', ref: mode, userId: a, lockId }),
      });
    expect((await c.create().fetch(endpoint('TEXT_ENTRY', target.lockId))).status).toBe(409);
    expect(c.sockets[0]!.close).not.toHaveBeenCalled();
    expect((await c.create().fetch(endpoint('MULTIPLE_CHOICE', other.lockId))).status).toBe(200);
    expect(c.sockets[0]!.close).not.toHaveBeenCalled();
    const result = await c.create().fetch(endpoint('MULTIPLE_CHOICE', target.lockId));
    expect(await result.json()).toEqual({
      kind: 'QUEUE',
      ref: 'MULTIPLE_CHOICE',
      userId: a,
      lockId: target.lockId,
      status: 'REVOKED',
    });
    expect(c.sockets[0]!.close).toHaveBeenCalledWith(4003, 'account access revoked');
    expect(c.sockets[1]!.close).not.toHaveBeenCalled();
    expect(c.storage.get('queue-v2')).toMatchObject({ queue: { tickets: [expect.objectContaining({ userId: b })] } });
    await c.create().webSocketMessage(
      c.sockets[0] as unknown as WebSocket,
      JSON.stringify({
        v: 1,
        type: 'PING',
        requestId: 'deleted-account',
        payload: { clientTime: 1 },
      }),
    );
    expect(c.sockets[0]!.send).not.toHaveBeenCalled();
    expect(c.api).not.toHaveBeenCalled();
  });

  it('retries a failed close without allowing stale messages or losing the other ticket', async () => {
    const a = '00000000-0000-4000-8000-000000000001';
    const b = '00000000-0000-4000-8000-000000000002';
    const c = fixture('deletion-close-retry', { users: [a, b] });
    const subject = c.tickets[0]!;
    const notice = { userId: a, lockId: subject.lockId, kind: 'QUEUE', ref: 'MULTIPLE_CHOICE' };
    const deliver = () =>
      c.create().fetch(
        new Request('https://queue/account-revoked', {
          method: 'POST',
          body: JSON.stringify(notice),
        }),
      );
    c.sockets[0]!.close.mockImplementationOnce(() => {
      throw new Error('interrupted close');
    });
    expect((await deliver()).status).toBe(503);
    expect(c.storage.get('queue-v2')).toMatchObject({ deletionBlocks: { [subject.lockId]: a } });
    await c.create().webSocketMessage(
      c.sockets[0] as unknown as WebSocket,
      JSON.stringify({
        v: 1,
        type: 'PING',
        requestId: 'pending-close-retry',
        payload: { clientTime: 1 },
      }),
    );
    expect(c.sockets[0]!.send).not.toHaveBeenCalled();
    expect(await (await deliver()).json()).toEqual({ ...notice, status: 'REVOKED' });
    expect(c.sockets[1]!.close).not.toHaveBeenCalled();
    expect(c.api).not.toHaveBeenCalled();
  });
});

describe('ranked handoff', () => {
  it('reuses its durable match ID across reservation and room-init retries before announcing', async () => {
    const { create, sockets, api, room, tx } = fixture('release-retry');
    api.mockImplementationOnce(async () => Response.json({ error: { code: 'INTERNAL' } }, { status: 500 }));
    room.mockImplementationOnce(async () => new Response(null, { status: 503 }));
    await create().alarm();
    expect(room).not.toHaveBeenCalled();
    expect(sockets[0]!.send).not.toHaveBeenCalled();
    expect(tx.setAlarm).toHaveBeenCalled();
    await create().alarm();
    expect(room).toHaveBeenCalledTimes(1);
    expect(sockets[0]!.send).not.toHaveBeenCalled();
    await create().alarm();
    const requests = await Promise.all(api.mock.calls.map(([req]) => req.json<{ matchId: string }>()));
    expect(new Set(requests.map(({ matchId }) => matchId)).size).toBe(1);
    expect(room).toHaveBeenCalledTimes(2);
    for (const socket of sockets) {
      expect(socket.send).toHaveBeenCalledOnce();
      const message = JSON.parse(socket.send.mock.calls[0]![0]);
      expect(message).toMatchObject({ type: 'MATCH_FOUND', payload: { matchId: requests[0]!.matchId } });
      expect(socket.close).toHaveBeenCalledWith(1000, 'match found');
    }
  });

  it("forwards each queue ticket's public cosmetics into that player's room ticket only", async () => {
    const looks = { frame: 'frame-geo-neon-corgi', emote_pack: 'emote-pack-corgi-daily' };
    const { create, sockets } = fixture('looks-handoff', { looks: { a: looks } });
    await create().alarm();
    const claims = await Promise.all(
      sockets.map((socket) => {
        const message = JSON.parse(socket.send.mock.calls[0]![0]) as { payload: { ws: { ticket: string } } };
        return verifyToken<WsTicketClaims>('ticket-key', message.payload.ws.ticket, Date.now());
      }),
    );
    expect(claims[0]).toMatchObject({ sub: 'a', looks });
    expect(claims[1]!.sub).toBe('b');
    expect(claims[1]).not.toHaveProperty('looks');
  });

  it('keeps the other player waiting if one reservation was cancelled before handoff', async () => {
    const { create, sockets, api, room } = fixture('release-cancelled');
    api.mockImplementationOnce(async () =>
      Response.json(
        {
          error: {
            code: 'CONFLICT',
            message: 'stale',
            details: { staleUserIds: ['a'] },
          },
        },
        { status: 409 },
      ),
    );
    await create().alarm();
    expect(room).not.toHaveBeenCalled();
    expect(sockets[0]!.close).toHaveBeenCalledWith(4003, 'queue closed');
    expect(sockets[1]!.send).not.toHaveBeenCalled();
    await create().alarm();
    expect(api).toHaveBeenCalledOnce();
  });

  it.each(['WAITING', 'QUESTION', 'ABORTED'] as const)(
    'defers a committed conflict, preserving the peer while room is %s',
    async (phase) => {
      const c = fixture('committed-handoff-' + phase);
      c.api.mockImplementationOnce(async () =>
        Response.json(
          {
            error: {
              code: 'CONFLICT',
              message: 'old reservation',
              details: { staleUserIds: ['a'], committedHandoff: true },
            },
          },
          { status: 409 },
        ),
      );
      await c.create().alarm();
      expect(c.room).not.toHaveBeenCalled();
      expect(c.storage.get('queue-v2')).toMatchObject({ queue: { tickets: [] }, pending: [expect.anything()] });
      expect(c.sockets[1]!.close).not.toHaveBeenCalled();
      c.room.mockImplementationOnce(async () => Response.json({ phase }));
      const saved = c.storage.get('queue-v2') as { pending: { retryUntil: number }[] };
      vi.mocked(Date.now).mockReturnValue(saved.pending[0]!.retryUntil + 1);
      await c.create().alarm();
      expect(c.room).toHaveBeenCalledOnce();
      expect(c.room).toHaveBeenCalledWith('https://room/abort', { method: 'POST' });
      if (phase === 'ABORTED') {
        expect(c.api).toHaveBeenCalledTimes(2);
        const [request] = c.api.mock.calls[1]!;
        expect(new URL(request.url).pathname).toBe('/internal/activity-locks/transitions');
        const { changes } = await request.json<{ changes: { userId: string; lockId: string; to: string }[] }>();
        expect(changes).toEqual(
          c.tickets.map(({ userId, lockId }) => expect.objectContaining({ userId, lockId, to: 'CANCELLED' })),
        );
        expect(c.sockets[1]!.close).toHaveBeenCalledWith(4003, 'queue closed');
      } else {
        expect(c.api).toHaveBeenCalledOnce();
        expect(c.sockets[1]!.close).not.toHaveBeenCalled();
      }
      expect(c.storage.get('queue-v2')).toMatchObject({ queue: { tickets: [] }, pending: [] });
    },
  );

  it('closes the queue on season end even when the API uses HTTP 503', async () => {
    const { create, sockets, api, room, ranked } = fixture('release-season-end');
    ranked.mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: 'TEMPORARY_UNAVAILABLE',
            message: 'no active season',
            details: { reason: 'NO_ACTIVE_SEASON' },
          },
        },
        { status: 503 },
      ),
    );
    await create().alarm();
    expect(room).not.toHaveBeenCalled();
    const [req] = api.mock.calls[0]!;
    expect(new URL(req.url).pathname).toBe('/internal/activity-locks/transitions');
    const { changes } = await req.json<{ changes: unknown[] }>();
    expect(changes).toHaveLength(2);
    expect(changes).toEqual(
      Array.from({ length: 2 }, () =>
        expect.objectContaining({
          refId: 'ranked:MULTIPLE_CHOICE',
          to: 'CANCELLED',
        }),
      ),
    );
    for (const socket of sockets) expect(socket.close).toHaveBeenCalledWith(4003, 'queue closed');
  });

  it('closes a queue socket with 1009 on a frame over the inbound limit or a binary frame (T04-10)', async () => {
    const { create, sockets, tx } = fixture('release-frame-size');
    const mm = create();
    const ping = JSON.stringify({ v: 1, type: 'PING', requestId: 'queue-ping-xx', payload: { clientTime: 1 } });
    const padded = (n: number) => `${' '.repeat(n - ping.length)}${ping}`;
    await mm.webSocketMessage(sockets[0] as unknown as WebSocket, padded(WS_MAX_INBOUND_BYTES));
    expect(sockets[0]!.close).not.toHaveBeenCalled();
    await mm.webSocketMessage(sockets[0] as unknown as WebSocket, padded(WS_MAX_INBOUND_BYTES + 1));
    expect(sockets[0]!.close).toHaveBeenCalledWith(1009, 'invalid frame');
    await mm.webSocketMessage(sockets[1] as unknown as WebSocket, new ArrayBuffer(16));
    expect(sockets[1]!.close).toHaveBeenCalledWith(1009, 'invalid frame');
    // a refused frame changes nothing in the queue
    expect(tx.setAlarm).not.toHaveBeenCalled();
  });

  it('delivers to the remaining player when the other socket closes during handoff', async () => {
    const { create, sockets, room } = fixture('release-socket-drop');
    room.mockImplementationOnce(async () => {
      sockets[0]!.readyState = 3;
      return Response.json({ ok: true });
    });
    await create().alarm();
    expect(sockets[0]!.send).not.toHaveBeenCalled();
    expect(sockets[1]!.send).toHaveBeenCalledOnce();
    expect(sockets[1]!.close).toHaveBeenCalledWith(1000, 'match found');
    await create().alarm();
    expect(room).toHaveBeenCalledOnce();
  });
});

describe('ranked network-quality limit (ADR 0025, KI-FAIR-01)', () => {
  const limited = (maxRttMs: number) => ({
    ...DEFAULT_CONFIG,
    matchmaking: { ...DEFAULT_CONFIG.matchmaking, maxRttMs },
  });
  const ping = (probe?: string) =>
    JSON.stringify({
      v: 1,
      type: 'PING',
      requestId: 'queue-ping-xx',
      payload: { clientTime: 1, ...(probe ? { probe } : {}) },
    });
  const last = (socket: { send: { mock: { calls: [string][] } } }) =>
    JSON.parse(socket.send.mock.calls.at(-1)![0]) as { type: string; payload: { status?: string; probe?: string } };
  const saved = (storage: Map<string, unknown>) =>
    (storage.get('queue-v2') as { queue: { tickets: QueueTicket[] } }).queue.tickets;

  it('is off by default: a PING gets no probe and unmeasured players still pair', async () => {
    const { create, sockets, room } = fixture('release-rtt-off');
    await create().webSocketMessage(sockets[0] as unknown as WebSocket, ping());
    expect(last(sockets[0]!).payload).toEqual({ status: 'SEARCHING' });
    await create().alarm();
    expect(room).toHaveBeenCalledOnce();
  });

  it('times the round trip itself from its own nonce and ignores a wrong or late echo', async () => {
    const { create, sockets, storage } = fixture('release-rtt-probe', { config: limited(300) });
    const mm = create();
    const ws = sockets[0] as unknown as WebSocket;
    const clock = vi.mocked(Date.now);
    await mm.webSocketMessage(ws, ping());
    const first = last(sockets[0]!).payload.probe!;
    expect(first).toMatch(/^[A-Za-z0-9_-]{16}$/);
    // a made-up nonce records nothing
    clock.mockReturnValue(1_000_010);
    await mm.webSocketMessage(ws, ping('notTheRightOne'));
    expect(saved(storage)[0]!.rttMs).toBeUndefined();
    const second = last(sockets[0]!).payload.probe!;
    // the echo of the current nonce 120 ms later is one sample
    clock.mockReturnValue(1_000_130);
    await mm.webSocketMessage(ws, ping(second));
    expect(saved(storage)[0]!.rttMs).toEqual([120]);
    // the old nonce cannot be replayed
    await mm.webSocketMessage(ws, ping(first));
    expect(saved(storage)[0]!.rttMs).toEqual([120]);
    // an echo after the probe expired is ignored
    const third = last(sockets[0]!).payload.probe!;
    clock.mockReturnValue(1_000_130 + 10_001);
    await mm.webSocketMessage(ws, ping(third));
    expect(saved(storage)[0]!.rttMs).toEqual([120]);
    // two more samples; after the third the echo reply carries no new probe
    for (const delay of [140, 500]) {
      const probe = last(sockets[0]!).payload.probe!;
      clock.mockReturnValue(clock() + delay);
      await mm.webSocketMessage(ws, ping(probe));
    }
    expect(saved(storage)[0]!.rttMs).toEqual([120, 140, 500]);
    expect(last(sockets[0]!).payload).toEqual({ status: 'SEARCHING' });
    // the next keep-alive PING refreshes one sample
    await mm.webSocketMessage(ws, ping());
    expect(last(sockets[0]!).payload.probe).toBeDefined();
  });

  it('excludes server-side queue wait from a probe received during a slow alarm', async () => {
    const f = fixture('release-rtt-queued-echo', { config: limited(400) });
    const mm = f.create();
    const ws = f.sockets[0] as unknown as WebSocket;
    await mm.webSocketMessage(ws, ping());
    const probe = last(f.sockets[0]!).payload.probe!;
    let release!: (response: Response) => void;
    let entered!: () => void;
    const didEnter = new Promise<void>((resolve) => (entered = resolve));
    f.ranked.mockImplementationOnce(() => {
      entered();
      return new Promise<Response>((resolve) => (release = resolve));
    });
    const alarm = mm.alarm();
    await didEnter;
    vi.mocked(Date.now).mockReturnValue(1_000_120);
    const echo = mm.webSocketMessage(ws, ping(probe));
    vi.mocked(Date.now).mockReturnValue(1_001_000);
    release(
      Response.json({ data: { seasonId: 'season-1', releaseId: 'release-rtt-queued-echo', configHash: 'hash' } }),
    );
    await Promise.all([alarm, echo]);
    expect(saved(f.storage)[0]!.rttMs).toEqual([120]);
  });

  it('discards a negative probe sample after the wall clock moves backward', async () => {
    const f = fixture('release-rtt-clock-rollback', { config: limited(400) });
    const mm = f.create();
    const ws = f.sockets[0] as unknown as WebSocket;
    await mm.webSocketMessage(ws, ping());
    const probe = last(f.sockets[0]!).payload.probe!;
    vi.mocked(Date.now).mockReturnValue(999_990);
    await mm.webSocketMessage(ws, ping(probe));
    expect(saved(f.storage)[0]!.rttMs).toBeUndefined();
  });

  it('does not pair on a lucky first probe before measuring the 600 ms median', async () => {
    const f = fixture('release-rtt-jitter', {
      config: limited(400),
      rtt: { a: [100, 110, 120], b: [80] },
    });
    const mm = f.create();
    const ws = f.sockets[1] as unknown as WebSocket;
    await mm.alarm();
    expect(f.room).not.toHaveBeenCalled();
    await mm.webSocketMessage(ws, ping());
    const clock = vi.mocked(Date.now);
    for (const delay of [600, 620]) {
      const probe = last(f.sockets[1]!).payload.probe!;
      clock.mockReturnValue(clock() + delay);
      await mm.webSocketMessage(ws, ping(probe));
      await mm.alarm();
      expect(f.room).not.toHaveBeenCalled();
    }
    expect(saved(f.storage).find((t) => t.userId === 'b')?.rttMs).toEqual([80, 600, 620]);
    expect(last(f.sockets[1]!).payload).toMatchObject({ status: 'NETWORK_SLOW', rttMs: 600 });
  });

  it('pairs only measured players within the limit and tells a slow player once', async () => {
    const waiting = fixture('release-rtt-unmeasured', { config: limited(300), rtt: { a: [100, 110, 120] } });
    await waiting.create().alarm();
    expect(waiting.room).not.toHaveBeenCalled();

    const slow = fixture('release-rtt-slow', { config: limited(300), rtt: { a: [100, 110, 120], b: [590, 600, 610] } });
    await slow.create().alarm();
    expect(slow.room).not.toHaveBeenCalled();
    expect(slow.sockets[0]!.send).not.toHaveBeenCalled();
    expect(last(slow.sockets[1]!)).toMatchObject({
      type: 'QUEUE_STATUS',
      payload: { status: 'NETWORK_SLOW', rttMs: 600, limitMs: 300, suggest: ['FRIEND_ROOM'] },
    });
    await slow.create().alarm();
    expect(slow.sockets[1]!.send).toHaveBeenCalledOnce();

    const fine = fixture('release-rtt-fine', { config: limited(300), rtt: { a: [100, 110, 120], b: [250, 900, 280] } });
    await fine.create().alarm();
    expect(fine.room).toHaveBeenCalledOnce();
  });
});

describe('adaptive rivals', () => {
  function scenario(
    id: string,
    users: string[],
    enabled = true,
    optIn = true,
    mode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY' = 'MULTIPLE_CHOICE',
  ) {
    const config = structuredClone(DEFAULT_CONFIG);
    config.matchmaking.rivals!.enabled = enabled;
    config.matchmaking.maxRttMs = 0;
    config.flags.opponentCosmetics = true;
    const f = fixture(id, { config, users, mode });
    const saved = f.storage.get('queue-v2') as { queue: { tickets: QueueTicket[] } };
    for (const t of saved.queue.tickets) if (optIn) t.allowRival = 'ranked';
    return f;
  }
  it('does not treat a stored practice opt-in as ranked consent', async () => {
    const f = scenario('legacy-practice', ['a']);
    const saved = f.storage.get('queue-v2') as { queue: { tickets: QueueTicket[] } };
    Object.assign(saved.queue.tickets[0]!, { allowRival: true, rivalAt: 1 });
    await f.create().alarm();
    expect(f.room).not.toHaveBeenCalled();
  });
  it.each(['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const)(
    'waits before filling one %s seat with the shop outfit',
    async (mode) => {
      const f = scenario('rival-enabled' + mode, ['a'], true, true, mode);
      f.api.mockResolvedValueOnce(
        Response.json({ data: { ok: true, rivalLooks: { frame: 'frame-a', bogus: 'foo' } } }),
      );
      await f.create().alarm();
      expect(f.room).not.toHaveBeenCalled();
      // Owner, 2026-12-31: nobody before 30 seconds, somebody by 45
      vi.mocked(Date.now).mockReturnValue(1029000);
      await f.create().alarm();
      expect(f.room).not.toHaveBeenCalled();
      vi.mocked(Date.now).mockReturnValue(1046000);
      await f.create().alarm();
      expect(f.room).toHaveBeenCalledTimes(1);
      const init = JSON.parse(String(f.room.mock.calls[0]![1]!.body));
      expect(init.expected).toEqual(['a', init.rival.userId]);
      expect(init.rival.rankedConsent).toBe(true);
      expect(init.rival.nickname).not.toMatch(/^AI・/);
      expect(init.settings.answerMode).toBe(mode);
      expect(init.rival.looks).toEqual({ frame: 'frame-a' });
      expect(Object.keys(init.expectedLocks)).toEqual(['a']);
      expect(await f.api.mock.calls[0]![0].json()).toMatchObject({ rival: true, players: [{ userId: 'a' }] });
    },
  );
  it.each(['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const)('pairs humans before filling overdue %s seats', async (mode) => {
    const f = scenario('rival-humans' + mode, ['a', 'b'], true, true, mode);
    vi.mocked(Date.now).mockReturnValue(1050000);
    await f.create().alarm();
    expect(f.room).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(f.room.mock.calls[0]![1]!.body)).rival).toBeUndefined();
  });
  it.each([
    [false, true],
    [true, false],
  ])('honours the release and consent gates %s %s', async (enabled, optIn) => {
    const f = scenario('gate' + enabled, ['a'], enabled, optIn);
    vi.mocked(Date.now).mockReturnValue(1050000);
    await f.create().alarm();
    expect(f.room).not.toHaveBeenCalled();
  });
});
