/** Pure WebSocket helpers: reconnect backoff with jitter, and in-order/duplicate-safe envelope handling. */

/** Exponential backoff 0.5s → 8s, full jitter in [50%, 100%]; jitter source injected for tests. */
export function backoffMs(attempt: number, jitter: () => number): number {
  const base = Math.min(8000, 500 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.5 + 0.5 * jitter()));
}

/** Tracks the last applied server seq: drops duplicates/out-of-date envelopes, reports gaps (→ RESUME). */
export class SeqTracker {
  lastSeq = 0;

  accept(seq: number): 'apply' | 'duplicate' | 'gap' {
    if (seq <= this.lastSeq) return 'duplicate';
    const gap = this.lastSeq > 0 && seq > this.lastSeq + 1;
    this.lastSeq = seq;
    return gap ? 'gap' : 'apply';
  }

  reset() {
    this.lastSeq = 0;
  }
}

/** Client request ids: 8–64 chars [A-Za-z0-9_-]. */
export function requestId(uuid: string): string {
  return uuid.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}
