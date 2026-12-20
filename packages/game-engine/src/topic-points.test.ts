import { it, expect } from 'vitest';
import { topicPoints, topicChest } from './topic';
it('bounds the speed bonus and ignores incorrect responses', () => {
  expect([0, 5000, 10000, 10001].map((ms) => topicPoints(true, ms, 10000))).toEqual([150, 125, 100, 100]);
  expect(topicPoints(false, 0, 10000)).toBe(0);
  expect(topicPoints(true, undefined, 10000)).toBe(100);
});
it('scales chest thresholds across challenge lengths', () => {
  for (const n of [10, 20, 30])
    expect([0, 74, 75, 100, 125, 150].map((v) => topicChest(n, n * v, [60, 80, 100]))).toEqual([0, 0, 1, 2, 3, 3]);
});
