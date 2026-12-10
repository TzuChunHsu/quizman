/**
 * Ranked matchmaker Durable Object — one instance per answer mode (idFromName(mode)).
 * Queue logic is pure (matchmaker-core.ts, config.matchmaking). On a pair it primes a RANKED Room DO with both
 * expected players, then sends each player MATCH_FOUND with a short-lived ROOM ticket and closes the queue socket.
 */
import { signToken, WS_PROTOCOL_VERSION, type GameConfig } from '@ka/shared';
import { activeConfig, apiCall, type RealtimeEnv } from './api-client';
import { dequeue, emptyQueue, enqueue, matchTick, nextQueueAlarm, type QueueState } from './matchmaker-core';

const protocolHeader = (req: Request): HeadersInit =>
  (req.headers.get('Sec-WebSocket-Protocol') ?? '').includes('ka.v1') ? { 'Sec-WebSocket-Protocol': 'ka.v1' } : {};

export class MatchmakerDO implements DurableObject {
  private q: QueueState | null = null;
  private seq = 0;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RealtimeEnv,
  ) {}

  private async load(mode: QueueState['answerMode']): Promise<QueueState> {
    if (!this.q) this.q = (await this.ctx.storage.get<QueueState>('queue')) ?? emptyQueue(mode);
    return this.q;
  }

  private send(ws: WebSocket, type: 'QUEUE_STATUS' | 'MATCH_FOUND' | 'ERROR', payload: unknown) {
    this.seq++;
    try {
      ws.send(
        JSON.stringify({
          v: WS_PROTOCOL_VERSION,
          type,
          matchId: 'queue',
          seq: this.seq,
          serverTime: Date.now(),
          payload,
        }),
      );
    } catch {
      /* closed */
    }
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const mode = req.headers.get('X-KA-Mode') as QueueState['answerMode'];
    const ticket = {
      userId: req.headers.get('X-KA-User')!,
      nickname: req.headers.get('X-KA-Nickname') ?? 'player',
      rating: Number(req.headers.get('X-KA-Rating')),
      seasonId: req.headers.get('X-KA-Season')!,
    };
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    for (const old of this.ctx.getWebSockets(ticket.userId)) old.close(4000, 'replaced');
    this.ctx.acceptWebSocket(server, [ticket.userId]);
    server.serializeAttachment({ userId: ticket.userId, mode });
    const q = await this.load(mode);
    this.q = enqueue(q, { ...ticket, joinedAt: Date.now() });
    this.send(server, 'QUEUE_STATUS', { status: 'SEARCHING', position: this.q.tickets.length });
    await this.run();
    return new Response(null, { status: 101, webSocket: client, headers: protocolHeader(req) });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // the queue only understands LEAVE and PING; everything else is ignored
    try {
      const m = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message)) as {
        type?: string;
      };
      if (m.type === 'LEAVE') {
        await this.leave(ws);
        ws.close(1000, 'left queue');
      } else if (m.type === 'PING') this.send(ws, 'QUEUE_STATUS', { status: 'SEARCHING' });
    } catch {
      this.send(ws, 'ERROR', { code: 'VALIDATION_FAILED', message: 'invalid message' });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.leave(ws);
  }

  private async leave(ws: WebSocket) {
    const { userId, mode } = ws.deserializeAttachment() as { userId: string; mode: QueueState['answerMode'] };
    const q = await this.load(mode);
    if (!q.tickets.some((t) => t.userId === userId)) return;
    this.q = dequeue(q, userId);
    await this.ctx.storage.put('queue', this.q);
    await apiCall(this.env, 'POST', '/internal/reservations/release', { userId, refId: `ranked:${mode}` }).catch(
      () => undefined,
    );
  }

  async alarm(): Promise<void> {
    this.q = this.q ?? (await this.ctx.storage.get<QueueState>('queue')) ?? null;
    if (this.q) await this.run();
  }

  private async run() {
    const q = this.q!;
    const { releaseId, configHash, config } = await activeConfig(this.env);
    const now = Date.now();
    const r = matchTick(config.matchmaking, q, now);
    this.q = r.state;
    await this.ctx.storage.put('queue', this.q);
    for (const p of r.prompts)
      for (const ws of this.ctx.getWebSockets(p.userId))
        this.send(ws, 'QUEUE_STATUS', {
          status: 'STILL_SEARCHING',
          waitedMs: p.waitedMs,
          range: p.range,
          suggest: ['OTHER_ANSWER_MODE', 'FRIEND_ROOM'],
        });
    for (const pair of r.pairs) await this.startMatch(config, releaseId, configHash, pair.a, pair.b);
    const next = nextQueueAlarm(config.matchmaking, this.q, now);
    if (next) await this.ctx.storage.setAlarm(next);
    else await this.ctx.storage.deleteAlarm();
  }

  private async startMatch(
    cfg: GameConfig,
    releaseId: string,
    configHash: string,
    a: { userId: string; nickname: string; seasonId: string },
    b: { userId: string; nickname: string },
  ) {
    const matchId = crypto.randomUUID();
    const mode = this.q!.answerMode;
    const rules = mode === 'MULTIPLE_CHOICE' ? cfg.pvp.mc : cfg.pvp.text;
    const stub = this.env.ROOMS.get(this.env.ROOMS.idFromName(matchId));
    const init = await stub.fetch('https://room/init', {
      method: 'POST',
      body: JSON.stringify({
        roomId: matchId,
        code: null,
        kind: 'RANKED',
        hostUserId: null,
        settings: {
          answerMode: mode,
          topicIds: [],
          difficulty: 'MIXED',
          questionCount: rules.questionCount,
          timeLimitMs: rules.answerTimeMs,
          maxPlayers: 2,
          comboClimax: true,
          speedEnabled: true,
          pressureTrial: false,
        },
        releaseId,
        configHash,
        seasonId: a.seasonId,
        expected: [a.userId, b.userId],
        matchId,
      }),
    });
    if (!init.ok) return;
    await apiCall(this.env, 'POST', '/internal/reservations/match', {
      userIds: [a.userId, b.userId],
      matchId,
      answerMode: mode,
      ttlMs: 3_600_000,
    }).catch(() => undefined);
    for (const [me, opp] of [
      [a, b],
      [b, a],
    ] as const) {
      const ticket = await signToken(this.env.TICKET_SECRET, {
        sub: me.userId,
        kind: 'ROOM',
        ref: matchId,
        answerMode: mode,
        nickname: me.nickname,
        exp: Date.now() + cfg.matchmaking.acceptWindowMs + 30_000,
      });
      for (const ws of this.ctx.getWebSockets(me.userId)) {
        this.send(ws, 'MATCH_FOUND', {
          matchId,
          opponent: { nickname: opp.nickname },
          ws: { url: `${this.env.PUBLIC_WS_URL ?? ''}/rooms/${matchId}/ws`, ticket },
        });
        ws.close(1000, 'match found');
      }
    }
  }
}
