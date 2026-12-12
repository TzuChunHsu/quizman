/**
 * Fixed-size binary records that a query packs with PostgreSQL's uuid_send / int2send / int8send, base64 encodes per
 * record and concatenates with string_agg(..., ''). encode() pads each record to whole 4-character groups, so records
 * split at a fixed width. About 40% of the bytes of the same values as text columns or JSON.
 */
export function unpackBase64(packed: string, recordBytes: number): Uint8Array[] {
  const text = packed.replace(/\s+/g, '');
  const chunk = Math.ceil(recordBytes / 3) * 4;
  const out: Uint8Array[] = [];
  for (let i = 0; i < text.length; i += chunk) {
    const bin = atob(text.slice(i, i + chunk));
    if (bin.length !== recordBytes) throw new Error('bad packed record');
    const b = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) b[j] = bin.charCodeAt(j);
    out.push(b);
  }
  return out;
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

/** The uuid at byte offset o, in PostgreSQL's text form. */
export function uuidAt(b: Uint8Array, o: number): string {
  let s = '';
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) s += '-';
    s += HEX[b[o + i]!];
  }
  return s;
}

/** Signed big-endian 16-bit integer at byte offset o. */
export function int16At(b: Uint8Array, o: number): number {
  const v = b[o]! * 256 + b[o + 1]!;
  return v >= 0x8000 ? v - 0x10000 : v;
}

/** Signed big-endian 64-bit integer at byte offset o (callers keep values within the safe integer range). */
export function int64At(b: Uint8Array, o: number): number {
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < 4; i++) hi = hi * 256 + b[o + i]!;
  for (let i = 4; i < 8; i++) lo = lo * 256 + b[o + i]!;
  if (hi >= 0x80000000) hi -= 0x100000000;
  return hi * 4294967296 + lo;
}
