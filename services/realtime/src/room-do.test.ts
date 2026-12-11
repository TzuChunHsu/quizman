import { DEFAULT_CONFIG, WS_MAX_INBOUND_BYTES } from '@ka/shared';
import { describe, expect, it, vi } from 'vitest';
import type { RealtimeEnv } from './api-client';
import { createRoomState, join, type RoomState } from './room-core';
import { RoomDO } from './room-do';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const ROOM = '00000000-0000-4000-8000-00000000000c';
const LOCK = '00000000-0000-4000-8000-00000000000d';

function roomHarness() {
  const cfg = DEFAULT_CONFIG;
  const now = Date.now();
  const lobby = createRoomState({
    roomId: ROOM,
    code: 'ABCDEF',
    kind: 'ROOM',
    hostId: A,
    settings: {
      answerMode: 'MULTIPLE_CHOICE',
      topicIds: [],
      difficulty: 'MIXED',
      questionCount: 10,
      timeLimitMs: 15_000,
      maxPlayers: 2,
      comboClimax: true,
      speedEnabled: true,
      pressureTrial: false,
    },
    releaseId: 'room-do-regression-config',
    configHash: 'hash',
    now,
    cfg,
  });
  const host = join(cfg, lobby, { userId: A, nickname: 'Host' }, now).state;
  const joined = join(cfg, host, { userId: B, nickname: 'Guest', lockId: LOCK, connectionId: 'current' }, now).state;
  let room = { state: joined, pendingSettlement: false };
  let alarm: number | null = null;
  let failCommit = false;
  let bridgeOnline = true;
  const frames: { seq: number; saved: number }[] = [];
  const effects: unknown[] = [];
  const statuses: unknown[] = [];

  function socket(connectionId: string) {
    return {
      deserializeAttachment: () => ({ userId: B, connectionId }),
      send: (raw: string) => frames.push({ seq: JSON.parse(raw).seq, saved: room.state.seq }),
      close: () => undefined,
    } as unknown as WebSocket;
  }

  const current = socket('current');
  const storage = {
    get: async () => structuredClone(room),
    list: async () => new Map(),
    transaction: async (run: (tx: DurableObjectTransaction) => Promise<void>) => {
      let nextRoom = room;
      let nextAlarm = alarm;
      await run({
        put: async (_key: string, value: typeof room) => {
          nextRoom = structuredClone(value);
        },
        setAlarm: async (at: number) => {
          nextAlarm = at;
        },
        deleteAlarm: async () => {
          nextAlarm = null;
        },
      } as unknown as DurableObjectTransaction);
      if (failCommit) throw new Error('storage unavailable');
      room = nextRoom;
      alarm = nextAlarm;
    },
  };
  const ctx = { storage, getWebSockets: () => [current] } as unknown as DurableObjectState;
  const env = {
    API: {
      async fetch(req: Request) {
        const { pathname } = new URL(req.url);
        if (pathname.startsWith('/internal/configs/')) return Response.json({ data: { config: cfg } });
        if (pathname === '/internal/activity-locks/transitions') effects.push(await req.json());
        else if (pathname === `/internal/rooms/${ROOM}/status`) statuses.push(await req.json());
        else throw new Error(`unexpected API call ${pathname}`);
        return bridgeOnline ? Response.json({ data: { ok: true } }) : Response.json({}, { status: 503 });
      },
    },
    SERVICE_SIGNING_SECRET: 'test-key',
  } as RealtimeEnv;

  return {
    object: () => new RoomDO(ctx, env),
    state: (): RoomState => room.state,
    current,
    socket,
    frames,
    effects,
    statuses,
    alarm: () => alarm,
    failCommit: () => {
      failCommit = true;
    },
    resumeCommit: () => {
      failCommit = false;
    },
    bridgeOnline: (online: boolean) => {
      bridgeOnline = online;
    },
  };
}

const ready = JSON.stringify({ v: 1, type: 'READY', requestId: 'ready-ticket', payload: { ready: true } });

describe('durable room transitions', () => {
  it('broadcasts only after state and the next alarm commit', async () => {
    const c = roomHarness();
    const room = c.object();
    c.failCommit();
    await expect(room.webSocketMessage(c.current, ready)).rejects.toThrow('storage unavailable');
    expect(c.frames).toEqual([]);
    expect(c.state().players[B]!.ready).toBe(false);
    c.resumeCommit();
    await room.webSocketMessage(c.current, ready);
    expect(c.frames).toEqual([{ seq: 1, saved: 1 }]);
    expect(c.state().players[B]!.ready).toBe(true);
    expect(c.alarm()).toBe(c.state().lobbyExpiresAt);
  });

  it('replays the same lock transition ID after a failed acknowledgment and hibernation', async () => {
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const c = roomHarness();
      c.bridgeOnline(false);
      const result = await c.object().fetch(
        new Request('https://room/leave', {
          method: 'POST',
          body: JSON.stringify({ userId: B, lockId: LOCK }),
        }),
      );
      expect(await result.json()).toEqual({ phase: 'LOBBY', member: true });
      expect(c.state().players[B]!.left).toBe(true);
      expect(c.alarm()).toBeLessThan(c.state().lobbyExpiresAt);
      c.bridgeOnline(true);
      await c.object().alarm();
      expect(c.effects).toHaveLength(2);
      expect(c.effects[0]).toEqual({
        changes: [
          {
            eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
            userId: B,
            lockId: LOCK,
            refId: ROOM,
            to: 'CANCELLED',
            reason: 'left before start',
          },
        ],
      });
      expect(c.effects[1]).toEqual(c.effects[0]);
      expect(c.alarm()).toBe(c.state().lobbyExpiresAt);
    } finally {
      logs.mockRestore();
    }
  });

  it('ignores late messages and close callbacks from the socket that was replaced', async () => {
    const c = roomHarness();
    const room = c.object();
    const stale = c.socket('replaced');
    await room.webSocketMessage(stale, ready);
    await room.webSocketClose(stale);
    expect(c.frames).toEqual([]);
    expect(c.state().players[B]).toMatchObject({ connected: true, ready: false });
    await room.webSocketMessage(c.current, ready);
    expect(c.state().players[B]!.ready).toBe(true);
  });

  it('refuses a frame one byte over the inbound limit, counting bytes rather than characters (T04-10)', async () => {
    const c = roomHarness();
    const room = c.object();
    const sent: { type: string; payload: { code?: string; message?: string } }[] = [];
    const ws = {
      deserializeAttachment: () => ({ userId: B, connectionId: 'current' }),
      send: (raw: string) => sent.push(JSON.parse(raw)),
      close: () => undefined,
    } as unknown as WebSocket;
    const before = structuredClone(c.state());
    // A READY frame padded with spaces to exactly the limit is read; one more byte is refused unread.
    const pad = (n: number) => ready.replace('{"v"', `${' '.repeat(n - ready.length)}{"v"`);
    await room.webSocketMessage(ws, pad(WS_MAX_INBOUND_BYTES + 1));
    // 2,731 three-byte characters are under the limit in characters but over it in bytes
    const cjk = JSON.stringify({
      v: 1,
      type: 'PING',
      requestId: 'big-ping-xx',
      payload: { clientTime: 1, x: '題'.repeat(2_731) },
    });
    expect(cjk.length).toBeLessThan(WS_MAX_INBOUND_BYTES);
    await room.webSocketMessage(ws, cjk);
    await room.webSocketMessage(ws, new Uint8Array(WS_MAX_INBOUND_BYTES + 1).buffer);
    expect(sent.map((m) => [m.type, m.payload.code, m.payload.message])).toEqual(
      Array(3).fill(['ERROR', 'VALIDATION_FAILED', 'message too large']),
    );
    expect(c.state()).toEqual(before);
    expect(c.frames).toEqual([]);

    await room.webSocketMessage(ws, pad(WS_MAX_INBOUND_BYTES));
    expect(c.state().players[B]!.ready).toBe(true);
  });

  it('retries a room closure after hibernation until the API acknowledges it', async () => {
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const c = roomHarness();
      const room = c.object();
      const leave = (userId: string) =>
        new Request('https://room/leave', {
          method: 'POST',
          body: JSON.stringify({ userId }),
        });
      await room.fetch(leave(A));
      c.bridgeOnline(false);
      await room.fetch(leave(B));
      expect(c.state().phase).toBe('FINISHED');
      expect(c.alarm()).toBeTypeOf('number');
      c.bridgeOnline(true);
      await c.object().alarm();
      expect(c.statuses).toEqual([{ status: 'CLOSED' }, { status: 'CLOSED' }]);
      expect(c.alarm()).toBeNull();
    } finally {
      logs.mockRestore();
    }
  });
});
