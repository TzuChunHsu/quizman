import { describe, expect, it } from 'vitest';
import { isRoomCode, normalizeRoomCode, playerSteps, secondsText } from './room.logic';

describe('friend-room form', () => {
  it('upper-cases room codes and drops characters the server never issues', () => {
    expect(normalizeRoomCode('ab c2d9')).toBe('ABC2D9');
    expect(normalizeRoomCode('io01xyzw7')).toBe('XYZW7');
    expect(normalizeRoomCode('abcdefgh')).toBe('ABCDEF');
    expect(isRoomCode('ABC2D9')).toBe(true);
    expect(isRoomCode('ABC1D9')).toBe(false);
  });

  it('offers seat limits from 2 to the published maximum', () => {
    expect(playerSteps(12)).toEqual([2, 4, 6, 8, 10, 12]);
    expect(playerSteps(7)).toEqual([2, 4, 6, 7]);
    expect(playerSteps(2)).toEqual([2]);
    expect(playerSteps(40)).toEqual([2, 4, 6, 8, 10, 12]);
  });

  it('prints times in whole seconds', () => {
    expect(secondsText(15_000)).toBe('15 秒');
  });
});
