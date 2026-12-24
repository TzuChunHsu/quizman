import { describe, expect, it } from 'vitest';
import { LruPool, retirePlayer } from './audio-pool.logic';

const pool = (cap: number, pinned: string[] = []) => {
  const disposed: string[] = [];
  const p = new LruPool<string, string>(
    cap,
    new Set(pinned),
    (k) => `player:${k}`,
    (v) => disposed.push(v),
  );
  return { p, disposed };
};

describe('sound-effect pool', () => {
  it('evicts the least recently used player past the cap', () => {
    const { p, disposed } = pool(3);
    p.get('a');
    p.get('b');
    p.get('c');
    p.get('a'); // a is now most recent
    p.get('d');
    expect(disposed).toEqual(['player:b']);
    expect(p.size).toBe(3);
    expect(p.peek('b')).toBeUndefined();
    expect(p.get('a')).toBe('player:a');
  });
  it('never evicts pinned cues and releases the rest on demand', () => {
    const { p, disposed } = pool(2, ['lock']);
    p.get('lock');
    p.get('x');
    p.get('y');
    expect(disposed).toEqual(['player:x']);
    expect(p.peek('lock')).toBe('player:lock');
    p.releaseUnpinned();
    expect(disposed).toEqual(['player:x', 'player:y']);
    expect(p.size).toBe(1);
    p.clear();
    expect(disposed).toContain('player:lock');
    expect(p.size).toBe(0);
  });
  it('keeps working when a player fails to release', () => {
    const p = new LruPool<string, string>(
      1,
      new Set(),
      (k) => k,
      () => {
        throw new Error('gone');
      },
    );
    p.get('a');
    expect(() => p.get('b')).not.toThrow();
    expect(p.size).toBe(1);
  });
});

describe('retiring a player', () => {
  it('stops the sound before it lets go of the native player', () => {
    const steps: string[] = [];
    retirePlayer({
      pause: () => steps.push('pause'),
      remove: () => steps.push('remove'),
      release: () => steps.push('release'),
    });
    expect(steps).toEqual(['pause', 'remove', 'release']);
  });
  it('still releases a player that refuses to pause', () => {
    const steps: string[] = [];
    retirePlayer({
      pause: () => {
        throw new Error('already released');
      },
      remove: () => steps.push('remove'),
      release: () => steps.push('release'),
    });
    expect(steps).toEqual(['remove', 'release']);
  });
});
