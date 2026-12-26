import { DEFAULT_RIVALS, RivalRulesSchema } from '@ka/shared';
import { seededRng } from '@ka/game-engine';
import { expect, it } from 'vitest';
import { ability, drawRival } from './rival';

it('interpolates, saturates, and never gets weaker at a rating boundary', () => {
  const r = DEFAULT_RIVALS;
  expect(ability(r, 1200).normal).toBeCloseTo(65.97, 2);
  expect(ability(r, 0)).toEqual(ability(r, 600));
  expect(ability(r, 5000)).toEqual(ability(r, 2100));
  for (let x = 601; x <= 2100; x++) {
    const l = ability(r, x - 1),
      h = ability(r, x);
    expect(
      h.easy >= l.easy &&
        h.normal >= l.normal &&
        h.hard >= l.hard &&
        h.skip >= l.skip &&
        h.mc <= l.mc &&
        h.recall <= l.recall &&
        h.typing <= l.typing,
    ).toBe(true);
  }
  expect(RivalRulesSchema.safeParse({ ...r, curve: [...r.curve].reverse() }).success).toBe(false);
});
it('bounds the gap and excludes recently met profiles', () => {
  const rng = seededRng(20),
    recent: number[] = [];
  const ids = new Set<number>();
  for (let i = 0; i < 10000; i++) {
    const b = drawRival(DEFAULT_RIVALS, 1300, rng, recent);
    if (Math.abs(b.rating - 1300) > 120 || recent.includes(b.id)) throw new Error('invalid rival');
    ids.add(b.id);
    recent.unshift(b.id);
    recent.splice(20);
  }
  expect(ids.size).toBe(500);
});
