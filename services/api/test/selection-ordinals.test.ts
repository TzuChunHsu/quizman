import { seededRng } from '@ka/game-engine';
import { expect, it } from 'vitest';
import { drawOrdinalSlots } from '../src/services/selection-ordinals';

it('addresses each sampled bucket uniformly without replacement, separately by cell', () => {
  const cells = [
    { difficulty: 'EASY', category: 'a', population: 3 },
    { difficulty: 'NORMAL', category: 'b', population: 100_000 },
  ];
  const draw = drawOrdinalSlots(cells, 20, seededRng(22));
  expect(draw).not.toBeNull();
  const easy = draw!.filter((s) => s.difficulty === 'EASY').map((s) => s.ordinal);
  const normal = draw!.filter((s) => s.difficulty === 'NORMAL').map((s) => s.ordinal);
  expect(new Set(easy)).toEqual(new Set([0, 1, 2]));
  expect(new Set(normal).size).toBe(20);
  expect(normal.every((i) => i >= 0 && i < 100_000)).toBe(true);
  expect(drawOrdinalSlots(cells, 20, seededRng(22))).toEqual(draw);
});

it('declines an oversized or invalid catalog sample before allocating it', () => {
  expect(drawOrdinalSlots([], 20, seededRng(1))).toEqual([]);
  expect(drawOrdinalSlots([{ difficulty: 'EASY', category: 'a', population: 0 }], 20, seededRng(1))).toBeNull();
  const cells = Array.from({ length: 100 }, (_, i) => ({ difficulty: 'EASY', category: 'x' + i, population: 40 }));
  expect(drawOrdinalSlots(cells, 32, seededRng(1))).toBeNull();
});
