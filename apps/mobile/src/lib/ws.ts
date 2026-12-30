/**
 * Match/queue WebSocket client. The scoped ticket travels in Sec-WebSocket-Protocol (not the URL).
 * On reconnect it sends RESUME{lastSeq}; the server replies with a SNAPSHOT (never revealing answers early).
 * Connection tickets are single-use, so before each reconnect the socket asks `renew` for a fresh room or queue ticket;
 * a refusal (not a member any more, room closed) stops reconnecting instead of retrying a dead ticket forever.
 *
 * Lifecycle rules: only the current socket's callbacks act (a late `onclose` or message from a replaced socket is
 * ignored); the pending reconnect timer is cancelled by `close()` and by a new connection; a socket that has heard
 * nothing for `STALE_MS` (three missed PONGs) is dropped and reconnected instead of looking open forever; and
 * `wake()` (called when the app returns to the foreground) reconnects at once or probes the live socket.
 */
import * as Crypto from 'expo-crypto';
import { ApiError, serverClock } from './api';
import { backoffMs, isStale, queueProbe, renewalIsFinal, requestId, SeqTracker } from './ws.logic';
import type { ServerEnvelope } from './types';

/** WS_KEEPALIVE.ask of @ka/shared */
const KEEPALIVE = 'ping';

export type Listener = (msg: ServerEnvelope) => void;

export class MatchSocket {
  static readonly PING_MS = 15_000;
  static readonly STALE_MS = 45_000;
  /** one keep-alive in this many is a PING frame, which also measures the clock; the others do not wake the room */
  static readonly CLOCK_EVERY = 4;
  private ws: WebSocket | null = null;
  private seq = new SeqTracker();
  private attempt = 0;
  private closed = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnecting = false;
  private lastHeardAt = 0;
  private beats = 0;

  constructor(
    private readonly url: string,
    private ticket: string,
    private readonly onMessage: Listener,
    private readonly onStatus: (s: 'connecting' | 'open' | 'reconnecting' | 'closed') => void,
    private readonly renew?: () => Promise<string>,
    /** a room answers a plain keep-alive in its sleep; the ranked queue reads the network quality from its PINGs */
    private readonly quietBeats = false,
  ) {}

  connect() {
    this.closed = false;
    this.clearReconnect();
    this.stopPing();
    if (this.attempt === 0) this.onStatus('connecting');
    const ws = new WebSocket(this.url, ['ka.v1', `t.${this.ticket}`]);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.lastHeardAt = Date.now();
      this.onStatus('open');
      this.send(this.seq.lastSeq > 0 ? 'RESUME' : 'JOIN', this.seq.lastSeq > 0 ? { lastSeq: this.seq.lastSeq } : {});
      this.stopPing();
      this.beats = 0;
      this.pingTimer = setInterval(() => this.heartbeat(ws, this.quietBeats), MatchSocket.PING_MS);
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastHeardAt = Date.now();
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
      if (this.ws !== ws) return;
      this.stopPing();
      this.ws = null;
      // 1000 normal, 4000 replaced by a newer connection, 4003 join refused by the room (reason arrives as ERROR)
      if (this.closed || ev.code === 1000 || ev.code === 4000 || ev.code === 4003) {
        this.onStatus('closed');
        return;
      }
      this.dropped();
    };
  }

  /** Foreground return: reconnect now if the socket is gone, otherwise check that the open one is still alive. */
  wake(): void {
    if (this.closed) return;
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      this.heartbeat(ws);
      return;
    }
    if (ws) return; // still connecting
    if (this.reconnecting) return; // a ticket renewal is already in flight
    this.clearReconnect();
    void this.reconnect();
  }

  /** Sends a PING, or drops a socket that has been silent too long. False when it dropped the socket. */
  private heartbeat(ws: WebSocket, quiet = false): boolean {
    if (this.ws !== ws) return false;
    if (isStale(this.lastHeardAt, Date.now(), MatchSocket.STALE_MS)) {
      this.ws = null;
      this.stopPing();
      try {
        ws.close(4900, 'stale');
      } catch {
        // already closing
      }
      this.dropped();
      return false;
    }
    if (quiet && this.beats++ % MatchSocket.CLOCK_EVERY !== 0) ws.send(KEEPALIVE);
    else this.send('PING', { clientTime: Date.now() });
    return true;
  }

  private dropped() {
    // Keep the room and queue UI accurate throughout backoff and ticket renewal.
    if (this.attempt === 0) this.onStatus('reconnecting');
    this.attempt++;
    this.schedule();
  }

  private stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private schedule() {
    this.clearReconnect();
    this.reconnectTimer = setTimeout(
      () => {
        this.reconnectTimer = null;
        void this.reconnect();
      },
      backoffMs(this.attempt, () => Crypto.getRandomBytes(1)[0]! / 255),
    );
  }

  private async reconnect() {
    if (this.closed || this.reconnecting) return;
    if (this.renew) {
      this.reconnecting = true;
      try {
        this.ticket = await this.renew();
      } catch (e) {
        if (this.closed) return;
        if (e instanceof ApiError && renewalIsFinal(e.code)) {
          this.closed = true;
          this.onStatus('closed');
          return;
        }
        this.attempt++;
        this.schedule();
        return;
      } finally {
        this.reconnecting = false;
      }
    }
    if (!this.closed) this.connect();
  }

  /** Recover authoritative state without sending LEAVE or reusing a consumed connection ticket. */
  requestSnapshot(): void {
    this.send('RESUME', { lastSeq: this.seq.lastSeq });
  }

  send(type: string, payload: unknown): string | null {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return null;
    const id = requestId(Crypto.randomUUID());
    try {
      ws.send(JSON.stringify({ v: 1, type, requestId: id, payload }));
      return id;
    } catch {
      if (ws === this.ws) {
        this.ws = null;
        this.stopPing();
        ws.close();
        if (!this.closed) this.dropped();
      }
      return null;
    }
  }

  close() {
    this.closed = true;
    this.clearReconnect();
    this.stopPing();
    this.send('LEAVE', {});
    this.ws?.close(1000, 'bye');
  }
}
