/**
 * Offline policy comparison only. No release flags, defaults, or scoring are changed.
 * From packages/game-engine: node --import tsx src/sim/ranked-fairness-candidates.ts
 */
import { validatePvpRules } from '../pvp';
import { mcVariants, rttGap, simulatePvp, textVariants, type SimVariant } from './pvp-sim';

const legacyMatches = 20_000;
const confirmMatches = 200_000;
const gatePp = 5;
const mc = mcVariants()[3]!;
const text = textVariants()[1]!;
const groups: { baseline: SimVariant; candidate: SimVariant; meanResponseMs: number }[] = [
  {
    baseline: mc,
    candidate: { name: 'MC candidate 150/75/0', rules: { ...mc.rules, speedBonuses: [150, 75, 0] } },
    meanResponseMs: 5500,
  },
  {
    baseline: text,
    candidate: { name: 'TEXT candidate 12s/17s', rules: { ...text.rules, speedThresholdsMs: [12000, 17000] } },
    meanResponseMs: 8800,
  },
];

function percent(fraction: number) {
  return (100 * fraction).toFixed(2);
}

console.log('Canonical seed 20261209 (20,000); independent seed 20261216 (200,000) per delay and rule set.');
console.log('Delay is an additive receipt-time penalty, not measured queue RTT.');
console.log(
  '| Rule set | Extra delay (ms) | Canonical gap (pp) | Canonical gate | Independent gap (pp), 95% CI | Independent A/B/draw (%) |',
);
console.log('|---|---:|---:|---|---:|---:|');
const guards: string[] = [];
for (const { baseline, candidate, meanResponseMs } of groups) {
  const skill = { accuracy: 0.72, meanResponseMs };
  for (const variant of [baseline, candidate]) {
    const errors = validatePvpRules(variant.rules);
    if (errors.length) throw new Error(errors.join('; '));
    for (const delay of [0, 100, 300, 400, 600]) {
      // Share the original baseline seed labels across variants to compare the same simulated games.
      const legacySeed = `20261209-rtt-${baseline.name}-${delay}`;
      const confirmSeed = `20261216-confirm-${baseline.name}-${delay}`;
      const legacy = rttGap(variant, skill, 0, delay, legacyMatches, legacySeed);
      const confirm = rttGap(variant, skill, 0, delay, confirmMatches, confirmSeed);
      // A signed match outcome takes +1 (A wins), -1 (B wins), or 0 (draw).
      const variance = confirm.winA + confirm.winB - (confirm.gapPct / 100) ** 2;
      const halfPp = 196 * Math.sqrt(variance / confirmMatches);
      const verdict = Math.abs(legacy.gapPct) <= gatePp ? 'PASS' : 'FAIL';
      console.log(
        `| ${variant.name} | ${delay} | ${legacy.gapPct.toFixed(2)} | ${verdict} | ${confirm.gapPct.toFixed(2)} ± ${halfPp.toFixed(2)} | ${percent(confirm.winA)} / ${percent(confirm.winB)} / ${percent(confirm.draw)} |`,
      );
    }
    const guard = simulatePvp(
      variant,
      { ...skill, rttMs: 0 },
      { ...skill, rttMs: 600 },
      legacyMatches,
      `20261209-rtt-${baseline.name}-600`,
    );
    const sameSkill = simulatePvp(
      variant,
      { ...skill, rttMs: 50 },
      { ...skill, rttMs: 50 },
      legacyMatches,
      `20261209-${baseline.name}-equal 72%`,
    );
    guards.push(
      `| ${variant.name} | ${percent(sameSkill.tieRate)} | ${percent(guard.tieRate)} | ${percent(guard.moreCorrectWinRate)} | ${percent(guard.comebackAfterQ8Rate)} | ${guard.meanAbsScoreDiff.toFixed(0)} | ${guard.maxScore} |`,
    );
  }
}
console.log('');
console.log(
  '| Rule set | Equal-delay draw (%) | 600 ms draw (%) | More-correct wins (%) | Q8 leader loses (%) | Mean absolute score gap | Max observed score |',
);
console.log('|---|---:|---:|---:|---:|---:|---:|');
for (const row of guards) console.log(row);
