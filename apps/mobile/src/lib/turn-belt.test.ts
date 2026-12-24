import { describe, expect, it } from 'vitest';
import { rollBelt, startBelt } from './turn-belt.logic';

const ids = (b: { at: number; plates: { k: number; id: string }[] }) =>
  Object.fromEntries(b.plates.map((p) => [p.k - b.at, p.id]));

describe('the belt of name plates', () => {
  it('shows who answers below and who is next above', () => {
    expect(ids(startBelt('a', 'b'))).toEqual({ 0: 'a', 1: 'b', 2: 'a' });
    expect(ids(startBelt('a', null))).toEqual({ 0: 'a' });
  });
  it('moves by one plate when the turn passes, and the old one leaves below', () => {
    const start = startBelt('a', 'b');
    const one = rollBelt(start, 'b', 'a');
    expect(one.at).toBe(1);
    expect(ids(one)).toEqual({ [-1]: 'a', 0: 'b', 1: 'a', 2: 'b' });
    // the plate that rolled down is the same one that waited above
    expect(start.plates.find((p) => p.id === 'b')!.k).toBe(one.plates.find((p) => p.k === one.at)!.k);
    expect(ids(rollBelt(one, 'a', 'b'))).toEqual({ [-1]: 'b', 0: 'a', 1: 'b', 2: 'a' });
  });
  it('stays the same object while nothing changes', () => {
    const b = rollBelt(startBelt('a', 'b'), 'b', 'a');
    expect(rollBelt(b, 'b', 'a')).toBe(b);
  });
  it('takes the next in line when the one who waited is out', () => {
    const b = startBelt('a', 'b');
    expect(ids(rollBelt(b, 'a', 'c', 'd'))).toEqual({ 0: 'a', 1: 'c', 2: 'd' });
    expect(ids(rollBelt(b, 'c', 'a'))).toEqual({ [-1]: 'a', 0: 'c', 1: 'a', 2: 'c' });
    // the last one standing
    expect(ids(rollBelt(b, 'a', null))).toEqual({ 0: 'a' });
  });
});
