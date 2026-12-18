import { describe, expect, it } from 'vitest';
import { OPS_BUDGET, PROFILES, simulateOperations } from './operations-economy';

describe('operations economy model', () => {
  it('is reproducible for a seed', () => {
    const p = PROFILES[0]!;
    expect(simulateOperations(p, 28, 'x')).toEqual(simulateOperations(p, 28, 'x'));
  });
  it('keeps the normal player inside the §3 coin band', () => {
    const normal = simulateOperations(PROFILES.find((p) => p.name === 'normal')!, 84, '20261218');
    expect(normal.coinsPerDay).toBeGreaterThanOrEqual(OPS_BUDGET.normal.min);
    expect(normal.coinsPerDay).toBeLessThanOrEqual(OPS_BUDGET.normal.max);
  });
  it('pays no 汪鑽 from single missions', () => {
    for (const p of PROFILES) {
      const r = simulateOperations(p, 28, 'gems');
      expect(r.gemSources['daily missions']).toBe(0);
      expect(r.gemSources['weekly missions']).toBe(0);
    }
  });
});
