/**
 * Randomness for formal game decisions (plan §02.2 step 5).
 * - Production: Web Crypto CSPRNG.
 * - Tests/simulation: seeded deterministic generator (sfc32), injectable.
 * Math.random is forbidden for formal selection (enforced by ESLint).
 */
export interface Rng {
  /** Uniform 32-bit unsigned integer. */
  nextUint32(): number;
}

export function cryptoRng(): Rng {
  const buf = new Uint32Array(64);
  let idx = buf.length;
  return {
    nextUint32() {
      if (idx >= buf.length) {
        crypto.getRandomValues(buf);
        idx = 0;
      }
      return buf[idx++]!;
    },
  };
}

/** sfc32 seeded PRNG — deterministic, for tests, simulations and audit replay only. */
export function seededRng(seed: number | string): Rng {
  let h = 1779033703 ^ 0;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  const mix = () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
  let a = mix(),
    b = mix(),
    c = mix(),
    d = mix();
  return {
    nextUint32() {
      a >>>= 0;
      b >>>= 0;
      c >>>= 0;
      d >>>= 0;
      let t = (a + b) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      d = (d + 1) | 0;
      t = (t + d) | 0;
      c = (c + t) | 0;
      return t >>> 0;
    },
  };
}

/** Uniform integer in [0, maxExclusive) using rejection sampling (no modulo bias). */
export function randomInt(rng: Rng, maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 2 ** 32) {
    throw new RangeError(`randomInt: invalid bound ${maxExclusive}`);
  }
  if (maxExclusive === 1) return 0;
  const limit = 2 ** 32 - (2 ** 32 % maxExclusive);
  for (;;) {
    const x = rng.nextUint32();
    if (x < limit) return x % maxExclusive;
  }
}

/** Uniform float in [0,1) — simulations only. */
export function randomFloat(rng: Rng): number {
  return rng.nextUint32() / 2 ** 32;
}

/** In-place Fisher–Yates shuffle. Returns the same array. */
export function shuffleInPlace<T>(rng: Rng, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1);
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function shuffled<T>(rng: Rng, arr: readonly T[]): T[] {
  return shuffleInPlace(rng, [...arr]);
}

/** Random base32-like code from an unambiguous alphabet (room codes). */
export const UNAMBIGUOUS_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function randomCode(rng: Rng, length: number, alphabet = UNAMBIGUOUS_ALPHABET): string {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[randomInt(rng, alphabet.length)];
  return out;
}
