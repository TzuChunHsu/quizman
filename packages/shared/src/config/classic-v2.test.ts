import { describe, it, expect } from 'vitest';
import { ClassicV2, stageIncome, chestIncome, rarityIndex } from './classic-v2';
import example from '../../../../infra/directus/classic-v2.example.json';
import { resolveConfig } from './resolve';
const p = ClassicV2.parse(example.rewards.classicV2);
describe('Classic V2', () => {
  it('isolates legacy releases, validates the preset and rejects invalid odds', () => {
    expect(resolveConfig({}).rewards.classicV2).toBeUndefined();
    expect(resolveConfig(example as never).classic.stages.at(-1)?.quota.HARD).toBe(5);
    expect(ClassicV2.safeParse({ ...p, tiers: [{ ...p.tiers[0], rates: [9900, 100, 1] }] }).success).toBe(false);
  });
  it('all 10000 independent draws match each published tier exactly', () => {
    for (const t of p.tiers) {
      const hits = [0, 0, 0];
      for (let n = 0; n < 10000; n++) {
        const index = rarityIndex(t.rates, n);
        if (index >= 0) hits[index] = hits[index]! + 1;
      }
      expect(hits).toEqual(t.rates);
    }
  });
  it('continues paying on repeated runs without consuming any future bonus', () => {
    expect(stageIncome(1, p).coins).toBe(2);
    expect(chestIncome(p, 3, 0, 15, true, true).awarded).toBe(30);
    expect(chestIncome(p, 30, 999, 15, true, true).awarded).toBe(72);
    expect(chestIncome(p, 60, 999, 0, false, false).awarded).toBe(100);
  });
});
