import { cryptoRng, networkVerdict, randomInt } from '@ka/game-engine';
import { cleanLooks, rivalEnabled } from '@ka/shared';
import { drawRival, type Rival } from './rival';
/** One ranked queue per answer mode. The API owns season, schedule and activity locks. */
import {
  ClientMessageZ,
  issueWsTicket,
  RealtimeDeletionNoticeZ,
  WS_MAX_INBOUND_BYTES,
  WS_PROTOCOL_VERSION,
  type GameConfig,
} from '@ka/shared';
import { apiCall, ApiCallError, releaseConfig, type RealtimeEnv } from './api-client';
import {
  dequeue,
  emptyQueue,
  enqueue,
  matchTick,
  needsRttSample,
  nextQueueAlarm,
  type Pairing,
  type QueueState,
  type QueueTicket,
  recordRtt,
  rememberPair,
} from './matchmaker-core';
import { headerLooks } from './looks';
import { doTicketStore, MessageMeter, TicketGuard } from './ticket-guard';

interface RankedState {
  seasonId: string;
  releaseId: string;
  configHash: string;
}

interface Handoff extends Pairing, RankedState {
  rival?: Rival;
  matchId: string;
  retryUntil: number;
  /** Reservations already committed; defer to the existing room-aware timeout instead of making another match. */
  waitForRoomTimeout?: boolean;
}

interface SavedQueue {
  queue: QueueState;
  pending: Handoff[];
  recentRivals?: Record<string, number[]>;
  /** Only retained while an exact socket can still be present; blocks outbound handoff and old frames. */
  deletionBlocks?: Record<string, string>;
}

type Attachment = Pick<QueueTicket, 'userId' | 'lockId' | 'sessionId'> & {
  /** Outstanding round-trip probe (ADR 0025): the nonce sent in QUEUE_STATUS and when it was sent. */
  probe?: string;
  probeAt?: number;
};
type Mode = QueueState['answerMode'];
const RETRY_MS = 1_000;
const QUEUE_RECHECK_MS = 15_000;
const QUEUE_IDLE_MS = 10 * 60_000;
const closedCodes = new Set(['QUEUE_CLOSED', 'MODE_DISABLED', 'MAINTENANCE']);
const queueClosed = (error: ApiCallError) =>
  (error.code !== null && closedCodes.has(error.code)) || error.details?.reason === 'NO_ACTIVE_SEASON';
const attachmentOf = (ws: WebSocket) => ws.deserializeAttachment() as Attachment | undefined;
/** A probe older than this is ignored, so a stale echo cannot report a short round trip. */
const PROBE_TTL_MS = 10_000;
const newProbe = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);

export class MatchmakerDO implements DurableObject {
  private saved: SavedQueue | undefined;
  private work: Promise<unknown> = Promise.resolve();
  private readonly guard: TicketGuard;
  private readonly meter = new MessageMeter();

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RealtimeEnv,
  ) {
    this.guard = new TicketGuard(doTicketStore(ctx.storage));
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.work.then(fn);
    this.work = next.catch(() => undefined);
    return next;
  }

  private async load(mode?: Mode) {
    this.saved ??= await this.ctx.storage.get<SavedQueue>('queue-v2');
    if (!this.saved && mode) this.saved = { queue: emptyQueue(mode), pending: [] };
    return this.saved;
  }

  private async save(at?: number, state = this.saved!) {
    await this.ctx.storage.transaction(async (tx) => {
      await tx.put('queue-v2', state);
      if (at !== undefined) await tx.setAlarm(at);
      else await tx.deleteAlarm();
    });
    this.saved = state;
  }

  private send(ws: WebSocket, type: 'QUEUE_STATUS' | 'MATCH_FOUND' | 'ERROR', payload: unknown): boolean {
    try {
      ws.send(
        JSON.stringify({ v: WS_PROTOCOL_VERSION, type, matchId: 'queue', seq: 0, serverTime: Date.now(), payload }),
      );
      return true;
    } catch {
      return false;
    }
  }

  /**
   * SEARCHING status. While the network-quality limit is on and the ticket has too few samples, it carries a fresh
   * nonce the client echoes in PING.probe; the queue times the round trip itself, so a client cannot claim a faster
   * network (it can only answer late, which hurts nobody but itself).
   */
  private searching(ws: WebSocket, probe: boolean) {
    const a = attachmentOf(ws);
    if (!probe || !a) {
      this.send(ws, 'QUEUE_STATUS', { status: 'SEARCHING' });
      return;
    }
    const nonce = newProbe();
    ws.serializeAttachment({ ...a, probe: nonce, probeAt: Date.now() });
    this.send(ws, 'QUEUE_STATUS', { status: 'SEARCHING', probe: nonce });
  }

  private async limitOn(releaseId: string): Promise<GameConfig['matchmaking'] | null> {
    const cfg = await releaseConfig(this.env, releaseId);
    return cfg.matchmaking.maxRttMs > 0 ? cfg.matchmaking : null;
  }

  private sockets(ticket: Attachment) {
    if (this.saved?.deletionBlocks?.[ticket.lockId] === ticket.userId) return [];
    return this.ctx.getWebSockets(ticket.userId).filter((ws) => {
      const a = attachmentOf(ws);
      return ws.readyState === WebSocket.OPEN && a?.lockId === ticket.lockId && a?.sessionId === ticket.sessionId;
    });
  }

  private close(ticket: Attachment, code: string, message: string) {
    for (const ws of this.sockets(ticket)) {
      this.send(ws, 'ERROR', { code, message });
      ws.close(4003, 'queue closed');
    }
  }

  private socketsForDeletion(userId: string, lockId: string) {
    return this.ctx.getWebSockets(userId).filter((ws) => {
      const a = attachmentOf(ws);
      return ws.readyState === WebSocket.OPEN && a?.userId === userId && a.lockId === lockId;
    });
  }

  private liveDeletionBlocks(state: SavedQueue) {
    return Object.fromEntries(
      Object.entries(state.deletionBlocks ?? {}).filter(
        ([lockId, userId]) => this.socketsForDeletion(userId, lockId).length > 0,
      ),
    );
  }

  private async revokeAccount(req: Request): Promise<Response> {
    const input = RealtimeDeletionNoticeZ.safeParse(await req.json().catch(() => null));
    if (!input.success || input.data.kind !== 'QUEUE') return new Response('invalid deletion notice', { status: 400 });
    const notice = input.data;
    const state = await this.load(notice.ref);
    if (!state || state.queue.answerMode !== notice.ref) return new Response('queue mismatch', { status: 409 });
    const sockets = this.socketsForDeletion(notice.userId, notice.lockId);
    const deletionBlocks = this.liveDeletionBlocks(state);
    if (sockets.length) deletionBlocks[notice.lockId] = notice.userId;
    const tickets = state.queue.tickets.filter(
      ({ userId, lockId }) => userId !== notice.userId || lockId !== notice.lockId,
    );
    // Persist the fence before close; do not run the normal queue LEAVE/cancellation path or touch the opponent.
    await this.save(tickets.length || state.pending.length ? Date.now() + RETRY_MS : undefined, {
      ...state,
      queue: { ...state.queue, tickets },
      deletionBlocks,
    });
    let closed = true;
    for (const ws of sockets) {
      try {
        ws.close(4003, 'account access revoked');
      } catch {
        closed = false;
      }
    }
    return closed ? Response.json({ ...notice, status: 'REVOKED' }) : new Response('close pending', { status: 503 });
  }

  fetch(req: Request): Promise<Response> {
    return this.serial(async () => {
      if (new URL(req.url).pathname === '/account-revoked' && req.method === 'POST') return this.revokeAccount(req);
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const mode = req.headers.get('X-KA-Mode') as Mode;
      const ticket = {
        userId: req.headers.get('X-KA-User')!,
        nickname: JSON.parse(decodeURIComponent(req.headers.get('X-KA-Nickname') ?? '%22player%22')) as string,
        rating: Number(req.headers.get('X-KA-Rating')),
        seasonId: req.headers.get('X-KA-Season')!,
        releaseId: req.headers.get('X-KA-Release')!,
        lockId: req.headers.get('X-KA-Lid')!,
        sessionId: req.headers.get('X-KA-Sid')!,
        ...(req.headers.get('X-KA-Rivals') === 'ranked' ? { allowRival: 'ranked' as const } : {}),
        joinedAt: Date.now(),
        ...lookField(headerLooks(req.headers.get('X-KA-Looks'))),
      };
      const expires = Number(req.headers.get('X-KA-Exp'));
      if (expires < Date.now()) return new Response('ticket expired', { status: 401 });
      if (!this.guard.allowAttempt(ticket.userId, Date.now()))
        return new Response('too many attempts', { status: 429 });
      if (!(await this.guard.consume(req.headers.get('X-KA-Jti')!, expires, Date.now())))
        return new Response('ticket already used', { status: 401 });
      try {
        await apiCall(this.env, 'POST', '/internal/activity-locks/validate', {
          userId: ticket.userId,
          lockId: ticket.lockId,
          sessionId: ticket.sessionId,
          refId: `ranked:${mode}`,
          answerMode: mode,
        });
      } catch (error) {
        return new Response('queue membership unavailable', {
          status: error instanceof ApiCallError ? error.status : 503,
        });
      }
      const state = (await this.load(mode))!;
      const pair = new WebSocketPair();
      const [client, server] = [pair[0], pair[1]];
      for (const old of this.ctx.getWebSockets(ticket.userId)) old.close(4000, 'replaced');
      this.ctx.acceptWebSocket(server, [ticket.userId]);
      server.serializeAttachment({ userId: ticket.userId, lockId: ticket.lockId, sessionId: ticket.sessionId });
      const awaitingHandoff = state.pending.some(({ a, b }) => [a.lockId, b.lockId].includes(ticket.lockId));
      if (!awaitingHandoff) state.queue = enqueue(state.queue, ticket);
      await this.save(Date.now() + RETRY_MS);
      const rules = await this.limitOn(ticket.releaseId).catch(() => null);
      const queued = state.queue.tickets.find(({ lockId }) => lockId === ticket.lockId);
      this.searching(server, rules !== null && queued !== undefined && needsRttSample(rules, queued));
      const headers = new Headers();
      if (req.headers.get('Sec-WebSocket-Protocol') === 'ka.v1') headers.set('Sec-WebSocket-Protocol', 'ka.v1');
      return new Response(null, { status: 101, webSocket: client, headers });
    });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Measure when the echo reaches this handler, not after prior queue work or a config read.
    const receivedAt = Date.now();
    // before the queue, so a flood never delays anybody's answer
    if (!this.meter.allow(ws, receivedAt)) {
      ws.close(1008, 'too many messages');
      return Promise.resolve();
    }
    return this.serial(async () => {
      if (typeof message !== 'string' || new TextEncoder().encode(message).length > WS_MAX_INBOUND_BYTES) {
        ws.close(1009, 'invalid frame');
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(message);
      } catch {
        /* invalid frame */
      }
      const frame = ClientMessageZ.safeParse(parsed);
      const state = await this.load();
      const a = attachmentOf(ws);
      if (!frame.success || !state || !a || !this.sockets(a).includes(ws)) return;
      const ticket = state.queue.tickets.find(({ lockId }) => lockId === a.lockId);
      if (frame.data.type === 'PING' && ticket) {
        const rules = await this.limitOn(ticket.releaseId).catch(() => null);
        let current = ticket;
        const echo = frame.data.payload.probe;
        const sentAt = a.probeAt;
        const rtt = rules !== null && !!echo && a.probe === echo && sentAt !== undefined ? receivedAt - sentAt : null;
        const answered = rtt !== null && rtt >= 0 && rtt <= PROBE_TTL_MS;
        if (answered) {
          state.queue = recordRtt(state.queue, a.lockId, rtt);
          current = state.queue.tickets.find(({ lockId }) => lockId === a.lockId) ?? ticket;
          ws.serializeAttachment({ userId: a.userId, lockId: a.lockId, sessionId: a.sessionId });
          await this.save(Date.now() + RETRY_MS);
        }
        // a regular keep-alive PING always refreshes one sample; an echo asks for the next only until RTT_SAMPLES exist
        this.searching(ws, rules !== null && (!answered || needsRttSample(rules, current)));
      } else if (frame.data.type === 'LEAVE' && ticket) {
        await this.cancel([ticket], 'player left the queue');
        state.queue = dequeue(state.queue, a.userId);
        await this.save(Date.now() + RETRY_MS);
        ws.close(1000, 'left queue');
      }
    });
  }

  alarm(): Promise<void> {
    return this.serial(async () => {
      const state = await this.load();
      if (!state) return;
      try {
        await this.tick(state);
      } catch {
        await this.save(Date.now() + RETRY_MS);
      }
    });
  }

  private async tick(state: SavedQueue) {
    if (state.deletionBlocks) state.deletionBlocks = this.liveDeletionBlocks(state);
    for (const handoff of [...state.pending]) await this.complete(state, handoff);
    const { answerMode, tickets } = state.queue;
    if (!tickets.length) {
      await this.save(state.pending.length ? Date.now() + RETRY_MS : undefined);
      return;
    }
    let ranked: RankedState;
    try {
      ranked = await apiCall<RankedState>(this.env, 'POST', '/internal/activity-locks/ranked-state', { answerMode });
    } catch (error) {
      if (!(error instanceof ApiCallError) || !error.code || !queueClosed(error)) throw error;
      await this.cancel(tickets, 'ranked queue closed');
      state.queue.tickets = [];
      await this.save(state.pending.length ? Date.now() + RETRY_MS : undefined);
      for (const ticket of tickets) this.close(ticket, error.code, 'Ranked queue closed');
      return;
    }
    const now = Date.now();
    const stale = tickets.filter(
      (t) => t.seasonId !== ranked.seasonId || t.releaseId !== ranked.releaseId || now - t.joinedAt >= QUEUE_IDLE_MS,
    );
    if (stale.length) {
      await this.cancel(stale, 'queued season, release or wait expired');
      const removed = new Set(stale.map(({ lockId }) => lockId));
      state.queue.tickets = tickets.filter(({ lockId }) => !removed.has(lockId));
      await this.save(now + RETRY_MS);
      for (const ticket of stale) this.close(ticket, 'CONFLICT', 'Queue session ended. Join again.');
    }
    const cfg = await releaseConfig(this.env, ranked.releaseId);
    const online = state.queue.tickets.filter((t) => this.sockets(t).length > 0);
    const offline = state.queue.tickets.filter((t) => !this.sockets(t).length);
    const result = matchTick(cfg.matchmaking, { ...state.queue, tickets: online }, now);
    // Only opted-in, online tickets left over after the entire human matching pass are eligible.
    const rules = cfg.matchmaking.rivals;
    const rivals = new Map<string, Rival>();
    if (rivalEnabled(rules, answerMode)) {
      const rng = cryptoRng();
      result.state.tickets = result.state.tickets.filter((t) => {
        if (t.allowRival !== 'ranked' || networkVerdict(cfg.matchmaking, t.rttMs) !== 'ok') return true;
        const tier = cfg.tiers.thresholds.filter((n) => t.rating >= n).length;
        const [low, high] = rules.waitSeconds[tier]!;
        t.rivalAt ??= t.joinedAt + 1000 * low + randomInt(rng, (high - low) * 1000 + 1);
        if (now < t.rivalAt) return true;
        const rival = {
          rankedConsent: true as const,
          ...drawRival(rules, t.rating, rng, state.recentRivals?.[t.userId]),
          userId: crypto.randomUUID(),
        };
        rivals.set(t.userId, rival);
        result.pairs.push({
          a: t,
          b: {
            userId: rival.userId,
            nickname: rival.nickname,
            rating: rival.rating,
            sessionId: '',
            lockId: '',
            seasonId: t.seasonId,
            releaseId: t.releaseId,
            joinedAt: now,
            prompted: false,
          },
        });
        return false;
      });
    }
    // Record lastOpponent only after a successful handoff, not while a reservation or room init is pending.
    state.queue.tickets = [...result.state.tickets, ...offline].sort((a, b) => a.joinedAt - b.joinedAt);
    const created = result.pairs.map((pair) => ({
      ...pair,
      ...(rivals.has(pair.a.userId) ? { rival: rivals.get(pair.a.userId) } : {}),
      ...ranked,
      matchId: crypto.randomUUID(),
      retryUntil: now + cfg.matchmaking.acceptWindowMs,
    }));
    state.pending.push(...created);
    await this.save(now + RETRY_MS);
    for (const notice of result.slow) {
      const ticket = state.queue.tickets.find(({ userId }) => userId === notice.userId)!;
      for (const ws of this.sockets(ticket))
        this.send(ws, 'QUEUE_STATUS', {
          status: 'NETWORK_SLOW',
          rttMs: notice.rttMs,
          limitMs: notice.limitMs,
          suggest: ['FRIEND_ROOM'],
        });
    }
    for (const prompt of result.prompts) {
      if (rivals.has(prompt.userId)) continue;
      const ticket = state.queue.tickets.find(({ userId }) => userId === prompt.userId)!;
      for (const ws of this.sockets(ticket))
        this.send(ws, 'QUEUE_STATUS', {
          status: 'STILL_SEARCHING',
          waitedMs: prompt.waitedMs,
          range: prompt.range,
          suggest: ['OTHER_ANSWER_MODE', 'FRIEND_ROOM'],
        });
    }
    for (const handoff of created) await this.complete(state, handoff);
    const activeTickets = state.queue.tickets.filter((ticket) => this.sockets(ticket).length);
    const at = Date.now();
    const next = activeTickets.reduce(
      (time, t) => (t.rivalAt && t.rivalAt > now ? Math.min(time, Math.max(at + 1, t.rivalAt)) : time),
      nextQueueAlarm(cfg.matchmaking, { ...state.queue, tickets: activeTickets }, at) ?? Infinity,
    );
    await this.save(
      state.pending.length
        ? Date.now() + RETRY_MS
        : state.queue.tickets.length
          ? Math.min(next, Date.now() + QUEUE_RECHECK_MS)
          : undefined,
    );
  }

  private async cancel(players: readonly Attachment[], reason: string) {
    const refId = `ranked:${this.saved!.queue.answerMode}`;
    const changes = players.map(({ userId, lockId, sessionId }) => ({
      eventId: crypto.randomUUID(),
      userId,
      lockId,
      sessionId,
      refId,
      to: 'CANCELLED',
      reason,
    }));
    for (let from = 0; from < changes.length; from += 50) {
      await apiCall(this.env, 'POST', '/internal/activity-locks/transitions', {
        changes: changes.slice(from, from + 50),
      });
    }
  }

  private async complete(state: SavedQueue, match: Handoff) {
    const { a, b, matchId, seasonId, releaseId, configHash } = match;
    const players = match.rival ? [a] : [a, b];
    const mode = state.queue.answerMode;
    const room = this.env.ROOMS.get(this.env.ROOMS.idFromName(matchId));
    if (Date.now() >= match.retryUntil) {
      const abort = await room.fetch('https://room/abort', { method: 'POST' });
      if (!abort.ok) return;
      const { phase } = await abort.json<{ phase: string | null }>();
      const unstarted = phase === 'ABORTED' || phase === null;
      if (unstarted) await this.cancel(players, 'ranked handoff timeout');
      state.pending = state.pending.filter((p) => p !== match);
      await this.save(Date.now() + RETRY_MS);
      if (unstarted)
        for (const player of players) this.close(player, 'TEMPORARY_UNAVAILABLE', 'Could not open the match');
      return;
    }
    if (match.waitForRoomTimeout) return;
    try {
      const reply = await apiCall<{ rivalLooks?: unknown }>(this.env, 'POST', '/internal/activity-locks/match', {
        ...(match.rival ? { rival: true } : {}),
        players: players.map(({ userId, lockId, sessionId }) => ({ userId, lockId, sessionId })),
        matchId,
        answerMode: mode,
        seasonId,
        releaseId,
      });
      if (match.rival) {
        delete match.rival.looks;
        const looks = cleanLooks(reply.rivalLooks);
        if (looks) match.rival.looks = looks;
      }
    } catch (error) {
      if (!(error instanceof ApiCallError) || !error.code || (error.status >= 500 && !queueClosed(error))) return;
      const stale = error.details?.staleUserIds;
      const invalid = new Set(Array.isArray(stale) ? stale : []);
      if (error.code === 'CONFLICT' && error.details?.committedHandoff === true) {
        // Another player's converted lock is no longer a queue ticket. Do not enqueue or cancel that player here.
        match.waitForRoomTimeout = true;
        await this.save(Date.now() + RETRY_MS);
        for (const player of players)
          if (invalid.has(player.userId)) this.close(player, error.code, 'Ranked handoff cancelled');
        return;
      }
      if (queueClosed(error)) await this.cancel(players, 'ranked queue closed before handoff');
      const canRetry = error.code === 'CONFLICT';
      for (const player of players) {
        if (canRetry && !invalid.has(player.userId) && this.sockets(player).length)
          state.queue = enqueue(state.queue, player);
        else this.close(player, error.code, 'Ranked handoff cancelled');
      }
      state.pending = state.pending.filter((p) => p !== match);
      await this.save(Date.now() + RETRY_MS);
      return;
    }
    const cfg: GameConfig = await releaseConfig(this.env, releaseId);
    const rules = mode === 'MULTIPLE_CHOICE' ? cfg.pvp.mc : cfg.pvp.text;
    const init = await room.fetch('https://room/init', {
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
        seasonId,
        expected: [a.userId, b.userId],
        ...(match.rival ? { rival: match.rival } : {}),
        expectedLocks: Object.fromEntries(players.map((player) => [player.userId, player.lockId])),
        matchId,
      }),
    });
    if (!init.ok) return;
    // The converted lock also lets its exact owner recover through /v1/matchmaking/tickets when delivery is lost.
    for (const [index, player] of players.entries()) {
      const recipients = this.sockets(player);
      if (!recipients.length) continue;
      const { ticket } = await issueWsTicket(
        this.env.TICKET_SECRET,
        {
          sub: player.userId,
          sid: player.sessionId,
          lid: player.lockId,
          kind: 'ROOM',
          ref: matchId,
          answerMode: mode,
          nickname: player.nickname,
          ...lookField(player.looks),
        },
        Date.now(),
      );
      for (const ws of recipients) {
        const sent = this.send(ws, 'MATCH_FOUND', {
          matchId,
          opponent: { nickname: (index === 0 ? b : a).nickname },
          ws: { url: `${this.env.PUBLIC_WS_URL ?? ''}/rooms/${matchId}/ws`, ticket },
        });
        if (sent) ws.close(1000, 'match found');
      }
    }
    if (match.rival) {
      const recent = (state.recentRivals ??= {});
      const prior = recent[a.userId] ?? [];
      delete recent[a.userId];
      recent[a.userId] = [match.rival.id, ...prior.slice(0, 19)];
      const keys = Object.keys(recent);
      if (keys.length > 1000) delete recent[keys[0]!];
    } else rememberPair(state.queue.lastOpponent, a.userId, b.userId);
    state.pending = state.pending.filter((p) => p !== match);
    await this.save(Date.now() + RETRY_MS);
  }
}

function lookField(looks: QueueTicket['looks']) {
  return looks ? { looks } : {};
}
