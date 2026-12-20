import { describe, expect, it } from 'vitest';
import { duelCoinDeadline, duelBeatKind } from './duel-motion.logic';

describe('duel stage motion', () => {
  it('makes the tiebreak reveal end at the server-aligned point inside the leg break', () => {
    expect(duelCoinDeadline(15_000, 5_000, 2_000)).toBe(12_000);
    expect(duelCoinDeadline(15_000, 1_000, 2_000)).toBe(15_000);
    expect(duelCoinDeadline(null, 5_000, 2_000)).toBeNull();
    expect(duelCoinDeadline(15_000, 5_000, 0)).toBeNull();
  });

  it('separates input ownership, leg breaks and the deciding toss', () => {
    expect(duelBeatKind('HANDOFF', true, false)).toBe('your-handoff');
    expect(duelBeatKind('HANDOFF', false, false)).toBe('their-handoff');
    expect(duelBeatKind('LEG_BREAK', false, false)).toBe('leg');
    expect(duelBeatKind('LEG_BREAK', false, true)).toBe('tiebreak');
    expect(duelBeatKind('TURN', true, false)).toBe('none');
  });
});
