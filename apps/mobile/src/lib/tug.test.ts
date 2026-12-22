import { describe, expect, it } from 'vitest';
import { poseAt, ropeLine, tugState } from './tug.logic';

describe('tug of war', () => {
  it('lets the reveal decide who drags whom', () => {
    const phase = { playing: true, puller: 'mine' as const, share: 0.4 };
    expect(tugState('mine', phase)).toBe('power');
    expect(tugState('theirs', phase)).toBe('slip');
    expect(tugState('theirs', { ...phase, puller: 'both' })).toBe('power');
  });
  it('strains while a question is open and shows who is losing', () => {
    expect(tugState('mine', { playing: true, puller: null, share: 0.5 })).toBe('strain');
    expect(tugState('mine', { playing: true, puller: null, share: 0.2 })).toBe('slip');
    expect(tugState('theirs', { playing: true, puller: null, share: 0.2 })).toBe('power');
    expect(tugState('mine', { playing: false, puller: null, share: 0.2 })).toBe('ready');
  });
  it('only uses poses that exist', () => {
    for (const s of ['strain', 'power', 'slip', 'ready'] as const)
      for (let i = 0; i < 20; i++) expect(poseAt(s, i, 3)).toBeLessThan(8);
  });
  it('runs the rope from mouth to mouth', () => {
    const r = ropeLine({ x: 100, y: 50 }, { x: 200, y: 50 });
    expect(r).toEqual({ left: 100, top: 50, length: 100, turn: 0 });
    expect(ropeLine({ x: 0, y: 0 }, { x: 30, y: 30 }).turn).toBeCloseTo(45);
  });
});
