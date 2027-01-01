import { schedule, rivalTick, type Rival, type RivalState } from './rival';
/**
 * Room / match Durable Object (plan §06). One instance per room (friend room) or per ranked match.
 * - WebSocket Hibernation API: sockets survive DO eviction; state lives in DO storage.
 * - All game rules live in room-core.ts (pure); this class persists state, fans out messages, runs effects
 *   (signed API calls) and keeps a single alarm at nextAlarm().
 * - Order of every transition (KI-REV-03): compute → assign sequence numbers → save state, pending effects and the
 *   next alarm in one transaction → send to sockets → run effects. A crash after the save preserves the state
 *   players saw, and a crash before it means nobody saw the change.
 * - Lock changes (activity-lock state machine on the API) are kept in a durable outbox and flushed in order; the
 *   settlement is sent only after the outbox is empty, so it can complete the locks it ends.
 * - Settlement is retried from the alarm until the API acknowledges it (idempotent by match_id + summary hash).
 * - Friend-room shared entry (Owner policy P3): reservations and releases go through a second durable outbox, in
 *   order, keyed by the reservation id this DO generates, so a retry is a replay and a refund happens once.
 * - Connection tickets are single-use (TicketGuard) and refused after the player left or was removed.
 * - An ended room (FINISHED / ABORTED) keeps its state only while it is useful: final snapshots for players who
 *   reconnect, and the retries above. PURGE_AFTER_MS after it ended, with nothing left to retry, the state is deleted
 *   and only a small tombstone (the time it ended) stays, so the room can never be opened again (DBL-04). The match
 *   result lives in the API database.
 */
import {
  canonicalJson,
  ClientMessageZ,
  RealtimeDeletionNoticeZ,
  sha256,
  ticketTag,
  WS_KEEPALIVE,
  WS_MAX_INBOUND_BYTES,
  WS_PROTOCOL_VERSION,
  type GameConfig,
  type ServerEnvelope,
} from '@ka/shared';
import {
  buildCategoryIndex,
  buildCustomCategoryIndex,
  cryptoRng,
  type CategoryBank,
  type CategoryIndex,
} from '@ka/game-engine';
import { apiCall, ApiCallError, releaseConfig, type RealtimeEnv } from './api-client';
import * as core from './room-core';
import { headerLooks } from './looks';
import { doTicketStore, MessageMeter, TicketGuard } from './ticket-guard';

interface Persisted {
  rival?: RivalState;
  state: core.RoomState;
  pendingSettlement: boolean;
  /** Room-local access fence keyed by the deleted subject; shown to neither clients nor settlement. */
  accountBlocks?: Record<string, string>;
  lockOutbox?: (core.LockChange & { eventId?: string })[];
  /** shared-entry reservations and releases for the API, sent in order (a release always follows its reserve) */
  entryOutbox?: (EntryEffect & { id: string })[];
  pendingPlan?: Extract<core.Effect, { kind: 'REQUEST_PLAN' }>;
  pendingRoomStatus?: Extract<core.Effect, { kind: 'ROOM_STATUS' }>['status'];
  /** Durable persistent candidate outbox for Category Survival V2 (A7/A8); acknowledged after API persistence. */
  candidateOutbox?: {
    id: string;
    batch: Extract<core.Effect, { kind: 'CS_CANDIDATES_FLUSH' }>;
    attempts: number;
    nextAttemptAt?: number;
    participantIds?: string[];
  }[];
  survivalHistory?: { attempts: number; nextAttemptAt?: number };
  retryAt?: number;
  /** when the room reached FINISHED or ABORTED */
  terminalAt?: number;
}

type EntryEffect = Extract<core.Effect, { kind: 'ENTRY_RESERVE' | 'ENTRY_RELEASE' }>;

interface Attachment {
  userId: string;
  connectionId?: string;
}

interface Frame {
  to: string;
  text: string;
}

const RETRY_MS = 5_000;
const LOCK_BATCH_SIZE = 50;
const MAX_CANDIDATE_RETRY_MS = 3_600_000;
/** How long an ended room keeps its state for reconnects and late retries before it is deleted. */
export const PURGE_AFTER_MS = 24 * 3_600_000;
const TOMBSTONE = 'purged';
/** Category Survival: the bank pinned for this room's game (never sent to clients; kept out of the room state). */
const CS_BANK = 'csBank';

interface PinnedBank {
  matchId: string;
  categoryId: string;
  version: number;
  bank: CategoryBank;
}
const terminal = (s: core.RoomState) => s.phase === 'FINISHED' || s.phase === 'ABORTED';

export class RoomDO implements DurableObject {
  private data: Persisted | null = null;
  private readonly guard: TicketGuard;
  private readonly meter = new MessageMeter();
  private queue: Promise<unknown> = Promise.resolve();
  private flushingEntries = false;
  /** judge index for the pinned Category Survival bank, rebuilt from storage after hibernation */
  private csIndex: { matchId: string; index: CategoryIndex } | null = null;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RealtimeEnv,
  ) {
    this.guard = new TicketGuard(doTicketStore(ctx.storage));
    // absent in the unit tests, which run on Node
    if (typeof WebSocketRequestResponsePair !== 'undefined')
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(WS_KEEPALIVE.ask, WS_KEEPALIVE.answer));
  }

  private async load(): Promise<Persisted | null> {
    if (!this.data) this.data = (await this.ctx.storage.get<Persisted>('room')) ?? null;
    return this.data;
  }

  /** A network await can interleave Durable Object events. Keep state and effect acknowledgments in order. */
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.queue.then(action);
    this.queue = next.catch(() => undefined);
    return next;
  }

  fetch(req: Request): Promise<Response> {
    return this.serial(() => this.handleRequest(req));
  }

  private async handleRequest(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      if (await this.load()) return Response.json({ ok: true, existing: true });
      if (await this.ctx.storage.get<number>(TOMBSTONE))
        return Response.json({ ok: true, existing: true, closed: true });
      const input = (await req.json()) as {
        roomId: string;
        code: string | null;
        kind: 'ROOM' | 'RANKED';
        hostUserId: string | null;
        settings: core.RoomSettings;
        releaseId: string;
        configHash: string;
        seasonId?: string | null;
        expected?: string[];
        rival?: Rival;
        expectedLocks?: Record<string, string>;
        matchId?: string | null;
      };
      const cfg = await releaseConfig(this.env, input.releaseId);
      let state = core.createRoomState({ ...input, hostId: input.hostUserId, now: Date.now(), cfg });
      const rival = input.kind === 'RANKED' ? input.rival : undefined;
      if (rival)
        state = core.join(
          cfg,
          state,
          {
            userId: rival.userId,
            nickname: rival.nickname,
            ...(cfg.flags.opponentCosmetics ? { looks: rival.looks } : {}),
          },
          Date.now(),
        ).state;
      await this.save(cfg, { state, ...(rival ? { rival } : {}), pendingSettlement: false, lockOutbox: [] });
      return Response.json({ ok: true });
    }
    // Only the signed Worker route forwards deletion notices.
    if (url.pathname === '/account-revoked' && req.method === 'POST') return this.revokeAccount(req);
    if (url.pathname === '/member' && req.method === 'POST') {
      const { userId } = (await req.json()) as { userId: string };
      const data = await this.load();
      const member = !!data && !this.accountBlocked(data, userId) && core.canRenewTicket(data.state, userId);
      return Response.json({ member, answerMode: member ? data!.state.settings.answerMode : null });
    }
    if (url.pathname === '/leave' && req.method === 'POST') {
      // REST leave (app without an open socket): same transition as a LEAVE message
      const { userId, lockId } = (await req.json()) as { userId: string; lockId?: string };
      const data = await this.load();
      if (!data) return Response.json({ phase: null, member: false });
      if (this.accountBlocked(data, userId)) return Response.json({ phase: data.state.phase, member: false });
      const p = data.state.players[userId];
      const wasMember = !!p && !p.left && (!p.lockId || !lockId || p.lockId === lockId);
      await this.apply((cfg, s) => core.leave(cfg, s, userId, Date.now(), lockId));
      if (wasMember) for (const ws of this.ctx.getWebSockets(userId)) ws.close(1000, 'left');
      return Response.json({ phase: this.data!.state.phase, member: wasMember });
    }
    if (url.pathname === '/settings' && req.method === 'POST') {
      const { userId, settings } = (await req.json()) as { userId: string; settings: core.RoomSettings };
      const data = await this.load();
      if (!data || this.accountBlocked(data, userId))
        return Response.json({ code: 'ROOM_NOT_FOUND', message: 'room not found' }, { status: 409 });
      const previous = data.state.settings;
      try {
        await this.apply((_cfg, s) => core.changeSettings(s, userId, settings));
      } catch (e) {
        if (!(e instanceof core.RoomError)) throw e;
        return Response.json({ code: e.code, message: e.message }, { status: 409 });
      }
      return Response.json({ previous });
    }
    if (url.pathname === '/abort' && req.method === 'POST') {
      const data = await this.load();
      if (data) await this.apply((_cfg, s) => core.abortUnstarted(s, Date.now()));
      return Response.json({ phase: this.data?.state.phase ?? null });
    }
    if (url.pathname === '/ws') return this.upgrade(req);
    return new Response('not found', { status: 404 });
  }

  private accountBlocked(data: Persisted, userId: string): boolean {
    return Object.hasOwn(data.accountBlocks ?? {}, userId);
  }

  private closeBlockedSocket(ws: WebSocket): boolean {
    try {
      if (ws.readyState === 2 || ws.readyState === 3) return true; // CLOSING or CLOSED
      ws.close(4003, 'account access revoked');
      return true;
    } catch {
      return false;
    }
  }

  private async revokeAccount(req: Request): Promise<Response> {
    const input = RealtimeDeletionNoticeZ.safeParse(await req.json().catch(() => null));
    if (!input.success || input.data.kind !== 'ROOM')
      return Response.json({ status: 'INVALID_NOTICE' }, { status: 400 });
    const { ref: roomId, userId, lockId } = input.data;
    const data = await this.load();
    const currentLock = data?.state.players[userId]?.lockId ?? data?.state.expectedLocks?.[userId];
    const priorLock = data?.accountBlocks?.[userId];
    if (!data || data.state.roomId !== roomId || (priorLock ?? currentLock) !== lockId) {
      return Response.json({ status: 'NOT_MATCHED' });
    }
    if (!priorLock) {
      const cfg = await releaseConfig(this.env, data.state.releaseId);
      await this.save(cfg, { ...data, accountBlocks: { ...data.accountBlocks, [userId]: lockId } });
    }
    let closed = true;
    for (const ws of this.ctx.getWebSockets(userId)) {
      const attachment = ws.deserializeAttachment() as Attachment | null;
      if (attachment?.userId === userId && !this.closeBlockedSocket(ws)) closed = false;
    }
    // This is not a gameplay leave or disconnect. The caller must retry without affecting settlement.
    return closed
      ? Response.json({ ...input.data, status: 'REVOKED' })
      : Response.json({ status: 'RETRY_CLOSE' }, { status: 503 });
  }

  private async upgrade(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const now = Date.now();
    const userId = req.headers.get('X-KA-User');
    const encodedNickname = req.headers.get('X-KA-Nickname');
    const nickname = encodedNickname ? (JSON.parse(decodeURIComponent(encodedNickname)) as string) : 'player';
    const looks = headerLooks(req.headers.get('X-KA-Looks'));
    const jti = req.headers.get('X-KA-Jti');
    const iat = Number(req.headers.get('X-KA-Iat'));
    const exp = Number(req.headers.get('X-KA-Exp'));
    const sessionId = req.headers.get('X-KA-Sid');
    const lockId = req.headers.get('X-KA-Lid');
    if (!userId || !jti || !sessionId || !lockId || !Number.isFinite(iat) || !Number.isFinite(exp))
      return new Response('invalid ticket', { status: 401 });
    if (!this.guard.allowAttempt(userId, now)) return new Response('too many connection attempts', { status: 429 });
    const data = await this.load();
    if (!data) return new Response('room not found', { status: 404 });
    if (this.accountBlocked(data, userId) || core.ticketRevoked(data.state, userId, iat, lockId))
      return new Response('ticket revoked', { status: 403 });
    if (!(await this.guard.consume(jti, exp, Date.now()))) {
      console.warn(JSON.stringify({ level: 'warn', msg: 'ticket replay refused', ticket: ticketTag(jti) }));
      return new Response('ticket already used', { status: 401 });
    }
    try {
      await apiCall(this.env, 'POST', '/internal/activity-locks/validate', {
        userId,
        lockId,
        sessionId,
        refId: data.state.roomId,
        answerMode: data.state.settings.answerMode,
      });
    } catch (e) {
      if (e instanceof ApiCallError && (e.status === 401 || e.status === 403 || e.status === 409))
        return new Response('ticket revoked', { status: 403 });
      return new Response('ticket validation unavailable', { status: 503 });
    }
    if (exp < Date.now()) return new Response('expired ticket', { status: 401 });

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    try {
      await this.apply(
        (cfg, s) => core.join(cfg, s, { userId, nickname, looks, lockId, sessionId, connectionId: jti }, Date.now()),
        () => {
          for (const old of this.ctx.getWebSockets(userId)) old.close(4000, 'replaced by a new connection');
          this.ctx.acceptWebSocket(server, [userId]);
          server.serializeAttachment({
            userId,
            connectionId: jti,
          } satisfies Attachment);
        },
      );
    } catch (e) {
      if (!(e instanceof core.RoomError)) throw e;
      // refused (room closed or full, match started, not a participant): say why, then close for good (4003)
      this.ctx.acceptWebSocket(server);
      this.sendError(server, e.code, e.message);
      server.close(4003, 'join refused');
    }
    const proto = (req.headers.get('Sec-WebSocket-Protocol') ?? '').includes('ka.v1')
      ? { 'Sec-WebSocket-Protocol': 'ka.v1' }
      : undefined;
    return new Response(null, { status: 101, webSocket: client, headers: proto });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const receivedAt = Date.now();
    // before the queue, so a flood never delays anybody's answer
    if (!this.meter.allow(ws, receivedAt)) {
      ws.close(1008, 'too many messages');
      return Promise.resolve();
    }
    return this.serial(() => this.handleMessage(ws, message, receivedAt));
  }

  private async currentUser(ws: WebSocket): Promise<string | null> {
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (!attachment) return null;
    const data = await this.load();
    if (data && this.accountBlocked(data, attachment.userId)) {
      this.closeBlockedSocket(ws);
      return null;
    }
    const p = data?.state.players[attachment.userId];
    if (!p?.connected || p.left || p.abandoned || p.connectionId !== attachment.connectionId) return null;
    return p.userId;
  }

  private async handleMessage(ws: WebSocket, message: string | ArrayBuffer, now: number): Promise<void> {
    const userId = await this.currentUser(ws);
    if (!userId) return;
    const size = typeof message === 'string' ? new TextEncoder().encode(message).length : message.byteLength;
    if (size > WS_MAX_INBOUND_BYTES) return this.sendError(ws, 'VALIDATION_FAILED', 'message too large');
    if (message === WS_KEEPALIVE.ask) return ws.send(WS_KEEPALIVE.answer);
    let parsed;
    try {
      parsed = ClientMessageZ.safeParse(
        JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message)),
      );
    } catch {
      return this.sendError(ws, 'VALIDATION_FAILED', 'invalid JSON');
    }
    if (!parsed.success) return this.sendError(ws, 'VALIDATION_FAILED', 'invalid message');
    const msg = parsed.data;
    try {
      switch (msg.type) {
        case 'PING':
          ws.send(JSON.stringify(this.envelope('PONG', { clientTime: msg.payload.clientTime }, msg.requestId)));
          return;
        case 'JOIN':
        case 'RESUME': {
          const data = await this.load();
          if (data)
            ws.send(JSON.stringify(this.envelope('SNAPSHOT', core.snapshotFor(data.state, userId), msg.requestId)));
          return;
        }
        case 'READY':
          return await this.apply((_cfg, s) => core.setReady(s, userId, msg.payload.ready));
        case 'ENTRY_CLAIM':
          return await this.apply((_cfg, s) => core.claimEntry(s, userId, msg.payload.quoteId, crypto.randomUUID()));
        case 'START':
          return await this.apply((cfg, s) => core.start(cfg, s, userId, crypto.randomUUID(), now));
        case 'ANSWER':
          return await this.apply((cfg, s) => core.answer(cfg, s, userId, msg, now));
        case 'EMOTE':
          return await this.apply((cfg, s) => core.emote(cfg, s, userId, msg.payload.emoteId, now));
        case 'CS_SUBMIT': {
          const index = await this.survivalIndex();
          if (!index) return this.sendError(ws, 'INVALID_STATE', 'no game is running', msg.requestId);
          return await this.apply((cfg, s) => core.survivalSubmit(cfg, s, userId, msg.payload.text, index, now));
        }
        case 'CS_PASS':
          return await this.apply((cfg, s) => core.survivalPass(cfg, s, userId, now));
        case 'CS_VOTE':
          return await this.apply((cfg, s) =>
            core.survivalVote(cfg, s, userId, msg.payload.voteId, msg.payload.choice, now),
          );
        case 'CS_CHALLENGE':
          return await this.apply((cfg, s) =>
            core.survivalChallenge(cfg, s, userId, msg.payload.pendingId, msg.payload.action === 'CHALLENGE', now),
          );
        case 'CS_TOPIC_VOTE':
          return await this.apply((cfg, s) => core.survivalTopicVote(cfg, s, userId, msg.payload.categoryId, now));
        case 'DUEL_ANSWER':
          return await this.apply((_cfg, s) => core.duelAnswer(s, userId, msg, now));
        case 'DUEL_SKIP':
          return await this.apply((_cfg, s) => core.duelSkip(s, userId, msg, now));
        case 'DUEL_PICK_TOPIC':
          return await this.apply((cfg, s) => core.pickDuelTopic(cfg, s, userId, msg.payload.topicId, now));
        case 'CS_REMATCH':
          return this.sendError(ws, 'INVALID_STATE', 'rematch creates a fresh room via API', msg.requestId);
        case 'ROOM_NEXT':
          return await this.apply((_cfg, s) => core.announceNextRoom(s, userId, msg.payload.code, msg.payload.roomId));
        case 'LEAVE':
          await this.apply((cfg, s) => core.leave(cfg, s, userId, now));
          ws.close(1000, 'left');
          return;
      }
    } catch (e) {
      if (e instanceof core.RoomError) return this.sendError(ws, e.code, e.message, msg.requestId);
      throw e;
    }
  }

  webSocketClose(ws: WebSocket): Promise<void> {
    const now = Date.now();
    return this.serial(async () => {
      const userId = await this.currentUser(ws);
      if (!userId) return;
      await this.apply((_cfg, s) => core.disconnect(s, userId, now));
    });
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  alarm(): Promise<void> {
    return this.serial(async () => {
      await this.apply((cfg, s) => rivalTick(cfg, s, this.data?.rival, Date.now()), undefined, true);
      const d = this.data;
      if (d && terminal(d.state)) {
        await this.guard.prune(Date.now());
        if (!retriesPending(d) && d.terminalAt !== undefined && Date.now() >= d.terminalAt + PURGE_AFTER_MS)
          await this.purge(d.terminalAt);
      }
    });
  }

  /** Deletes an ended room's state; the tombstone keeps /init from opening it again. */
  private async purge(terminalAt: number) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, 'room closed');
      } catch {
        /* already closing */
      }
    }
    await this.ctx.storage.transaction(async (tx) => {
      await tx.delete('room');
      await tx.delete(CS_BANK);
      await tx.put(TOMBSTONE, terminalAt);
      await tx.deleteAlarm();
    });
    this.data = null;
    this.csIndex = null;
    await this.guard.prune(Date.now());
  }

  // ------------------------------------------------------------------ internals

  private envelope(
    type: ServerEnvelope['type'],
    payload: unknown,
    requestId?: string,
    s = this.data?.state ?? null,
  ): ServerEnvelope {
    return {
      v: WS_PROTOCOL_VERSION as 1,
      type,
      matchId: s ? (s.matchId ?? s.roomId) : '',
      seq: core.envelopeSeq(s, type),
      requestId,
      serverTime: Date.now(),
      payload:
        this.data?.rival && (type === 'LOBBY' || type === 'SNAPSHOT' || type === 'MATCH_START')
          ? { ...(payload as object), computerOpponent: true }
          : payload,
    };
  }

  private sendError(ws: WebSocket, code: string, message: string, requestId?: string) {
    ws.send(JSON.stringify(this.envelope('ERROR', { code, message }, requestId)));
  }

  private async apply(
    fn: (cfg: GameConfig, s: core.RoomState) => core.Step,
    onCommit?: () => void,
    fromAlarm = false,
  ): Promise<void> {
    const data = await this.load();
    if (!data) return;
    const cfg = await releaseConfig(this.env, data.state.releaseId);
    const r = fn(cfg, data.state);
    if (!fromAlarm && r.state === data.state && r.out.length === 0 && r.effects.length === 0) return;
    const next: Persisted = { ...data, state: { ...r.state } };
    if (
      fromAlarm &&
      next.rival?.move?.key.startsWith('reveal') &&
      next.rival.move.at <= Date.now() &&
      next.state.phase === 'REVEAL'
    ) {
      next.rival = { ...next.rival, move: { ...next.rival.move, value: null, at: next.state.phaseEndsAt } };
    }
    const lockChanges = r.effects
      .flatMap((e) => (e.kind === 'LOCKS' ? e.changes : []))
      .filter((c) => c.userId !== data.rival?.userId)
      .map((change) => ({ ...change, eventId: crypto.randomUUID() }));
    if (lockChanges.length) next.lockOutbox = [...(next.lockOutbox ?? []), ...lockChanges];
    const entryEffects = r.effects
      .filter((e): e is EntryEffect => e.kind === 'ENTRY_RESERVE' || e.kind === 'ENTRY_RELEASE')
      .map((e) => ({ ...e, id: crypto.randomUUID() }));
    if (entryEffects.length) next.entryOutbox = [...(next.entryOutbox ?? []), ...entryEffects];
    if (r.effects.some((e) => e.kind === 'SETTLE')) next.pendingSettlement = true;
    const saveSurvivalHistory =
      data.state.phase !== 'FINISHED' && next.state.phase === 'FINISHED' && next.state.cs?.phase === 'SETTLED';
    if (saveSurvivalHistory) next.survivalHistory = { attempts: 0 };
    next.pendingPlan =
      next.state.phase === 'WAITING'
        ? (r.effects.find((e) => e.kind === 'REQUEST_PLAN') ?? next.pendingPlan)
        : undefined;
    const csFlush = r.effects.filter(
      (e): e is Extract<core.Effect, { kind: 'CS_CANDIDATES_FLUSH' }> => e.kind === 'CS_CANDIDATES_FLUSH',
    );
    if (csFlush.length) {
      const participantIds = (next.state.cs?.players.map((p) => p.id) ?? Object.keys(next.state.players)).sort();
      const wrapped = csFlush.flatMap((batch) => {
        const chunks = [];
        for (let i = 0; i < batch.items.length; i += 100) {
          chunks.push({
            id: crypto.randomUUID(),
            batch: { ...batch, items: batch.items.slice(i, i + 100) },
            attempts: 0,
            participantIds,
          });
        }
        return chunks;
      });
      next.candidateOutbox = [...(next.candidateOutbox ?? []), ...wrapped];
    }
    const status = r.effects.find((e) => e.kind === 'ROOM_STATUS');
    if (status && next.state.kind === 'ROOM') next.pendingRoomStatus = status.status;
    if (fromAlarm) next.retryAt = undefined;
    const frames = r.out.map((o): Frame => {
      const envelope = this.envelope(o.type, o.payload, o.requestId, next.state);
      return {
        to: o.to,
        text: JSON.stringify(envelope),
      };
    });
    await this.save(cfg, next);
    onCommit?.();
    this.send(frames);
    for (const e of r.effects)
      if (e.kind === 'CLOSE_SOCKET') for (const ws of this.ctx.getWebSockets(e.userId)) ws.close(4001, e.reason);
    if (
      fromAlarm ||
      status ||
      lockChanges.length ||
      r.effects.some((e) => e.kind === 'SETTLE' || e.kind === 'REQUEST_PLAN')
    ) {
      await this.flushLocks(cfg);
      if (this.data!.pendingRoomStatus) await this.syncRoomStatus(cfg);
    }
    if (fromAlarm || entryEffects.length) await this.flushEntries(cfg);
    if (fromAlarm || csFlush.length) await this.flushCandidates(cfg);
    if (fromAlarm || saveSurvivalHistory) await this.flushSurvivalHistory(cfg);
    if (
      fromAlarm ||
      status ||
      lockChanges.length ||
      r.effects.some((e) => e.kind === 'SETTLE' || e.kind === 'REQUEST_PLAN')
    ) {
      if (this.data!.pendingSettlement) await this.settle(cfg);
      if (this.data!.pendingPlan) await this.requestPlan(this.data!.pendingPlan);
    }
  }

  private send(frames: Frame[]) {
    for (const f of frames) {
      const targets = f.to === 'all' ? this.ctx.getWebSockets() : this.ctx.getWebSockets(f.to);
      for (const ws of targets) {
        try {
          const attachment = ws.deserializeAttachment() as Attachment | null;
          const data = this.data;
          if (!attachment || !data) continue;
          if (this.accountBlocked(data, attachment.userId)) {
            this.closeBlockedSocket(ws);
            continue;
          }
          const p = data.state.players[attachment.userId];
          if (!p || p.connectionId !== attachment.connectionId) continue;
          ws.send(f.text);
        } catch {
          /* socket closing; client will RESUME */
        }
      }
    }
  }

  private async save(cfg: GameConfig, data: Persisted) {
    const retries = retriesPending(data);
    const retryAt = retries ? (data.retryAt ?? Date.now() + RETRY_MS) : undefined;
    const terminalAt = terminal(data.state) ? (data.terminalAt ?? Date.now()) : undefined;
    const next = { ...data, retryAt, terminalAt };
    if (data.rival) next.rival = { ...data.rival, move: schedule(next.state, data.rival, Date.now(), cryptoRng()) };
    const time = core.nextAlarm(cfg, next.state);
    // an ended room with nothing to retry wakes once more, to delete its state
    const purgeAt = terminalAt !== undefined && !retries ? terminalAt + PURGE_AFTER_MS : undefined;
    const candidate = next.candidateOutbox?.[0];
    const candidateAt = candidate ? (candidate.nextAttemptAt ?? Date.now() + RETRY_MS) : undefined;
    // An unrelated pending retry suppresses purgeAt, but must not postpone the candidate privacy deadline.
    const candidateDeadline = candidate && terminalAt !== undefined ? terminalAt + PURGE_AFTER_MS : undefined;
    const historyAt = next.survivalHistory ? (next.survivalHistory.nextAttemptAt ?? Date.now() + RETRY_MS) : undefined;
    const alarm = Math.min(
      time ?? Infinity,
      next.rival?.move?.at ?? Infinity,
      retryAt ?? Infinity,
      purgeAt ?? Infinity,
      candidateAt ?? Infinity,
      candidateDeadline ?? Infinity,
      historyAt ?? Infinity,
    );
    await this.ctx.storage.transaction(async (tx) => {
      await tx.put('room', next);
      if (Number.isFinite(alarm)) await tx.setAlarm(alarm);
      else await tx.deleteAlarm();
    });
    this.data = next;
  }

  private async syncRoomStatus(cfg: GameConfig) {
    const d = this.data!;
    try {
      await apiCall(this.env, 'POST', `/internal/rooms/${d.state.roomId}/status`, {
        status: d.pendingRoomStatus,
        ...(d.state.hostId ? { hostId: d.state.hostId } : {}),
      });
    } catch (err) {
      console.error(
        JSON.stringify({ level: 'error', msg: 'room status sync failed', message: (err as Error).message }),
      );
      return;
    }
    await this.save(cfg, { ...d, pendingRoomStatus: undefined });
  }

  /** The judge index for the running survival game (null when the room has no pinned bank for its match). */
  private async survivalIndex(): Promise<CategoryIndex | null> {
    const data = await this.load();
    const matchId = data?.state.matchId;
    if (!data?.state.cs || !matchId) return null;
    if (this.csIndex?.matchId === matchId) return this.csIndex.index;
    if (data.state.cs.settings.validationMode === 'CUSTOM_CATEGORY') return buildCustomCategoryIndex();
    const pinned = await this.ctx.storage.get<PinnedBank>(CS_BANK);
    if (!pinned || pinned.matchId !== matchId) return null;
    this.csIndex = { matchId, index: buildCategoryIndex(pinned.bank) };
    return this.csIndex.index;
  }

  /**
   * Category Survival start: the API pins one published bank (or picks one for "random") for the players present.
   * The bank stays in this DO's storage; clients only ever see the public view. A refusal (4xx) refunds the entry
   * and returns the room to the lobby, as a failed quiz plan does; anything else is retried from the alarm.
   */
  private async requestSurvivalBank(request: NonNullable<Persisted['pendingPlan']>) {
    const s = this.data!.state;
    if (s.settings.survival?.validationMode === 'CUSTOM_CATEGORY') {
      await this.apply((cfg, st) =>
        cfg.flags.csCustomCategories
          ? core.survivalLoaded(cfg, st, request.matchId, buildCustomCategoryIndex(), Date.now(), cryptoRng())
          : core.planFailed(st, 'custom categories disabled', Date.now()),
      );
      return;
    }
    let pinned: Omit<PinnedBank, 'matchId'>;
    let index: CategoryIndex;
    try {
      pinned = await apiCall<Omit<PinnedBank, 'matchId'>>(this.env, 'POST', '/internal/category-banks/pin', {
        matchId: request.matchId,
        categoryId: s.settings.survival!.categoryId,
        playerCount: request.userIds.length,
        releaseId: s.releaseId,
      });
      index = buildCategoryIndex(pinned.bank);
    } catch (err) {
      if (err instanceof ApiCallError && err.status >= 400 && err.status < 500 && err.status !== 429)
        await this.apply((_cfg, st) => core.planFailed(st, err.message, Date.now()));
      else
        console.error(
          JSON.stringify({ level: 'error', msg: 'category bank request failed', matchId: request.matchId }),
        );
      return;
    }
    await this.ctx.storage.put<PinnedBank>(CS_BANK, { ...pinned, matchId: request.matchId });
    this.csIndex = { matchId: request.matchId, index };
    await this.apply((cfg, st) => core.survivalLoaded(cfg, st, request.matchId, index, Date.now(), cryptoRng()));
  }

  /** Ranked 極限攻防: the topics players may pick; the plan is requested once both picked or the pick closed. */
  private async requestDuelTopics(request: NonNullable<Persisted['pendingPlan']>) {
    const s = this.data!.state;
    if (s.topicPick || s.matchId !== request.matchId) return;
    let topics: core.DuelTopicOption[];
    try {
      ({ topics } = await apiCall<{ topics: core.DuelTopicOption[] }>(this.env, 'POST', '/internal/duel-topics', {
        releaseId: s.releaseId,
      }));
    } catch (err) {
      if (err instanceof ApiCallError && err.status >= 400 && err.status < 500 && err.status !== 429)
        await this.apply((_cfg, st) => core.planFailed(st, err.message, Date.now()));
      else
        console.error(JSON.stringify({ level: 'error', msg: 'duel topics request failed', matchId: request.matchId }));
      return;
    }
    await this.apply((cfg, st) => core.duelTopicsLoaded(cfg, st, topics, Date.now()));
  }

  private async requestPlan(request: NonNullable<Persisted['pendingPlan']>) {
    const s = this.data!.state;
    if (core.isSurvival(s)) return this.requestSurvivalBank(request);
    if (request.stage === 'TOPICS') return this.requestDuelTopics(request);
    let plan: core.MatchPlan;
    try {
      plan = await apiCall<core.MatchPlan>(this.env, 'POST', '/internal/match-plans', {
        matchId: request.matchId,
        kind: s.kind,
        answerMode: s.settings.answerMode,
        userIds: request.userIds,
        ...(this.data!.rival
          ? {
              rival: {
                userId: this.data!.rival.userId,
                rating: this.data!.rival.rating,
                ...(this.data!.rival.rankedConsent === true ? { rankedConsent: true } : {}),
              },
            }
          : {}),
        releaseId: s.releaseId,
        // 極限攻防 plans use config.quizDuel for their size and difficulty mix (the API decides the count)
        ...(core.isDuel(s) ? { mode: 'QUIZ_DUEL' } : {}),
        ...(request.topicPicks ? { topicPicks: request.topicPicks } : {}),
        ...(s.kind === 'ROOM' && !core.isDuel(s)
          ? {
              questionCount: s.settings.questionCount,
              topicIds: s.settings.topicIds,
              difficulty: s.settings.difficulty,
              timeLimitMs: s.settings.timeLimitMs,
            }
          : s.kind === 'ROOM'
            ? { topicIds: s.settings.topicIds }
            : {}),
      });
    } catch (err) {
      if (err instanceof ApiCallError && err.status >= 400 && err.status < 500 && err.status !== 429)
        await this.apply((_cfg, st) => core.planFailed(st, err.message, Date.now()));
      else console.error(JSON.stringify({ level: 'error', msg: 'plan request failed', matchId: request.matchId }));
      return;
    }
    await this.apply((cfg, st) => core.planLoaded(cfg, st, plan, Date.now(), cryptoRng()));
  }

  /** Send pending lock changes in order; keep them for the alarm retry if the API is unreachable. */
  private async flushLocks(cfg: GameConfig) {
    let d = this.data!;
    const outbox = d.lockOutbox ?? [];
    if (outbox.length === 0) return;
    if (outbox.some((e) => !e.eventId)) {
      d = { ...d, lockOutbox: outbox.map((e) => ({ ...e, eventId: e.eventId ?? crypto.randomUUID() })) };
      await this.save(cfg, d);
    }
    const batch = d.lockOutbox!.slice(0, LOCK_BATCH_SIZE);
    try {
      await apiCall(this.env, 'POST', '/internal/activity-locks/transitions', { changes: batch });
    } catch (err) {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'lock flush failed',
          pending: batch.length,
          message: (err as Error).message,
        }),
      );
      return;
    }
    await this.save(cfg, { ...d, lockOutbox: d.lockOutbox!.slice(batch.length) });
  }

  /**
   * Sends shared-entry reservations and releases in order. A refused reservation (4xx) reopens the entry; a refused
   * release is logged and dropped (nothing more can be done from here). Network or 5xx errors stop the flush, and the
   * alarm retries; the API treats a repeated reservation id as a replay, so nothing is charged or refunded twice.
   */
  private async flushEntries(cfg: GameConfig) {
    if (this.flushingEntries) return;
    this.flushingEntries = true;
    try {
      for (;;) {
        const item = this.data?.entryOutbox?.[0];
        if (!item) return;
        let refused: ApiCallError | null = null;
        try {
          if (item.kind === 'ENTRY_RESERVE')
            await apiCall(this.env, 'POST', '/internal/room-entries/reserve', {
              roomId: this.data!.state.roomId,
              userId: item.userId,
              quoteId: item.quoteId,
              reservationId: item.reservationId,
            });
          else
            await apiCall(this.env, 'POST', '/internal/room-entries/release', {
              userId: item.userId,
              reservationId: item.reservationId,
              reason: item.reason,
            });
        } catch (err) {
          if (err instanceof ApiCallError && err.status >= 400 && err.status < 500 && err.status !== 429) refused = err;
          else {
            console.error(
              JSON.stringify({ level: 'error', msg: 'room entry call failed', kind: item.kind, message: String(err) }),
            );
            return;
          }
        }
        if (item.kind === 'ENTRY_RESERVE')
          await this.apply((_c, st) =>
            refused
              ? core.entryRejected(st, item.reservationId, refused.code ?? 'ENTRY_REFUSED', refused.message)
              : core.entryReserved(st, item.reservationId),
          );
        else if (refused)
          console.error(
            JSON.stringify({ level: 'error', msg: 'room entry release refused', code: refused.code, id: item.id }),
          );
        const d = this.data!;
        await this.save(cfg, { ...d, entryOutbox: (d.entryOutbox ?? []).filter((e) => e.id !== item.id) });
      }
    } finally {
      this.flushingEntries = false;
    }
  }

  private async settle(cfg: GameConfig) {
    const data = this.data!;
    const st = data.state;
    if (!st.plan || !st.rules) {
      await this.save(cfg, { ...data, pendingSettlement: false });
      return;
    }
    if ((data.lockOutbox?.length ?? 0) > 0) return; // the alarm retries once the lock changes are through
    const body = {
      ...core.settlementPayload(st),
      ...(data.rival
        ? {
            rival: {
              userId: data.rival.userId,
              rating: data.rival.rating,
              ...(st.duel
                ? { ownerShown: st.duel.stats[st.expected.find((id) => id !== data.rival!.userId)!]!.shown }
                : {}),
            },
          }
        : {}),
      rulesetHash: await sha256(canonicalJson(st.rules)),
    };
    const summaryHash = await sha256(canonicalJson(body));
    try {
      const ack = await apiCall<{
        replayed?: unknown;
        result?: { matchId?: unknown; status?: unknown };
      } | null>(this.env, 'POST', '/internal/settlements', { ...body, summaryHash });
      if (
        typeof ack?.replayed !== 'boolean' ||
        ack.result?.matchId !== body.matchId ||
        ack.result.status !== body.status
      )
        throw new Error('settlement acknowledgement did not identify the submitted match and status');
    } catch (err) {
      // retried by the alarm; a CONFLICT means a different summary was already accepted → stop retrying
      if (err instanceof ApiCallError && (err.code === 'CONFLICT' || err.code === 'VALIDATION_FAILED')) {
        await this.save(cfg, { ...data, pendingSettlement: false });
      }
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'settlement failed',
          matchId: st.matchId,
          message: (err as Error).message,
        }),
      );
      return;
    }
    await this.save(cfg, { ...data, pendingSettlement: false });
  }
  /** Send only the numeric terminal result, not the game's answer wall or display names. */
  private async flushSurvivalHistory(cfg: GameConfig) {
    const d = this.data!;
    const pending = d.survivalHistory;
    if (!pending || !d.state.cs || !d.state.matchId || d.state.endedAt === null) return;
    const now = Date.now();
    if (d.terminalAt !== undefined && now >= d.terminalAt + PURGE_AFTER_MS) {
      console.error(
        JSON.stringify({ level: 'error', msg: 'survival history delivery expired', matchId: d.state.matchId }),
      );
      await this.save(cfg, { ...d, survivalHistory: undefined });
      return;
    }
    if ((pending.nextAttemptAt ?? 0) > now) return;
    try {
      const ack = await apiCall<{ status: string }>(this.env, 'POST', '/internal/survival/history', {
        matchId: d.state.matchId,
        endedAtMs: d.state.endedAt,
        players: core.survivalStandings(d.state).map(({ userId, rank, won, abandoned, accepted }) => ({
          userId,
          rank,
          won,
          abandoned,
          accepted,
        })),
      });
      if (!['RECORDED', 'SCHEMA_PENDING', 'OUTSIDE_WINDOW'].includes(ack?.status))
        throw new Error('survival history acknowledgement missing');
    } catch {
      const attempts = pending.attempts + 1;
      const delay = Math.min(MAX_CANDIDATE_RETRY_MS, RETRY_MS * 2 ** Math.min(10, attempts - 1));
      console.warn(
        JSON.stringify({
          level: 'warn',
          msg: 'survival history delivery will retry',
          matchId: d.state.matchId,
          attempts,
        }),
      );
      await this.save(cfg, { ...d, survivalHistory: { attempts, nextAttemptAt: now + delay } });
      return;
    }
    await this.save(cfg, { ...d, survivalHistory: undefined });
  }

  /** Retry candidate delivery independently until the room's existing privacy retention deadline. */
  private async flushCandidates(cfg: GameConfig) {
    while ((this.data?.candidateOutbox?.length ?? 0) > 0) {
      const d = this.data!;
      const item = d.candidateOutbox![0]!;
      const now = Date.now();
      if (d.terminalAt !== undefined && now >= d.terminalAt + PURGE_AFTER_MS) {
        console.error(
          JSON.stringify({ level: 'error', msg: 'survival candidates expired', matchId: item.batch.matchId }),
        );
        await this.save(cfg, { ...d, candidateOutbox: [] });
        return;
      }
      if ((item.nextAttemptAt ?? 0) > now) return;
      const participantIds = item.participantIds ?? Object.keys(d.state.players).sort();
      const groupHash = await sha256(participantIds.join(',') || d.state.roomId);
      const accountHashes = await Promise.all(participantIds.map((uid) => sha256(`cs-acct:${uid}`)));
      try {
        const ack = await apiCall<{ accepted: number; skippedDuplicates: number; skippedIneligible: number }>(
          this.env,
          'POST',
          '/internal/survival/candidates',
          {
            releaseId: d.state.releaseId,
            matchId: item.batch.matchId,
            groupHash,
            participantCount: Math.max(1, participantIds.length),
            accountHashes,
            items: item.batch.items,
          },
        );
        const counts = [ack?.accepted, ack?.skippedDuplicates, ack?.skippedIneligible];
        if (
          counts.some((count) => !Number.isSafeInteger(count) || count < 0) ||
          counts.reduce((sum, count) => sum + count, 0) !== item.batch.items.length
        )
          throw new Error('candidate acknowledgement did not account for the full batch');
      } catch (err) {
        const attempts = item.attempts + 1;
        const delay = Math.min(MAX_CANDIDATE_RETRY_MS, RETRY_MS * 2 ** Math.min(10, attempts - 1));
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'survival candidates flush failed; retry scheduled',
            matchId: item.batch.matchId,
            attempts,
            message: (err as Error).message,
          }),
        );
        await this.save(cfg, {
          ...d,
          candidateOutbox: [{ ...item, attempts, nextAttemptAt: now + delay }, ...d.candidateOutbox!.slice(1)],
        });
        return;
      }
      await this.save(cfg, { ...d, candidateOutbox: d.candidateOutbox!.slice(1) });
    }
  }
}

function retriesPending(d: Persisted): boolean {
  return !!(
    d.pendingPlan ||
    d.pendingRoomStatus ||
    d.pendingSettlement ||
    d.lockOutbox?.length ||
    d.entryOutbox?.length
  );
}
