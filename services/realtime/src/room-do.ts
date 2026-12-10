/**
 * Room / match Durable Object (plan §06). One instance per room (friend room) or per ranked match.
 * - WebSocket Hibernation API: sockets survive DO eviction; state lives in DO storage.
 * - All game rules live in room-core.ts (pure); this class persists state, fans out messages, runs effects
 *   (signed API calls) and keeps a single alarm at nextAlarm().
 * - Settlement is retried from the alarm until the API acknowledges it (idempotent by match_id + summary hash).
 */
import {
  canonicalJson,
  ClientMessageZ,
  sha256,
  WS_MAX_INBOUND_BYTES,
  WS_PROTOCOL_VERSION,
  type GameConfig,
  type ServerEnvelope,
} from '@ka/shared';
import { apiCall, ApiCallError, releaseConfig, type RealtimeEnv } from './api-client';
import * as core from './room-core';

interface Persisted {
  state: core.RoomState;
  pendingSettlement: boolean;
}

export class RoomDO implements DurableObject {
  private data: Persisted | null = null;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RealtimeEnv,
  ) {}

  private async load(): Promise<Persisted | null> {
    if (!this.data) this.data = (await this.ctx.storage.get<Persisted>('room')) ?? null;
    return this.data;
  }

  private async cfg(): Promise<GameConfig> {
    return releaseConfig(this.env, this.data!.state.releaseId);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      if (await this.load()) return Response.json({ ok: true, existing: true });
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
        matchId?: string | null;
      };
      const cfg = await releaseConfig(this.env, input.releaseId);
      const state = core.createRoomState({ ...input, hostId: input.hostUserId, now: Date.now(), cfg });
      this.data = { state, pendingSettlement: false };
      await this.save(cfg);
      return Response.json({ ok: true });
    }
    if (url.pathname === '/member' && req.method === 'POST') {
      const { userId } = (await req.json()) as { userId: string };
      const data = await this.load();
      const member = !!data && core.canRenewTicket(data.state, userId);
      return Response.json({ member, answerMode: member ? data!.state.settings.answerMode : null });
    }
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const data = await this.load();
      if (!data) return new Response('room not found', { status: 404 });
      const userId = req.headers.get('X-KA-User')!;
      const nickname = req.headers.get('X-KA-Nickname') ?? 'player';
      const pair = new WebSocketPair();
      const [client, server] = [pair[0], pair[1]];
      // one live socket per user: close older ones (reconnect replaces)
      for (const old of this.ctx.getWebSockets(userId)) old.close(4000, 'replaced by a new connection');
      this.ctx.acceptWebSocket(server, [userId]);
      server.serializeAttachment({ userId, nickname });
      try {
        await this.apply((cfg, s) => core.join(cfg, s, { userId, nickname }, Date.now()), userId);
      } catch (e) {
        if (!(e instanceof core.RoomError)) throw e;
        // refused (room closed or full, match started, not a participant): say why, then close for good (4003)
        this.sendError(server, e.code, e.message);
        server.close(4003, 'join refused');
      }
      const proto = (req.headers.get('Sec-WebSocket-Protocol') ?? '').includes('ka.v1')
        ? { 'Sec-WebSocket-Protocol': 'ka.v1' }
        : undefined;
      return new Response(null, { status: 101, webSocket: client, headers: proto });
    }
    return new Response('not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const { userId } = ws.deserializeAttachment() as { userId: string };
    await this.load(); // after hibernation the in-memory copy is gone; every reply below reads it
    const size = typeof message === 'string' ? new TextEncoder().encode(message).length : message.byteLength;
    if (size > WS_MAX_INBOUND_BYTES) return this.sendError(ws, 'VALIDATION_FAILED', 'message too large');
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
    const now = Date.now();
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
          return await this.apply((_cfg, s) => core.setReady(s, userId, msg.payload.ready), userId);
        case 'START':
          return await this.apply((cfg, s) => core.start(cfg, s, userId, crypto.randomUUID()), userId);
        case 'ANSWER':
          return await this.apply((cfg, s) => core.answer(cfg, s, userId, msg, now), userId);
        case 'EMOTE':
          return await this.apply((cfg, s) => core.emote(cfg, s, userId, msg.payload.emoteId, now), userId);
        case 'LEAVE':
          await this.apply((cfg, s) => core.leave(cfg, s, userId, now), userId);
          ws.close(1000, 'left');
          return;
      }
    } catch (e) {
      if (e instanceof core.RoomError) return this.sendError(ws, e.code, e.message, msg.requestId);
      throw e;
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const { userId } = ws.deserializeAttachment() as { userId: string };
    if (this.ctx.getWebSockets(userId).some((s) => s !== ws && s.readyState === WebSocket.OPEN)) return; // replaced
    await this.apply((_cfg, s) => core.disconnect(s, userId, Date.now()), null);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  async alarm(): Promise<void> {
    const data = await this.load();
    if (!data) return;
    if (data.pendingSettlement) await this.settle();
    await this.apply((cfg, s) => core.tick(cfg, s, Date.now()), null);
  }

  // ------------------------------------------------------------------ internals

  private envelope(type: ServerEnvelope['type'], payload: unknown, requestId?: string): ServerEnvelope {
    const s = this.data?.state ?? null;
    return {
      v: WS_PROTOCOL_VERSION as 1,
      type,
      matchId: s ? (s.matchId ?? s.roomId) : '',
      seq: core.envelopeSeq(s, type),
      requestId,
      serverTime: Date.now(),
      payload,
    };
  }

  private sendError(ws: WebSocket, code: string, message: string, requestId?: string) {
    ws.send(JSON.stringify(this.envelope('ERROR', { code, message }, requestId)));
  }

  private async apply(fn: (cfg: GameConfig, s: core.RoomState) => core.Step, actor: string | null): Promise<void> {
    const data = await this.load();
    if (!data) return;
    const cfg = await this.cfg();
    const r = fn(cfg, data.state);
    data.state = r.state;
    this.deliver(r.out);
    await this.save(cfg);
    await this.runEffects(cfg, r.effects);
    void actor;
  }

  private deliver(out: core.Outbound[]) {
    for (const o of out) {
      const env = JSON.stringify(this.envelope(o.type, o.payload, o.requestId));
      const targets = o.to === 'all' ? this.ctx.getWebSockets() : this.ctx.getWebSockets(o.to);
      for (const ws of targets) {
        try {
          ws.send(env);
        } catch {
          /* socket closing; client will RESUME */
        }
      }
    }
  }

  private async save(cfg: GameConfig) {
    await this.ctx.storage.put('room', this.data!);
    const at = core.nextAlarm(cfg, this.data!.state);
    const retry = this.data!.pendingSettlement ? Date.now() + 5_000 : null;
    const next = [at, retry].filter((x): x is number => x !== null);
    if (next.length) await this.ctx.storage.setAlarm(Math.min(...next));
    else await this.ctx.storage.deleteAlarm();
  }

  private async runEffects(cfg: GameConfig, effects: core.Effect[]) {
    const s = () => this.data!.state;
    for (const e of effects) {
      try {
        switch (e.kind) {
          case 'REQUEST_PLAN': {
            try {
              const plan = await apiCall<core.MatchPlan>(this.env, 'POST', '/internal/match-plans', {
                matchId: e.matchId,
                kind: s().kind,
                answerMode: s().settings.answerMode,
                userIds: e.userIds,
                releaseId: s().releaseId,
                ...(s().kind === 'ROOM'
                  ? {
                      questionCount: s().settings.questionCount,
                      topicIds: s().settings.topicIds,
                      difficulty: s().settings.difficulty,
                      timeLimitMs: s().settings.timeLimitMs,
                    }
                  : {}),
              });
              await this.apply((c, st) => core.planLoaded(c, st, plan, Date.now()), null);
            } catch (err) {
              await this.apply(
                (_c, st) =>
                  core.planFailed(st, err instanceof ApiCallError ? err.message : 'plan unavailable', Date.now()),
                null,
              );
            }
            break;
          }
          case 'SETTLE':
            this.data!.pendingSettlement = true;
            await this.save(cfg);
            await this.settle();
            break;
          case 'ROOM_STATUS':
            if (s().kind === 'ROOM')
              await apiCall(this.env, 'POST', `/internal/rooms/${s().roomId}/status`, { status: e.status });
            break;
          case 'RELEASE_RESERVATION':
            await apiCall(this.env, 'POST', '/internal/reservations/release', { userId: e.userId });
            break;
          case 'RESERVE_MATCH':
            await apiCall(this.env, 'POST', '/internal/reservations/match', {
              userIds: e.userIds,
              matchId: e.matchId,
              answerMode: s().settings.answerMode,
              ttlMs: 3_600_000,
            });
            break;
          case 'CLOSE_SOCKET':
            for (const ws of this.ctx.getWebSockets(e.userId)) ws.close(4001, e.reason);
            break;
        }
      } catch (err) {
        // reservation/status calls are best-effort; reservations also expire on their own
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'room effect failed',
            effect: e.kind,
            message: (err as Error).message,
          }),
        );
      }
    }
  }

  private async settle() {
    const data = this.data!;
    const st = data.state;
    if (!st.plan || !st.rules) {
      data.pendingSettlement = false;
      return;
    }
    const body = { ...core.settlementPayload(st), rulesetHash: await sha256(canonicalJson(st.rules)) };
    const summaryHash = await sha256(canonicalJson(body));
    try {
      await apiCall(this.env, 'POST', '/internal/settlements', { ...body, summaryHash });
      data.pendingSettlement = false;
      await this.ctx.storage.put('room', data);
    } catch (err) {
      // retried by the alarm; a CONFLICT means a different summary was already accepted → stop retrying
      if (err instanceof ApiCallError && (err.code === 'CONFLICT' || err.code === 'VALIDATION_FAILED')) {
        data.pendingSettlement = false;
        await this.ctx.storage.put('room', data);
      }
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'settlement failed',
          matchId: st.matchId,
          message: (err as Error).message,
        }),
      );
    }
  }
}
