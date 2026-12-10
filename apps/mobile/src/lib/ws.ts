/**
 * Match/queue WebSocket client. The scoped ticket travels in Sec-WebSocket-Protocol (not the URL).
 * On reconnect it sends RESUME{lastSeq}; the server replies with a SNAPSHOT (never revealing answers early).
 */
import * as Crypto from 'expo-crypto';
import { serverClock } from './api';
import { backoffMs, requestId, SeqTracker } from './ws.logic';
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
  ) {}

  connect() {
    this.closed = false;
    this.onStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');
    const ws = new WebSocket(this.url, ['ka.v1', `t.${this.ticket}`]);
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
      const verdict = this.seq.accept(msg.seq);
      if (verdict === 'duplicate') return;
      this.onMessage(msg);
      if (verdict === 'gap') this.send('RESUME', { lastSeq: msg.seq });
    };
    ws.onclose = (ev) => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      if (this.closed || ev.code === 1000 || ev.code === 4000) {
        this.onStatus('closed');
        return;
      }
      this.attempt++;
      setTimeout(
        () => this.connect(),
        backoffMs(this.attempt, () => Crypto.getRandomBytes(1)[0]! / 255),
      );
    };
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
