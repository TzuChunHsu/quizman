import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
const root = resolve(import.meta.dirname, '../../..');
interface Asset {
  path: string;
  bytes: number;
  sha256: string;
}
interface Raster extends Asset {
  width: number;
  height: number;
}
const catalog = JSON.parse(readFileSync(resolve(root, 'art/manifest.json'), 'utf8')) as {
  items: { id: string; type: string; master: Asset; files: Record<string, Raster> }[];
};
function checked(file: Asset) {
  const data = readFileSync(resolve(root, file.path));
  expect(data.length, file.path).toBe(file.bytes);
  expect(createHash('sha256').update(data).digest('hex'), file.path).toBe(file.sha256);
  return data;
}
function size(data: Buffer) {
  if (data.toString('ascii', 1, 4) === 'PNG') return [data.readUInt32BE(16), data.readUInt32BE(20)];
  expect(data.toString('ascii', 8, 12)).toBe('WEBP');
  switch (data.toString('ascii', 12, 16)) {
    case 'VP8X':
      return [1 + data.readUIntLE(24, 3), 1 + data.readUIntLE(27, 3)];
    case 'VP8 ':
      return [data.readUInt16LE(26) & 16383, data.readUInt16LE(28) & 16383];
    default:
      throw Error('Unsupported WebP encoding');
  }
}
describe('launch catalog', () => {
  it('uses unique IDs', () => expect(new Set(catalog.items.map((i) => i.id)).size).toBe(catalog.items.length));
  it.each(catalog.items)('verifies $id originals and delivery sizes', (item) => {
    checked(item.master);
    for (const [variant, file] of Object.entries(item.files)) {
      const bytes = checked(file);
      expect(size(bytes), file.path).toEqual([file.width, file.height]);
      if (item.type === 'topic_cover' && variant === 'thumb') {
        const local = readFileSync(resolve(root, 'apps/mobile/assets/topics', item.id + '.thumb.webp'));
        expect(local.equals(bytes)).toBe(true);
      }
    }
  });
});
