/**
 * Server-clock alignment for countdowns. The SERVER decides deadlines; the client only renders remaining time.
 * Each sample gives offset = serverTime − (sent + received)/2 with an error of at most RTT/2. The clock keeps the
 * last `WINDOW` usable samples and uses the offset of the one with the smallest round trip, so one slow response
 * never replaces a better estimate, and an old best sample still ages out when the device clock is changed.
 * Samples with a non-finite time, a negative round trip or a round trip over `MAX_RTT_MS` are ignored.
 */
export class ServerClock {
  static readonly WINDOW = 8;
  static readonly MAX_RTT_MS = 10_000;
  private offset = 0;
  private samples: { rtt: number; offset: number }[] = [];

  sample(serverTimeMs: number, sentAt: number, receivedAt: number) {
    if (![serverTimeMs, sentAt, receivedAt].every(Number.isFinite)) return;
    const rtt = receivedAt - sentAt;
    if (rtt < 0 || rtt > ServerClock.MAX_RTT_MS) return;
    this.samples.push({ rtt, offset: serverTimeMs - (sentAt + receivedAt) / 2 });
    if (this.samples.length > ServerClock.WINDOW) this.samples.shift();
    // ties go to the newer sample
    let best = this.samples[0]!;
    for (const s of this.samples) if (s.rtt <= best.rtt) best = s;
    this.offset = best.offset;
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
