import { describe, expect, it } from 'vitest';
import { WeightedCache } from '../src/services/weighted-cache';

describe('WeightedCache', () => {
  it('counts each key once when fills overlap and refreshes recency on reads', () => {
    const cache = new WeightedCache<string>(4, 100);
    cache.set('first', 'first', 2, 20);
    cache.set('second', 'second', 2, 20);
    cache.set('first', 'updated', 2, 20);
    expect(cache.has('second')).toBe(true);
    expect(cache.get('second')).toBe('second');
    cache.set('third', 'third', 2, 20);
    expect(cache.has('first')).toBe(false);
    expect(cache.has('second')).toBe(true);
  });

  it('bounds bytes for empty and large values, and resets its weights on clear', () => {
    const cache = new WeightedCache<string>(4, 100);
    cache.set('empty one', '', 0, 40);
    cache.set('empty two', '', 0, 40);
    cache.set('full', 'full', 2, 40);
    expect(cache.has('empty one')).toBe(false);
    expect(cache.has('empty two')).toBe(true);
    cache.set('oversized', 'oversized', 1, 101);
    expect(cache.get('oversized')).toBeUndefined();
    expect(cache.get('full')).toBe('full');
    cache.clear();
    expect(cache.has('full')).toBe(false);
    cache.set('fits', 'fits', 4, 100);
    expect(cache.get('fits')).toBe('fits');
  });
});
