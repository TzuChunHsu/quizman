/**
 * Segmented Sparse Compressed Bitmap for Long-Term Question Exposure (V5 Part D, D04).
 *
 * Design:
 * - Each fact family receives a stable, append-only numeric `exposureId` (>= 0), never reused after retirement.
 * - Exposure IDs are partitioned into segments of 8,192 bits (`segmentId = exposureId >>> 13`, `localBit = exposureId & 8191`).
 * - Brand-new players allocate ZERO bytes (no segments created until first reveal).
 * - Each segment automatically picks the smaller lossless representation:
 *     Encoding 1 (SPARSE_U16): sorted uint16 local offsets (2 bytes/item, optimal for <= 512 seen items per 8,192-ID bucket).
 *     Encoding 2 (DENSE_BITSET): 1,024-byte bitset (optimal for > 512 seen items per 8,192-ID bucket).
 * - Concurrency-safe: `mergeSegments(a, b)` is commutative, associative, and idempotent (pure set union).
 * - Zero PostgreSQL extension dependencies (stores cleanly in standard Supabase `BYTEA`).
 */

export const EXPOSURE_SEGMENT_SHIFT = 13;
export const EXPOSURE_SEGMENT_BITS = 1 << EXPOSURE_SEGMENT_SHIFT; // 8192
export const EXPOSURE_SEGMENT_MASK = EXPOSURE_SEGMENT_BITS - 1;
export const EXPOSURE_DENSE_BYTES = EXPOSURE_SEGMENT_BITS / 8; // 1024
export const EXPOSURE_SPARSE_THRESHOLD = 512; // 512 * 2 = 1024 bytes

export const ENCODING_SPARSE_U16 = 1 as const;
export const ENCODING_DENSE_BITSET = 2 as const;
export type SegmentEncoding = typeof ENCODING_SPARSE_U16 | typeof ENCODING_DENSE_BITSET;

export interface EncodedSegment {
  segmentId: number;
  encoding: SegmentEncoding;
  payload: Uint8Array;
  bitCount: number;
}

export function segmentOf(exposureId: number): { segmentId: number; localBit: number } {
  if (!Number.isInteger(exposureId) || exposureId < 0) {
    throw new RangeError(`exposureId must be a non-negative integer, got ${exposureId}`);
  }
  return {
    segmentId: Math.floor(exposureId / EXPOSURE_SEGMENT_BITS),
    localBit: exposureId % EXPOSURE_SEGMENT_BITS,
  };
}

/** Encode a set of local bit offsets (0..8191) into the most compact lossless representation. */
export function encodeLocalBits(segmentId: number, localBits: Iterable<number>): EncodedSegment {
  const unique = new Set<number>();
  for (const b of localBits) {
    if (!Number.isInteger(b) || b < 0 || b >= EXPOSURE_SEGMENT_BITS) {
      throw new RangeError(`localBit out of range: ${b}`);
    }
    unique.add(b);
  }
  const bitCount = unique.size;
  if (bitCount <= EXPOSURE_SPARSE_THRESHOLD) {
    const sorted = [...unique].sort((a, b) => a - b);
    const payload = new Uint8Array(sorted.length * 2);
    const view = new DataView(payload.buffer);
    for (let i = 0; i < sorted.length; i++) {
      view.setUint16(i * 2, sorted[i]!, true);
    }
    return { segmentId, encoding: ENCODING_SPARSE_U16, payload, bitCount };
  }
  const payload = new Uint8Array(EXPOSURE_DENSE_BYTES);
  for (const b of unique) {
    payload[b >>> 3]! |= 1 << (b & 7);
  }
  return { segmentId, encoding: ENCODING_DENSE_BITSET, payload, bitCount };
}

/** Decode an encoded segment back to sorted local bit offsets (0..8191). */
export function decodeLocalBits(seg: Pick<EncodedSegment, 'encoding' | 'payload'>): number[] {
  if (seg.encoding === ENCODING_SPARSE_U16) {
    const count = Math.floor(seg.payload.byteLength / 2);
    const view = new DataView(seg.payload.buffer, seg.payload.byteOffset, seg.payload.byteLength);
    const out = new Array<number>(count);
    for (let i = 0; i < count; i++) out[i] = view.getUint16(i * 2, true);
    return out;
  }
  if (seg.encoding === ENCODING_DENSE_BITSET) {
    const out: number[] = [];
    for (let byteIdx = 0; byteIdx < seg.payload.length; byteIdx++) {
      const byte = seg.payload[byteIdx]!;
      if (!byte) continue;
      for (let bit = 0; bit < 8; bit++) {
        if (byte & (1 << bit)) out.push((byteIdx << 3) | bit);
      }
    }
    return out;
  }
  throw new Error(`unknown exposure segment encoding: ${String(seg.encoding)}`);
}

/** O(1) membership test for dense segments and O(log N) binary search for sparse segments (zero allocation). */
export function hasLocalBit(seg: Pick<EncodedSegment, 'encoding' | 'payload'>, localBit: number): boolean {
  if (localBit < 0 || localBit >= EXPOSURE_SEGMENT_BITS) return false;
  if (seg.encoding === ENCODING_DENSE_BITSET) {
    const byteIdx = localBit >>> 3;
    return byteIdx < seg.payload.length && (seg.payload[byteIdx]! & (1 << (localBit & 7))) !== 0;
  }
  const count = Math.floor(seg.payload.byteLength / 2);
  const view = new DataView(seg.payload.buffer, seg.payload.byteOffset, seg.payload.byteLength);
  let lo = 0;
  let hi = count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = view.getUint16(mid * 2, true);
    if (v === localBit) return true;
    if (v < localBit) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

/** Commutative, associative, idempotent union of two encoded segments for the same segmentId. */
export function mergeEncodedSegments(a: EncodedSegment, b: EncodedSegment): EncodedSegment {
  if (a.segmentId !== b.segmentId) {
    throw new Error(`cannot merge different segments ${a.segmentId} and ${b.segmentId}`);
  }
  // Fast path: both dense -> pure bitwise OR
  if (a.encoding === ENCODING_DENSE_BITSET && b.encoding === ENCODING_DENSE_BITSET) {
    const payload = new Uint8Array(EXPOSURE_DENSE_BYTES);
    let bitCount = 0;
    for (let i = 0; i < EXPOSURE_DENSE_BYTES; i++) {
      const v = (a.payload[i] ?? 0) | (b.payload[i] ?? 0);
      payload[i] = v;
      // Brian Kernighan popcount on byte
      let x = v;
      while (x) {
        x &= x - 1;
        bitCount++;
      }
    }
    return { segmentId: a.segmentId, encoding: ENCODING_DENSE_BITSET, payload, bitCount };
  }
  const union = new Set<number>(decodeLocalBits(a));
  for (const bit of decodeLocalBits(b)) union.add(bit);
  return encodeLocalBits(a.segmentId, union);
}

/** Partition a batch of numeric exposureIds into encoded segments. */
export function encodeExposureIds(exposureIds: Iterable<number>): Map<number, EncodedSegment> {
  const buckets = new Map<number, number[]>();
  for (const id of exposureIds) {
    const { segmentId, localBit } = segmentOf(id);
    let list = buckets.get(segmentId);
    if (!list) buckets.set(segmentId, (list = []));
    list.push(localBit);
  }
  const out = new Map<number, EncodedSegment>();
  for (const [segId, bits] of buckets) {
    out.set(segId, encodeLocalBits(segId, bits));
  }
  return out;
}

/** Check whether a player's segment map contains an exposureId. */
export function hasExposureId(segments: ReadonlyMap<number, EncodedSegment>, exposureId: number): boolean {
  const { segmentId, localBit } = segmentOf(exposureId);
  const seg = segments.get(segmentId);
  return seg ? hasLocalBit(seg, localBit) : false;
}

/**
 * Compute per-exposure seen counts across N multiplayer participants without destructively unioning
 * away the entire pool (D05: multiplayer familiarity balancing).
 */
export function countMultiplayerExposure(
  playerMaps: readonly ReadonlyMap<number, EncodedSegment>[],
  exposureIds: Iterable<number>,
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const id of exposureIds) {
    let seenBy = 0;
    for (const pm of playerMaps) {
      if (hasExposureId(pm, id)) seenBy++;
    }
    if (seenBy > 0) counts.set(id, seenBy);
  }
  return counts;
}
