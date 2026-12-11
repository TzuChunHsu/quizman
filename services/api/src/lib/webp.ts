/**
 * Reads the size of a still WebP image from its header, without decoding it. The CMS only ever uploads WebP
 * (covers and their thumbnails), so anything else, an animation or a header that does not add up is refused.
 */
export interface WebpInfo {
  width: number;
  height: number;
  lossless: boolean;
}

const tag = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u24 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const u32 = (b: Uint8Array, at: number) => (u24(b, at) | (b[at + 3]! << 24)) >>> 0;

export function webpInfo(b: Uint8Array): WebpInfo | null {
  if (b.length < 30 || tag(b, 0) !== 'RIFF' || tag(b, 8) !== 'WEBP') return null;
  // the RIFF size counts everything after its own field; a truncated or padded file does not match
  if (u32(b, 4) + 8 !== b.length) return null;
  const chunk = tag(b, 12);
  if (chunk === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: u16(b, 26) & 0x3fff, height: u16(b, 28) & 0x3fff, lossless: false };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const width = 1 + (((b[22]! & 0x3f) << 8) | b[21]!);
    const height = 1 + (((b[24]! & 0x0f) << 10) | (b[23]! << 2) | ((b[22]! & 0xc0) >> 6));
    return { width, height, lossless: true };
  }
  if (chunk === 'VP8X') {
    const animated = (b[20]! & 0x02) !== 0;
    if (animated) return null;
    return { width: 1 + u24(b, 24), height: 1 + u24(b, 27), lossless: false };
  }
  return null;
}
