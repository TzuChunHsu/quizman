import { describe, expect, it, vi } from 'vitest';
import { clearSharedCaches, SharedCache } from '../src/services/shared-cache';

const later = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

describe('answers shared by everybody in an isolate', () => {
  it('reads once until the time is over', async () => {
    const c = new SharedCache<number>(1000);
    let n = 0;
    const load = async () => ++n;
    expect(await c.get('a', 0, load)).toBe(1);
    expect(await c.get('a', 999, load)).toBe(1);
    expect(await c.get('b', 999, load)).toBe(2);
    expect(await c.get('a', 1000, load)).toBe(3);
    // a clock that went back does not make an answer from the future valid
    expect(await c.get('a', 500, load)).toBe(4);
  });

  it('lets one request read the new value while the others go on with the old one', async () => {
    const c = new SharedCache<string>(1000);
    await c.get('a', 0, async () => 'old');
    const reading = later<string>();
    const load = vi.fn(() => reading.promise);
    const first = c.get('a', 1000, load);
    expect(await c.get('a', 1001, load)).toBe('old');
    expect(await c.get('a', 1002, load)).toBe('old');
    expect(load).toHaveBeenCalledTimes(1);
    reading.resolve('new');
    expect(await first).toBe('new');
    expect(await c.get('a', 1003, load)).toBe('new');
  });

  it('never gives a value older than twice its time, and does not wait for a reader that is gone', async () => {
    const c = new SharedCache<string>(60_000);
    await c.get('a', 0, async () => 'old');
    void c.get('a', 60_000, () => new Promise<string>(() => undefined));
    expect(await c.get('a', 64_999, async () => 'new')).toBe('old');
    expect(await c.get('a', 65_001, async () => 'new')).toBe('new');
    await c.get('b', 0, async () => 'old');
    void c.get('b', 119_999, () => new Promise<string>(() => undefined));
    expect(await c.get('b', 120_001, async () => 'new')).toBe('new');
  });

  it('keeps no failure, drops the oldest entry when full and forgets everything on a new release', async () => {
    const c = new SharedCache<number>(1000, 2);
    await expect(c.get('a', 0, () => Promise.reject(new Error('database gone')))).rejects.toThrow('database gone');
    expect(await c.get('a', 0, async () => 1)).toBe(1);
    await c.get('b', 0, async () => 2);
    await c.get('c', 0, async () => 3);
    expect(c.peek('a', 1)).toBeUndefined();
    expect(c.peek('b', 1)).toBe(2);
    clearSharedCaches();
    expect(c.peek('b', 1)).toBeUndefined();
  });
});
