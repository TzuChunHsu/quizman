import { DEFAULT_CONFIG, WS_MAX_INBOUND_BYTES } from '@ka/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchmakerDO } from './matchmaker-do';
import { emptyQueue, enqueue, type QueueTicket } from './matchmaker-core';
import type { RealtimeEnv } from './api-client';

function fixture(releaseId: string) {
  vi.stubGlobal('WebSocket', { OPEN: 1 });
  const now = 1_000_000;
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const tickets = ['a', 'b'].map(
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
      }) satisfies QueueTicket,
  );
  const sockets = tickets.map((ticket) => ({
    readyState: 1,
    deserializeAttachment: () => ticket,
    send: vi.fn<(message: string) => void>(),
    close: vi.fn(),
  }));
  const queue = tickets.reduce(enqueue, emptyQueue('MULTIPLE_CHOICE'));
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
        if (pathname.startsWith('/internal/configs/')) return Response.json({ data: { config: DEFAULT_CONFIG } });
        return api(req);
      },
    },
    ROOMS: { idFromName: (id: string) => id, get: () => ({ fetch: room }) },
  } as unknown as RealtimeEnv;
  return { create: () => new MatchmakerDO(ctx, env), sockets, api, room, tx, ranked };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
