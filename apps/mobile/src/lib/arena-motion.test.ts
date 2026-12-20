import { describe, expect, it } from 'vitest';
import { lockBeat, revealBeat } from './arena-motion.logic';

describe('arena motion events', () => {
  it('accepts only an authoritative lock for the current question', () => {
    expect(lockBeat(3, 4, true, false)).toBeNull();
    expect(lockBeat(4, 4, true, false)).toEqual({ key: '4:self', side: 'self' });
  });

  it('keeps opponent motion muted when the player hides it', () => {
    expect(lockBeat(4, 4, false, true)).toBeNull();
    expect(lockBeat(4, 4, false, false)).toEqual({ key: '4:rival', side: 'rival' });
  });

  it('does not replay reveal motion from restored or stale state', () => {
    expect(revealBeat(4, null, true)).toBeNull();
    expect(revealBeat(4, { question: 3, overtook: true, brokeStreak: false }, true)).toBeNull();
  });

  it('allows one priority effect for a confirmed live reveal', () => {
    const turn = { question: 4, overtook: true, brokeStreak: true };
    expect(revealBeat(4, turn, true)).toEqual({ key: '4:reveal', tone: 'swing' });
    expect(revealBeat(4, { ...turn, overtook: false }, true)).toEqual({ key: '4:reveal', tone: 'break' });
    expect(revealBeat(4, { ...turn, overtook: false, brokeStreak: false }, false)).toEqual({
      key: '4:reveal',
      tone: 'miss',
    });
  });
});
