/**
 * Ranked fairness gate (KI-FAIR-01): the 600 ms canonical gap must stay within 5.00 percentage points.
 *
 * Reruns the canonical 20,000-match samples from reports/ranked-fairness-candidates.md on every test run, so a
 * scoring change that moves either result, or a weaker threshold, fails here. This is a simulation of an additive
 * receipt-time penalty, not real network or device acceptance, which stays an Owner gate.
 */
import { describe, expect, it } from 'vitest';
import { RANKED_MC_RULES, RANKED_TEXT_RULES, LAUNCH_MC_RULES } from '../pvp';
import { mcVariants, rttGap, textVariants, type SimVariant } from './pvp-sim';

const GATE_PP = 5;
const MATCHES = 20_000;
const mc = mcVariants()[3]!;
const text = textVariants()[1]!;

function canonicalGap(variant: SimVariant, baseline: SimVariant, meanResponseMs: number) {
  const gap = rttGap(variant, { accuracy: 0.72, meanResponseMs }, 0, 600, MATCHES, `20261209-rtt-${baseline.name}-600`);
  return Number(gap.gapPct.toFixed(2));
}

describe('ranked fairness at 600 ms', () => {
  it('simulates the shipped legacy rules, not a copy', () => {
    expect(mc.rules).toBe(RANKED_MC_RULES);
    expect(text.rules).toBe(RANKED_TEXT_RULES);
  });

  it('the legacy rules still miss the gate (MC 5.39, TEXT 5.20)', () => {
    const mcGap = canonicalGap(mc, mc, 5500);
    const textGap = canonicalGap(text, text, 8800);
    expect([mcGap, textGap]).toEqual([5.39, 5.2]);
    expect(Math.abs(mcGap)).toBeGreaterThan(GATE_PP);
    expect(Math.abs(textGap)).toBeGreaterThan(GATE_PP);
  });

  it('launch scoring meets the same 600 ms gate', () => {
    expect(Math.abs(canonicalGap({ name: 'launch', rules: LAUNCH_MC_RULES }, mc, 5500))).toBeLessThanOrEqual(GATE_PP);
  });
  it('the fairness-v1 candidates pass the unchanged gate (MC 4.66, TEXT 4.03)', () => {
    const mcCandidate = { name: 'MC candidate 150/75/0', rules: { ...mc.rules, speedBonuses: [150, 75, 0] } };
    const textCandidate = {
      name: 'TEXT candidate 12s/17s',
      rules: { ...text.rules, speedThresholdsMs: [12000, 17000] as [number, number] },
    };
    const mcGap = canonicalGap(mcCandidate, mc, 5500);
    const textGap = canonicalGap(textCandidate, text, 8800);
    expect([mcGap, textGap]).toEqual([4.66, 4.03]);
    expect(Math.abs(mcGap)).toBeLessThanOrEqual(GATE_PP);
    expect(Math.abs(textGap)).toBeLessThanOrEqual(GATE_PP);
  });
});
