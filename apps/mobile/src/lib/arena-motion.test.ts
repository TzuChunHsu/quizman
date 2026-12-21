import { describe, expect, it } from 'vitest';
import { lockBeat } from './arena-motion.logic';

describe('arena motion events', () => {
  it('accepts only an authoritative lock for the current question', () => {
    expect(lockBeat(3, 4, true, false)).toBeNull();
    expect(lockBeat(4, 4, true, false)).toEqual({ key: '4:self', side: 'self' });
  });

  it('keeps opponent motion muted when the player hides it', () => {
    expect(lockBeat(4, 4, false, true)).toBeNull();
    expect(lockBeat(4, 4, false, false)).toEqual({ key: '4:rival', side: 'rival' });
  });
});
