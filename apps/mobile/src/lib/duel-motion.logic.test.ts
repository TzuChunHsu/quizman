import { describe, expect, it } from 'vitest';
import { COIN_FLIGHT_MS, coinSides, coinStep, duelCoinDeadline, duelBeatKind } from './duel-motion.logic';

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

it('shows who has which face, throws, then lets the coin lie', () => {
  expect(coinSides('TAILS', 'me', 'me', 'them')).toEqual({ mine: 'TAILS', theirs: 'HEADS' });
  expect(coinSides('TAILS', 'them', 'me', 'them')).toEqual({ mine: 'HEADS', theirs: 'TAILS' });
  const landsAt = 10_000;
  expect(coinStep(landsAt - COIN_FLIGHT_MS - 1, landsAt)).toBe('stakes');
  expect(coinStep(landsAt - 1, landsAt)).toBe('flying');
  expect(coinStep(landsAt, landsAt)).toBe('landed');
});
