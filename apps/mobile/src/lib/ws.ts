/**
 * Match/queue WebSocket client. The scoped ticket travels in Sec-WebSocket-Protocol (not the URL).
 * On reconnect it sends RESUME{lastSeq}; the server replies with a SNAPSHOT (never revealing answers early).
 * Connection tickets are single-use, so before each reconnect the socket asks `renew` for a fresh room or queue ticket;
 * a refusal (not a member any more, room closed) stops reconnecting instead of retrying a dead ticket forever.
 */
import * as Crypto from 'expo-crypto';
import { ApiError, serverClock } from './api';
import { backoffMs, queueProbe, renewalIsFinal, requestId, SeqTracker } from './ws.logic';
import type { ServerEnvelope } from './types';

export type Listener = (msg: ServerEnvelope) => void;

export class MatchSocket {
  private ws: WebSocket | null = null;
  private seq = new SeqTracker();
  private attempt = 0;
  private closed = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly url: string,
    private ticket: string,
    private readonly onMessage: Listener,
    private readonly onStatus: (s: 'connecting' | 'open' | 'reconnecting' | 'closed') => void,
    private readonly renew?: () => Promise<string>,
  ) {}

  connect() {
    this.closed = false;
    if (this.attempt === 0) this.onStatus('connecting');
    const ws = new WebSocket(this.url, ['ka.v1', 'ka.cs-delta', `t.${this.ticket}`]);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.onStatus('open');
      this.send(this.seq.lastSeq > 0 ? 'RESUME' : 'JOIN', this.seq.lastSeq > 0 ? { lastSeq: this.seq.lastSeq } : {});
      this.pingTimer = setInterval(() => this.send('PING', { clientTime: Date.now() }), 15_000);
    };
    ws.onmessage = (ev) => {
      let msg: ServerEnvelope;
      try {
        msg = JSON.parse(String(ev.data)) as ServerEnvelope;
      } catch {
        return;
      }
      if (msg.type === 'PONG') {
        const p = msg.payload as { clientTime: number };
        serverClock.sample(msg.serverTime, p.clientTime, Date.now());
      }
      const probe = queueProbe(msg);
      if (probe) this.send('PING', { clientTime: Date.now(), probe });
      const verdict = this.seq.classify(msg.type, msg.seq);
      if (verdict === 'duplicate') return;
      this.onMessage(msg);
      if (verdict === 'gap') this.send('RESUME', { lastSeq: msg.seq });
    };
    ws.onclose = (ev) => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      // 1000 normal, 4000 replaced by a newer connection, 4003 join refused by the room (reason arrives as ERROR)
      if (this.closed || ev.code === 1000 || ev.code === 4000 || ev.code === 4003) {
        this.onStatus('closed');
        return;
      }
      // Keep the room and queue UI accurate throughout backoff and ticket renewal.
      if (this.attempt === 0) this.onStatus('reconnecting');
      this.attempt++;
      this.schedule();
    };
  }

  private schedule() {
    setTimeout(
      () => void this.reconnect(),
      backoffMs(this.attempt, () => Crypto.getRandomBytes(1)[0]! / 255),
    );
  }

  private async reconnect() {
    if (this.closed) return;
    if (this.renew) {
      try {
        this.ticket = await this.renew();
      } catch (e) {
        if (e instanceof ApiError && renewalIsFinal(e.code)) {
          this.closed = true;
          this.onStatus('closed');
          return;
        }
        this.attempt++;
        this.schedule();
        return;
      }
    }
    if (!this.closed) this.connect();
  }

  /** Recover authoritative state without sending LEAVE or reusing a consumed connection ticket. */
  requestSnapshot(): void {
    this.send('RESUME', { lastSeq: this.seq.lastSeq });
  }

  send(type: string, payload: unknown): string {
    const id = requestId(Crypto.randomUUID());
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ v: 1, type, requestId: id, payload }));
    return id;
  }

  close() {
    this.closed = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.send('LEAVE', {});
    this.ws?.close(1000, 'bye');
  }
}
