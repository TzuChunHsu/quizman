import * as engine from '@ka/game-engine';
import { DEFAULT_CONFIG, WS_KEEPALIVE, WS_MAX_INBOUND_BYTES } from '@ka/shared';
import { describe, expect, it, vi } from 'vitest';
import type { RealtimeEnv } from './api-client';
import { createRoomState, join, type RoomState } from './room-core';
import { PURGE_AFTER_MS, RoomDO } from './room-do';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const ROOM = '00000000-0000-4000-8000-00000000000c';
const LOCK = '00000000-0000-4000-8000-00000000000d';

type EntryReply = (path: string, body: Record<string, unknown>) => Response;

function roomHarness(opts: { sharedEntry?: boolean; pendingSettlement?: boolean } = {}) {
  const cfg = opts.sharedEntry
    ? { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, roomSharedEntry: true } }
    : DEFAULT_CONFIG;
  const entryCalls: { path: string; body: Record<string, unknown> }[] = [];
  let entryReply: EntryReply = () => Response.json({ data: { ok: true } });
  const settlementCalls: Record<string, unknown>[] = [];
  let settlementReply: unknown;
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
  if (opts.pendingSettlement) {
    joined.phase = 'FINISHED';
    joined.matchId = ROOM;
    joined.endStatus = 'COMPLETED';
    joined.endedAt = now;
    joined.rules = cfg.pvp.mc;
    joined.plan = {
      matchId: ROOM,
      releaseId: joined.releaseId,
      rules: cfg.pvp.mc,
      limitMs: 15000,
      textLimits: { maxScalars: 64, maxBytes: 256 },
      questions: [],
    };
  }
  let room: { state: RoomState; pendingSettlement: boolean } | null = {
    state: joined,
    pendingSettlement: opts.pendingSettlement ?? false,
  };
  let tombstone: number | undefined;
  let alarm: number | null = null;
  let failCommit = false;
  let bridgeOnline = true;
  const frames: { seq: number; saved: number }[] = [];
  const closed: number[] = [];
  const effects: unknown[] = [];
  const statuses: unknown[] = [];

  function socket(connectionId: string) {
    return {
      deserializeAttachment: () => ({ userId: B, connectionId }),
      send: (raw: string) => frames.push({ seq: JSON.parse(raw).seq, saved: room!.state.seq }),
      close: (code: number) => void closed.push(code),
    } as unknown as WebSocket;
  }

  const current = socket('current');
  const storage = {
    get: async (key: string) =>
      key === 'room' ? (room ? structuredClone(room) : undefined) : key === 'purged' ? tombstone : undefined,
    list: async () => new Map(),
    delete: async () => 0,
    transaction: async (run: (tx: DurableObjectTransaction) => Promise<void>) => {
      let nextRoom = room;
      let nextAlarm = alarm;
      let nextTombstone = tombstone;
      await run({
        put: async (key: string, value: unknown) => {
          if (key === 'purged') nextTombstone = value as number;
          else nextRoom = structuredClone(value as typeof room);
        },
        delete: async (key: string) => {
          if (key === 'room') nextRoom = null;
          return true;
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
      tombstone = nextTombstone;
    },
  };
  const ctx = { storage, getWebSockets: () => [current] } as unknown as DurableObjectState;
  const env = {
    API: {
      async fetch(req: Request) {
        const { pathname } = new URL(req.url);
        if (pathname.startsWith('/internal/configs/')) return Response.json({ data: { config: cfg } });
        if (pathname.startsWith('/internal/room-entries/')) {
          const body = (await req.json()) as Record<string, unknown>;
          entryCalls.push({ path: pathname, body });
          return entryReply(pathname, body);
        }
        if (pathname === '/internal/settlements') {
          settlementCalls.push((await req.json()) as Record<string, unknown>);
          return Response.json({ data: settlementReply ?? null });
        }
        if (pathname === '/internal/activity-locks/transitions') effects.push(await req.json());
        else if (pathname === `/internal/rooms/${ROOM}/status`) statuses.push(await req.json());
        else throw new Error(`unexpected API call ${pathname}`);
        return bridgeOnline ? Response.json({ data: { ok: true } }) : Response.json({}, { status: 503 });
      },
    },
    SERVICE_SIGNING_SECRET: 'test-key',
  } as RealtimeEnv;

  return {
    settlementCalls,
    settlementReply: (value: unknown) => {
      settlementReply = value;
    },
    object: () => new RoomDO(ctx, env),
    state: (): RoomState => room!.state,
    stored: () => room,
    tombstone: () => tombstone,
    closed,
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
    entryCalls,
    entryReply: (fn: EntryReply) => {
      entryReply = fn;
    },
  };
}

const ready = JSON.stringify({ v: 1, type: 'READY', requestId: 'ready-ticket', payload: { ready: true } });

describe('durable room transitions', () => {
  it('answers a plain keep-alive without touching the room, should the platform ever hand one over', async () => {
    const c = roomHarness();
    const before = structuredClone(c.state());
    const send = vi.spyOn(c.current, 'send').mockImplementation(() => undefined);
    await c.object().webSocketMessage(c.current, WS_KEEPALIVE.ask);
    expect(send.mock.calls).toEqual([[WS_KEEPALIVE.answer]]);
    expect(c.state()).toEqual(before);
  });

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
      // nothing left to retry: the only alarm left is the one that deletes the ended room
      expect(c.alarm()).toBeGreaterThanOrEqual(Date.now() + PURGE_AFTER_MS - 60_000);
    } finally {
      logs.mockRestore();
    }
  });

  it('deletes an ended room 24 hours after it ended and never opens it again (DBL-04)', async () => {
    const c = roomHarness();
    const post = (path: string, body: unknown) =>
      new Request(`https://room${path}`, { method: 'POST', body: JSON.stringify(body) });
    await c.object().fetch(post('/leave', { userId: A }));
    await c.object().fetch(post('/leave', { userId: B }));
    expect(c.state().phase).toBe('FINISHED');
    const purgeAt = c.alarm()!;

    // an early wake (another retry) keeps the room for reconnects
    await c.object().alarm();
    expect(c.stored()).not.toBeNull();

    vi.useFakeTimers({ now: purgeAt + 1 });
    try {
      await c.object().alarm();
      expect(c.stored()).toBeNull();
      expect(c.tombstone()).toBeTypeOf('number');
      expect(c.alarm()).toBeNull();
      expect(c.closed).toContain(1000);
      const room = c.object();
      expect(await (await room.fetch(post('/member', { userId: B }))).json()).toMatchObject({ member: false });
      expect(await (await room.fetch(post('/leave', { userId: B }))).json()).toEqual({ phase: null, member: false });
      expect(await (await room.fetch(post('/init', {}))).json()).toMatchObject({ existing: true, closed: true });
      expect(c.stored()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('delivery of account deletion to a friend room', () => {
  it('persists, closes and acknowledges only the exact subject and lock, without going through gameplay leave', async () => {
    const c = roomHarness({ sharedEntry: true });
    const room = c.object();
    const post = (lockId: string) =>
      new Request('https://room/account-revoked', {
        method: 'POST',
        body: JSON.stringify({ userId: B, lockId, kind: 'ROOM', ref: ROOM }),
      });
    await room.webSocketMessage(
      c.current,
      JSON.stringify({
        v: 1,
        type: 'ENTRY_CLAIM',
        requestId: 'revocation-held-fee',
        payload: { quoteId: LOCK, consent: true },
      }),
    );
    expect(c.state().entry).toMatchObject({ status: 'HELD', payerId: B });
    const before = structuredClone(c.state());
    const frameCount = c.frames.length;
    const invalid = await room.fetch(post(A));
    expect(await invalid.json()).toEqual({ status: 'NOT_MATCHED' });
    expect(c.closed).toEqual([]);
    c.failCommit();
    await expect(room.fetch(post(LOCK))).rejects.toThrow('storage unavailable');
    expect(c.closed).toEqual([]);
    c.resumeCommit();
    const result = await room.fetch(post(LOCK));
    expect(await result.json()).toEqual({ userId: B, lockId: LOCK, kind: 'ROOM', ref: ROOM, status: 'REVOKED' });
    expect(c.closed).toContain(4003);
    const coldRoom = c.object();
    await coldRoom.webSocketMessage(c.current, ready);
    await coldRoom.webSocketClose(c.current);
    expect(c.state()).toEqual(before);
    expect(c.effects).toEqual([]);
    expect(c.entryCalls.map(({ path }) => path)).toEqual(['/internal/room-entries/reserve']);
    expect(c.frames).toHaveLength(frameCount);
  });
});

describe('settlement acknowledgements', () => {
  it('keeps the canonical settlement pending on incomplete or unrelated 200s and clears it on confirmed replay', async () => {
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const c = roomHarness({ pendingSettlement: true });
      for (const invalid of [
        {},
        { replayed: false, result: { matchId: A, status: 'COMPLETED' } },
        { replayed: false, result: { matchId: ROOM, status: 'ABORTED' } },
        { result: { matchId: ROOM, status: 'COMPLETED' } },
      ]) {
        c.settlementReply(invalid);
        await c.object().alarm();
        expect(c.stored()?.pendingSettlement).toBe(true);
        expect(c.alarm()).toBeLessThan(Date.now() + 60_000);
      }
      c.settlementReply({ replayed: true, result: { matchId: ROOM, status: 'COMPLETED' } });
      await c.object().alarm();
      expect(c.stored()?.pendingSettlement).toBe(false);
      expect(c.settlementCalls).toHaveLength(5);
      expect(new Set(c.settlementCalls.map((call) => call.summaryHash)).size).toBe(1);
      expect(c.alarm()).toBeGreaterThan(Date.now() + PURGE_AFTER_MS - 60_000);
      expect(c.entryCalls).toEqual([]);
    } finally {
      logs.mockRestore();
    }
  });
});

describe('friend room shared entry', () => {
  const QUOTE = '00000000-0000-4000-8000-0000000000e1';
  const claim = JSON.stringify({
    v: 1,
    type: 'ENTRY_CLAIM',
    requestId: 'entry-claim-1',
    payload: { quoteId: QUOTE, consent: true },
  });
  const leaveMsg = JSON.stringify({ v: 1, type: 'LEAVE', requestId: 'leave-req-1', payload: {} });

  it('refuses a claim without explicit consent', async () => {
    const c = roomHarness({ sharedEntry: true });
    const bad = JSON.stringify({ v: 1, type: 'ENTRY_CLAIM', requestId: 'entry-claim-2', payload: { quoteId: QUOTE } });
    await c.object().webSocketMessage(c.current, bad);
    expect(c.entryCalls).toEqual([]);
    expect(c.state().entry!.status).toBe('OPEN');
  });

  it('reserves with a DO-generated id, retries the same id after an outage, then releases when the payer leaves', async () => {
    const c = roomHarness({ sharedEntry: true });
    const room = c.object();
    c.entryReply(() => Response.json({}, { status: 503 }));
    await room.webSocketMessage(c.current, claim);
    expect(c.state().entry!.status).toBe('CLAIMING');
    expect(c.stored()).toMatchObject({ entryOutbox: [{ kind: 'ENTRY_RESERVE', userId: B, quoteId: QUOTE }] });
    expect(c.alarm()).not.toBeNull();
    const reservationId = c.entryCalls[0]!.body.reservationId;
    expect(c.entryCalls[0]).toEqual({
      path: '/internal/room-entries/reserve',
      body: { roomId: ROOM, userId: B, quoteId: QUOTE, reservationId },
    });

    c.entryReply(() => Response.json({ data: { ok: true } }));
    await c.object().alarm(); // after hibernation
    expect(c.entryCalls[1]!.body.reservationId).toBe(reservationId); // a replay, never a second charge
    expect(c.state().entry!.status).toBe('HELD');
    expect(c.stored()).toMatchObject({ entryOutbox: [] });

    await c.object().webSocketMessage(c.current, leaveMsg);
    expect(c.entryCalls[2]).toEqual({
      path: '/internal/room-entries/release',
      body: { userId: B, reservationId, reason: 'PAYER_LEFT' },
    });
    expect(c.state().entry).toMatchObject({ status: 'OPEN', payerId: null });
  });

  it('a refused reservation reopens the entry and reports the reason to the claimant', async () => {
    const c = roomHarness({ sharedEntry: true });
    c.entryReply(() =>
      Response.json({ error: { code: 'INSUFFICIENT_PLAY_CREDIT', message: 'not enough' } }, { status: 409 }),
    );
    await c.object().webSocketMessage(c.current, claim);
    expect(c.state().entry).toMatchObject({ status: 'OPEN', payerId: null });
    expect(c.stored()).toMatchObject({ entryOutbox: [] });
  });
});

describe('Category Survival room', () => {
  const T0 = 1_800_000_000_000;
  const csCfg = {
    ...DEFAULT_CONFIG,
    flags: { ...DEFAULT_CONFIG.flags, categorySurvival: true, csCustomCategories: true, csConsensus: true },
  };
  const names = ['蘋果', '香蕉', '芒果', '鳳梨', '西瓜', '葡萄', '草莓', '橘子'];
  const bank = {
    schemaVersion: 1,
    id: 'fruits',
    nameZhTW: '水果',
    nameEn: 'Fruits',
    boundaryZhTW: 'test',
    difficulty: 'EASY',
    ageRating: 'ALL',
    coverAssetId: null,
    iconAssetId: null,
    profile: 'default-v1',
    closedSet: null,
    volatile: false,
    sources: [{ text: 'test' }],
    license: 'test',
    origin: 'HUMAN',
    isTestData: false,
    review: { status: 'APPROVED', reviewer: 'tester', reviewedAt: '2026-12-12' },
    publishStatus: 'PUBLISHED',
    enabled: true,
    version: 4,
    answers: names.map((n, i) => ({ id: `fruits.${i}`, canonical: n })),
    confusables: [],
    banned: [],
  };

  function harness(mode: 'SYSTEM_STRICT' | 'SYSTEM_CONSENSUS' | 'CUSTOM_CATEGORY' = 'SYSTEM_STRICT') {
    const lobby = createRoomState({
      roomId: ROOM,
      code: 'ABCDEF',
      kind: 'ROOM',
      hostId: A,
      settings: {
        answerMode: 'TEXT_ENTRY',
        topicIds: [],
        difficulty: 'MIXED',
        questionCount: 0,
        timeLimitMs: 15_000,
        maxPlayers: 2,
        comboClimax: false,
        speedEnabled: false,
        pressureTrial: false,
        mode: 'CATEGORY_SURVIVAL',
        survival: {
          categoryId: mode === 'CUSTOM_CATEGORY' ? 'custom' : 'random',
          outcome: 'LAST_SURVIVOR',
          turnSeconds: 15,
          allowSpectators: true,
          validationMode: mode,
          ...(mode === 'CUSTOM_CATEGORY' ? { customCategory: { title: '自訂水果' } } : {}),
        },
      },
      releaseId: 'cs-config',
      configHash: 'hash',
      now: T0,
      cfg: csCfg,
    });
    let s = join(csCfg, lobby, { userId: A, nickname: 'Host', connectionId: 'a' }, T0).state;
    s = join(csCfg, s, { userId: B, nickname: 'Guest', connectionId: 'b' }, T0).state;
    s = { ...s, players: { ...s.players, [B]: { ...s.players[B]!, ready: true } } };
    const store = new Map<string, unknown>([['room', { state: s, pendingSettlement: false }]]);
    const sent: { to: string; text: string }[] = [];
    const pins: Record<string, unknown>[] = [];
    const candidateCalls: Record<string, unknown>[] = [];
    const historyCalls: Record<string, unknown>[] = [];
    let historyReply = () => Response.json({ data: { status: 'RECORDED' } });
    let candidateReply = () => Response.json({ data: {} });
    let pinReply = () => Response.json({ data: { categoryId: 'fruits', version: 4, bank } });
    const sock = (userId: string, connectionId: string) =>
      ({
        deserializeAttachment: () => ({ userId, connectionId }),
        send: (raw: string) => void sent.push({ to: userId, text: raw }),
        close: () => undefined,
      }) as unknown as WebSocket;
    const sockets = [sock(A, 'a'), sock(B, 'b')];
    const storage = {
      get: async (key: string) => structuredClone(store.get(key)),
      put: async (key: string, value: unknown) => void store.set(key, structuredClone(value)),
      list: async () => new Map(),
      delete: async () => 0,
      transaction: async (run: (tx: DurableObjectTransaction) => Promise<void>) =>
        run({
          put: async (key: string, value: unknown) => void store.set(key, structuredClone(value)),
          delete: async (key: string) => store.delete(key),
          setAlarm: async (at: number) => void store.set('alarm', at),
          deleteAlarm: async () => void store.delete('alarm'),
        } as unknown as DurableObjectTransaction),
    };
    const ctx = {
      storage,
      getWebSockets: (tag?: string) =>
        tag ? sockets.filter((w) => w.deserializeAttachment().userId === tag) : sockets,
    } as unknown as DurableObjectState;
    const env = {
      API: {
        async fetch(req: Request) {
          const { pathname } = new URL(req.url);
          if (pathname.startsWith('/internal/configs/')) return Response.json({ data: { config: csCfg } });
          if (pathname === '/internal/category-banks/pin') {
            pins.push((await req.json()) as Record<string, unknown>);
            return pinReply();
          }
          if (pathname === '/internal/survival/history') {
            historyCalls.push((await req.json()) as Record<string, unknown>);
            return historyReply();
          }
          if (pathname === '/internal/survival/candidates') {
            candidateCalls.push((await req.json()) as Record<string, unknown>);
            return candidateReply();
          }
          return Response.json({ data: { ok: true } });
        },
      },
      SERVICE_SIGNING_SECRET: 'test-key',
    } as RealtimeEnv;
    return {
      object: () => new RoomDO(ctx, env),
      state: () => (store.get('room') as { state: RoomState }).state,
      stored: () => store.get('room') as Record<string, unknown>,
      bankStored: () => store.get('csBank') as { matchId: string; version: number } | undefined,
      host: sockets[0]!,
      guest: sockets[1]!,
      sent,
      pins,
      candidateCalls,
      historyCalls,
      historyReply: (fn: () => Response) => {
        historyReply = fn;
      },
      candidateReply: (fn: () => Response) => {
        candidateReply = fn;
      },
      nextAlarm: () => Number(store.get('alarm')),
      pinReply: (fn: () => Response) => {
        pinReply = fn;
      },
    };
  }

  const msg = (type: string, payload: object, id = type.toLowerCase().padEnd(8, 'x')) =>
    JSON.stringify({ v: 1, type, requestId: id, payload });

  it('pins the bank at start, keeps it out of every frame, and judges after hibernation', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    try {
      const h = harness();
      await h.object().webSocketMessage(h.host, msg('START', {}));
      expect(h.pins).toEqual([
        { matchId: h.state().matchId, categoryId: 'random', playerCount: 2, releaseId: 'cs-config' },
      ]);
      expect(h.state().phase).toBe('SURVIVAL');
      expect(h.bankStored()).toMatchObject({ matchId: h.state().matchId, version: 4 });
      expect(h.stored().pendingPlan).toBeUndefined();
      expect(h.sent.some((f) => JSON.parse(f.text).type === 'CS_UPDATE')).toBe(true);
      expect(h.sent.map((f) => f.text).join('')).not.toContain('香蕉');

      vi.setSystemTime(h.state().cs!.revealUntil);
      await h.object().alarm(); // a fresh instance: the judge index is rebuilt from storage
      expect(h.state().cs!.phase).toBe('TURN');
      const turn = h.state().cs!.order[h.state().cs!.turnIndex]!;
      const ws = turn === A ? h.host : h.guest;
      await h.object().webSocketMessage(ws, msg('CS_SUBMIT', { text: '香蕉' }));
      expect(h.state().cs!.accepted.map((a) => a.canonical)).toEqual(['香蕉']);
      const other = turn === A ? h.host : h.guest;
      const before = h.sent.length;
      await h.object().webSocketMessage(other, msg('CS_SUBMIT', { text: '芒果' }));
      expect(JSON.parse(h.sent[h.sent.length - 1]!.text)).toMatchObject({ type: 'ERROR' });
      expect(h.sent.length).toBe(before + 1);

      const next = h.state().cs!.order[h.state().cs!.turnIndex]!;
      await h.object().webSocketMessage(next === A ? h.host : h.guest, msg('CS_PASS', {}));
      expect(h.state().phase).toBe('FINISHED');
    } finally {
      vi.useRealTimers();
    }
  });

  // V7 §6: a custom category uses the challenge window (the other player can accept early); a two-player game in a
  // system category is a strict duel, so an unknown answer is refused instead of opening a vote.
  it('accepts a CUSTOM_CATEGORY answer through the challenge window after hibernation', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    try {
      const h = harness('CUSTOM_CATEGORY');
      await h.object().webSocketMessage(h.host, msg('START', {}));
      expect(h.pins).toHaveLength(0);
      expect(h.state().phase).toBe('SURVIVAL');
      vi.setSystemTime(h.state().cs!.revealUntil);
      await h.object().alarm();
      const turn = h.state().cs!.order[h.state().cs!.turnIndex]!;
      await h.object().webSocketMessage(turn === A ? h.host : h.guest, msg('CS_SUBMIT', { text: '火龍果' }));
      expect(h.state().cs!.accepted).toHaveLength(0);
      const pending = h.state().cs!.pending!;
      expect(pending).not.toBeNull();
      const other = turn === A ? h.guest : h.host;
      await h.object().webSocketMessage(other, msg('CS_CHALLENGE', { pendingId: pending.pendingId, action: 'ACCEPT' }));
      expect(h.state().cs!.accepted.map((a) => a.canonical)).toEqual(['火龍果']);
      expect(h.state().cs!.pending ?? null).toBeNull();
      expect(h.state().phase).toBe('SURVIVAL');
      expect(h.state().cs!.candidateOutbox).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses an unknown SYSTEM_CONSENSUS answer in a two-player duel after hibernation', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    try {
      const h = harness('SYSTEM_CONSENSUS');
      await h.object().webSocketMessage(h.host, msg('START', {}));
      expect(h.pins).toHaveLength(1);
      vi.setSystemTime(h.state().cs!.revealUntil);
      await h.object().alarm();
      const turn = h.state().cs!.order[h.state().cs!.turnIndex]!;
      await h.object().webSocketMessage(turn === A ? h.host : h.guest, msg('CS_SUBMIT', { text: '火龍果' }));
      expect(h.state().cs!.accepted).toHaveLength(0);
      expect(h.state().cs!.activeVote).toBeNull();
      expect(h.state().cs!.pending ?? null).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not build a full answer wall for a delta-only turn', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    const full = vi.spyOn(engine, 'publicCsView');
    try {
      const h = harness('SYSTEM_CONSENSUS');
      await h.object().webSocketMessage(h.host, msg('START', {}));
      h.sent.length = 0;
      full.mockClear();
      vi.setSystemTime(h.state().cs!.revealUntil);
      await h.object().alarm();
      expect(h.sent.map(({ text }) => JSON.parse(text).type)).toEqual(['CS_DELTA', 'CS_DELTA']);
      expect(full).not.toHaveBeenCalled();
    } finally {
      full.mockRestore();
      vi.useRealTimers();
    }
  });

  it('sends the same delta and sequence to both players', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    try {
      const h = harness('SYSTEM_CONSENSUS');
      await h.object().webSocketMessage(h.host, msg('START', {}));
      h.sent.length = 0;
      vi.setSystemTime(h.state().cs!.revealUntil);
      await h.object().alarm();
      const frames = h.sent.map(({ text }) => JSON.parse(text));
      expect(frames.map((frame) => frame.type)).toEqual(['CS_DELTA', 'CS_DELTA']);
      expect(frames.map((frame) => frame.seq)).toEqual([h.state().seq, h.state().seq]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps an unacknowledged community batch and retries it with its original release', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    try {
      const h = harness('SYSTEM_CONSENSUS');
      const st = h.stored();
      st.candidateOutbox = [
        {
          id: 'batch-1',
          attempts: 0,
          batch: { kind: 'CS_CANDIDATES_FLUSH', matchId: ROOM, items: [{}] },
          participantIds: [A, B],
        },
      ];
      h.candidateReply(() => Response.json({ data: { accepted: 0, skippedDuplicates: 0, skippedIneligible: 0 } }));
      await h.object().alarm();
      expect(h.stored().candidateOutbox).toHaveLength(1);
      expect(h.candidateCalls[0]).toMatchObject({ releaseId: 'cs-config' });
      h.candidateReply(() => Response.json({ data: { accepted: 1, skippedDuplicates: 0, skippedIneligible: 0 } }));
      vi.setSystemTime(h.nextAlarm());
      await h.object().alarm();
      expect(h.candidateCalls).toHaveLength(2);
      expect(h.stored().candidateOutbox).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries completed survival history after hibernation without sending answers or nicknames', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    try {
      const h = harness();
      h.historyReply(() => Response.json({}, { status: 503 }));
      await h.object().webSocketMessage(h.host, msg('START', {}));
      vi.setSystemTime(h.state().cs!.revealUntil);
      await h.object().alarm();
      const turn = h.state().cs!.order[h.state().cs!.turnIndex]!;
      await h.object().webSocketMessage(turn === A ? h.host : h.guest, msg('CS_PASS', {}));
      expect(h.historyCalls).toHaveLength(1);
      expect(h.stored().survivalHistory).toBeDefined();
      const first = h.historyCalls[0]!;
      expect(first).toMatchObject({ matchId: h.state().matchId, endedAtMs: h.state().endedAt });
      expect(first.players).toHaveLength(2);
      expect(JSON.stringify(first)).not.toMatch(/nickname|eliminatedReason|acceptedAnswers/);
      h.historyReply(() => Response.json({ data: { status: 'RECORDED' } }));
      vi.setSystemTime(h.nextAlarm());
      await h.object().alarm();
      expect(h.historyCalls).toEqual([first, first]);
      expect(h.stored().survivalHistory).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a refused pin returns the room to the lobby; an outage keeps the request for the alarm', async () => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] });
    try {
      const refused = harness();
      refused.pinReply(() => Response.json({ error: { code: 'POOL_UNAVAILABLE', message: 'none' } }, { status: 409 }));
      await refused.object().webSocketMessage(refused.host, msg('START', {}));
      expect(refused.state().phase).toBe('LOBBY');
      expect(refused.bankStored()).toBeUndefined();

      const down = harness();
      const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      down.pinReply(() => Response.json({}, { status: 503 }));
      await down.object().webSocketMessage(down.host, msg('START', {}));
      expect(down.state().phase).toBe('WAITING');
      expect(down.stored().pendingPlan).toBeDefined();
      logs.mockRestore();
      down.pinReply(() => Response.json({ data: { categoryId: 'fruits', version: 4, bank } }));
      await down.object().alarm();
      expect(down.state().phase).toBe('SURVIVAL');
    } finally {
      vi.useRealTimers();
    }
  });
});

it('restores a scheduled AI seat from storage and only sends real lock transitions', async () => {
  const { drawRival } = await import('./rival');
  const f = roomHarness();
  const st = f.state();
  const rival = { ...drawRival(DEFAULT_CONFIG.matchmaking.rivals!, 1200, engine.seededRng('restart')), userId: A };
  Object.assign(f.stored()!, { rival });
  Object.assign(st, {
    phase: 'COUNTDOWN',
    kind: 'RANKED',
    matchId: ROOM,
    phaseEndsAt: 10000,
    expected: [B, A],
    rules: DEFAULT_CONFIG.pvp.mc,
    plan: {
      rules: DEFAULT_CONFIG.pvp.mc,
      textLimits: { maxScalars: 64, maxBytes: 256 },
      questions: [
        {
          index: 0,
          public: { questionId: ROOM, answerMode: 'MULTIPLE_CHOICE' },
          key: { answerMode: 'MULTIPLE_CHOICE', optionIds: ['a', 'b', 'c', 'd'], correctOptionId: 'a' },
        },
      ],
    },
  });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10000);
  try {
    await f.object().alarm();
    expect(f.state().phase).toBe('QUESTION');
    const at = f.alarm()!;
    expect(at).toBeGreaterThan(10000);
    expect(at).toBeLessThan(f.state().qDeadline);
    clock.mockReturnValue(at);
    await f.object().alarm();
    expect(f.state().players[A]!.answered).toBe(1);
    clock.mockReturnValue(f.state().qDeadline);
    await f.object().alarm();
    expect(f.state().phase).toBe('REVEAL');
    clock.mockReturnValue(f.state().phaseEndsAt);
    f.settlementReply({ replayed: false, result: { matchId: ROOM, status: 'COMPLETED' } });
    await f.object().alarm();
    expect(f.settlementCalls[0]).toMatchObject({ rival: { userId: A, rating: rival.rating } });
    expect(f.effects).toHaveLength(1);
    expect(f.effects[0]).toMatchObject({ changes: [{ userId: B, to: 'SETTLEMENT_PENDING' }] });
  } finally {
    clock.mockRestore();
  }
});
