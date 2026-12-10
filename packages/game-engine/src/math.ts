/** Integer helpers. All scores and currency amounts are integers (plan §03.2, §08.1). */

/** round(num/den) with half-up for non-negative integers, exact (no floating error). */
export function divRoundHalfUp(num: number, den: number): number {
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den) || den <= 0) {
    throw new RangeError(`divRoundHalfUp: invalid ${num}/${den}`);
  }
  if (num < 0) return -divRoundHalfUp(-num, den);
  return Math.floor((2 * num + den) / (2 * den));
}

export function assertSafeInt(n: number, label = 'value'): number {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${label} must be a safe integer, got ${n}`);
  return n;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function ceilDiv(a: number, b: number): number {
  return Math.floor((a + b - 1) / b);
}

/** ceil(n * pct / 100) for integer percentages, exact. */
export function ceilPercent(n: number, pct: number): number {
  return ceilDiv(n * pct, 100);
}
