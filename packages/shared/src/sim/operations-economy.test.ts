import { describe, expect, it } from 'vitest';
import { meanOperations, OPS_BUDGET, PROFILES, simulateOperations } from './operations-economy';

describe('operations economy model', () => {
  it('is reproducible for a seed', () => {
    const p = PROFILES[0]!;
    expect(simulateOperations(p, 28, 'x')).toEqual(simulateOperations(p, 28, 'x'));
  });
  it('keeps both players inside the budget', () => {
    const [normal, heavy] = ['normal', 'heavy'].map((n) =>
      meanOperations(PROFILES.find((p) => p.name === n)!, 84, '20261218'),
    );
    expect(normal!.coinsPerDay).toBeGreaterThanOrEqual(OPS_BUDGET.normal.min);
    expect(normal!.coinsPerDay).toBeLessThanOrEqual(OPS_BUDGET.normal.max);
    expect(heavy!.coinsPerDay).toBeLessThanOrEqual(OPS_BUDGET.heavy.max);
    expect(Math.abs(normal!.gemsPer30Days / OPS_BUDGET.freeGemsPer30Days - 1)).toBeLessThanOrEqual(0.3);
  });
  it('lets the normal player open the daily chest on more than half of the days', () => {
    const normal = meanOperations(PROFILES[0]!, 84, 'chest');
    expect(normal.dailyChestsDone).toBeGreaterThan(42);
    expect(normal.weeklyChestsDone).toBeGreaterThan(2);
  });
  it('pays no 汪鑽 from single missions', () => {
    for (const p of PROFILES) {
      const r = simulateOperations(p, 28, 'gems');
      expect(r.gemSources['daily missions']).toBe(0);
      expect(r.gemSources['weekly missions']).toBe(0);
    }
  });
});
