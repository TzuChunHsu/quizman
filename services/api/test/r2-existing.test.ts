import { describe, expect, it } from 'vitest';
import { listExisting, r2MediaStore } from '../src/env';

/** A list-only fake bucket that pages like R2 (at most `limit` keys per call, sorted, cursor = last key). */
function fakeBucket(keys: string[]) {
  const sorted = [...keys].sort();
  const calls: string[] = [];
  return {
    calls,
    async list({ prefix = '', cursor, limit = 1000 }: { prefix?: string; cursor?: string; limit?: number }) {
      calls.push(prefix);
      const all = sorted.filter((k) => k.startsWith(prefix) && (!cursor || k > cursor));
      const objects = all.slice(0, Math.min(limit, 1000)).map((key) => ({ key }));
      const truncated = all.length > objects.length;
      return { objects, truncated, ...(truncated ? { cursor: objects[objects.length - 1]!.key } : {}) };
    },
  };
}

const hex = (n: number) => n.toString(16).padStart(64, '0').split('').reverse().join('');

describe('listExisting', () => {
  it('finds thousands of files with a few list calls per prefix, and reports the missing ones as absent', async () => {
    const stored = Array.from({ length: 2600 }, (_, i) => `${hex(i)}.webp`);
    const bucket = fakeBucket([...stored, 'other/source.png']);
    const wanted = [...stored, `${hex(9999)}.webp`];
    const found = await listExisting(bucket, wanted);
    expect(found.size).toBe(2600);
    expect(found.has(`${hex(9999)}.webp`)).toBe(false);
    // 16 hex prefixes, a few pages each: far below one call per file
    expect(bucket.calls.length).toBeLessThan(40);
  });

  it('is exposed on the R2 media store only when the bucket can list', async () => {
    const base = { get: async () => null, head: async () => null, put: async () => null };
    expect(r2MediaStore(base).existing).toBeUndefined();
    const store = r2MediaStore({ ...base, ...fakeBucket(['a1.webp']) });
    expect(await store.existing!(['a1.webp', 'b2.webp'])).toEqual(new Set(['a1.webp']));
  });
});
