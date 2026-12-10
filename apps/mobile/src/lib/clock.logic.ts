/**
 * Server-clock alignment for countdowns. The SERVER decides deadlines; the client only renders remaining time.
 * offset = serverTime − (sent + received)/2, keeping the sample with the smallest round trip (least noisy).
 */
export class ServerClock {
  private offset = 0;
  private bestRtt = Number.POSITIVE_INFINITY;

  sample(serverTimeMs: number, sentAt: number, receivedAt: number) {
    const rtt = Math.max(0, receivedAt - sentAt);
    if (rtt <= this.bestRtt || rtt < 1000) {
      // prefer low-RTT samples, but let fresh samples replace stale ones when RTT is reasonable
      if (rtt <= this.bestRtt) this.bestRtt = rtt;
      this.offset = serverTimeMs - (sentAt + receivedAt) / 2;
    }
  }

  now(local = Date.now()): number {
    return local + this.offset;
  }

  remainingMs(deadline: string | number, local = Date.now()): number {
    const d = typeof deadline === 'number' ? deadline : Date.parse(deadline);
    return Math.max(0, d - this.now(local));
  }

  get skewMs() {
    return this.offset;
  }
}

/** "mm:ss" or "h:mm:ss" for credit regeneration timers. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
