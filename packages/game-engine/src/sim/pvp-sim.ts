/**
 * Reproducible competitive-balance simulation (plan §03.2, §12, T00-04, T00-V14-02, T00-V15-01).
 * This is a MODEL, not player data: independent Bernoulli correctness per question with
 * per-difficulty adjustment, log-normal-ish response times, additive network RTT.
 */
import { randomFloat, seededRng, type Rng } from '../rng';
import { RANKED_MC_RULES, RANKED_TEXT_RULES, scoreMatch, type PvpScoringRules } from '../pvp';
import type { JudgedAnswer } from '../types';

export interface SimPlayer {
  accuracy: number; // base probability correct on NORMAL
  meanResponseMs: number; // human think time median
  rttMs: number; // extra one-way delay applied to receipt time
}

export interface SimVariant {
  name: string;
  rules: PvpScoringRules;
}

export function mcVariants(): SimVariant[] {
  const base = RANKED_MC_RULES;
  return [
    {
      name: 'MC fixed 1000',
      rules: { ...base, speedEnabled: false, comboThresholds: [], comboBonuses: [], climaxTenths: [] },
    },
    { name: 'MC speed', rules: { ...base, comboThresholds: [], comboBonuses: [], climaxTenths: [] } },
    { name: 'MC speed+combo', rules: { ...base, climaxTenths: [] } },
    { name: 'MC full (v1.1 additive)', rules: base },
  ];
}

export function textVariants(): SimVariant[] {
  return [
    { name: 'TEXT final ×1.0', rules: { ...RANKED_TEXT_RULES, climaxTenths: [] } },
    { name: 'TEXT final ×1.5 (v1.5)', rules: RANKED_TEXT_RULES },
  ];
}

const DIFF_MIX: { p: number; delta: number }[] = [
  { p: 0.4, delta: +0.12 }, // EASY
  { p: 0.45, delta: 0 }, // NORMAL
  { p: 0.15, delta: -0.2 }, // HARD
];

function sampleDifficultyDelta(rng: Rng): number {
  const x = randomFloat(rng);
  let acc = 0;
  for (const d of DIFF_MIX) {
    acc += d.p;
    if (x < acc) return d.delta;
  }
  return 0;
}

function sampleResponse(rng: Rng, mean: number): number {
  // Box–Muller normal on log scale, sigma 0.45
  const u = Math.max(1e-12, randomFloat(rng));
  const v = randomFloat(rng);
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.round(mean * Math.exp(0.45 * z - 0.1));
}

function playOne(rng: Rng, rules: PvpScoringRules, p: SimPlayer, diffs: number[]): JudgedAnswer[] {
  return diffs.map((d) => {
    const correct = randomFloat(rng) < Math.min(0.99, Math.max(0.01, p.accuracy + d));
    const elapsed = sampleResponse(rng, p.meanResponseMs) + p.rttMs;
    if (elapsed > rules.answerTimeMs) return { correct: false, kind: 'TIMEOUT', limitMs: rules.answerTimeMs };
    return {
      correct,
      kind: rules.answerMode === 'MULTIPLE_CHOICE' ? 'OPTION' : 'TEXT',
      elapsedMs: elapsed,
      limitMs: rules.answerTimeMs,
    };
  });
}

export interface PvpSimReport {
  variant: string;
  matches: number;
  tieRate: number;
  moreCorrectWinRate: number; // among non-tied matches where correct counts differ
  fewerCorrectWinRate: number;
  comebackAfterQ8Rate: number; // leader after 8 questions loses
  meanAbsScoreDiff: number;
  maxScore: number;
}

export function simulatePvp(
  variant: SimVariant,
  a: SimPlayer,
  b: SimPlayer,
  matches: number,
  seed: number | string,
): PvpSimReport {
  const rng = seededRng(seed);
  let ties = 0,
    moreCorrectWins = 0,
    fewerCorrectWins = 0,
    differentCorrect = 0,
    comebacks = 0,
    leaderAfter8 = 0,
    absDiff = 0,
    maxScore = 0;
  for (let m = 0; m < matches; m++) {
    const diffs = Array.from({ length: variant.rules.questionCount }, () => sampleDifficultyDelta(rng));
    const sa = scoreMatch(variant.rules, playOne(rng, variant.rules, a, diffs));
    const sb = scoreMatch(variant.rules, playOne(rng, variant.rules, b, diffs));
    maxScore = Math.max(maxScore, sa.total, sb.total);
    absDiff += Math.abs(sa.total - sb.total);
    if (sa.total === sb.total) ties++;
    else if (sa.correct !== sb.correct) {
      differentCorrect++;
      const aWins = sa.total > sb.total;
      if (aWins === sa.correct > sb.correct) moreCorrectWins++;
      else fewerCorrectWins++;
    }
    const a8 = sa.perQuestion.slice(0, 8).reduce((x, q) => x + q.total, 0);
    const b8 = sb.perQuestion.slice(0, 8).reduce((x, q) => x + q.total, 0);
    if (a8 !== b8) {
      leaderAfter8++;
      const aLed = a8 > b8;
      if ((aLed && sa.total < sb.total) || (!aLed && sb.total < sa.total)) comebacks++;
    }
  }
  return {
    variant: variant.name,
    matches,
    tieRate: ties / matches,
    moreCorrectWinRate: differentCorrect ? moreCorrectWins / differentCorrect : NaN,
    fewerCorrectWinRate: differentCorrect ? fewerCorrectWins / differentCorrect : NaN,
    comebackAfterQ8Rate: leaderAfter8 ? comebacks / leaderAfter8 : NaN,
    meanAbsScoreDiff: absDiff / matches,
    maxScore,
  };
}

/** RTT fairness: same skill, different RTT — win-rate gap (percentage points). */
export function rttGap(
  variant: SimVariant,
  skill: Omit<SimPlayer, 'rttMs'>,
  rttA: number,
  rttB: number,
  matches: number,
  seed: number | string,
) {
  const r = simulateWinRate(variant, { ...skill, rttMs: rttA }, { ...skill, rttMs: rttB }, matches, seed);
  return {
    variant: variant.name,
    rttA,
    rttB,
    winA: r.winA,
    winB: r.winB,
    draw: r.draw,
    gapPct: (r.winA - r.winB) * 100,
  };
}

export function simulateWinRate(
  variant: SimVariant,
  a: SimPlayer,
  b: SimPlayer,
  matches: number,
  seed: number | string,
) {
  const rng = seededRng(seed);
  let wa = 0,
    wb = 0,
    d = 0;
  for (let m = 0; m < matches; m++) {
    const diffs = Array.from({ length: variant.rules.questionCount }, () => sampleDifficultyDelta(rng));
    const sa = scoreMatch(variant.rules, playOne(rng, variant.rules, a, diffs)).total;
    const sb = scoreMatch(variant.rules, playOne(rng, variant.rules, b, diffs)).total;
    if (sa > sb) wa++;
    else if (sb > sa) wb++;
    else d++;
  }
  return { winA: wa / matches, winB: wb / matches, draw: d / matches };
}
