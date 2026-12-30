/**
 * Multiplayer / ranked scoring (plan §03, §03.2, §03.3, §19.2).
 * Launch MC: 1000 + speed + combo + last-question fixed bonus, max 2,325/question, 13,650/match.
 * Legacy constants retain the multiplier formulas for immutable releases and historical fairness fixtures.
 */
import { divRoundHalfUp } from './math';
import type { AnswerMode, JudgedAnswer } from './types';

export interface PvpScoringRules {
  answerMode: AnswerMode;
  questionCount: number;
  answerTimeMs: number;
  baseScore: number;
  /** ascending exclusive upper bounds for speed buckets, ms; bonuses.length = thresholds.length + 1 */
  speedThresholdsMs: number[];
  speedBonuses: number[];
  /** streak thresholds (ascending) and their flat bonuses; empty = presentation-only combo */
  comboThresholds: number[];
  comboBonuses: number[];
  /** multipliers ×10 for the final k questions, e.g. [15, 20] = Q(n-1) 1.5×, Q(n) 2.0× */
  climaxTenths: number[];
  climaxAppliesTo: 'BASE_AND_SPEED' | 'BASE_ONLY';
  speedEnabled: boolean;
  /** Flat extra for a correct last answer; never multiplies speed or combo. */
  finalBonusPoints?: number;
}

export const RANKED_MC_RULES: PvpScoringRules = {
  answerMode: 'MULTIPLE_CHOICE',
  questionCount: 10,
  answerTimeMs: 15_000,
  baseScore: 1000,
  speedThresholdsMs: [3000, 7000],
  speedBonuses: [200, 100, 0],
  comboThresholds: [3, 5],
  comboBonuses: [200, 500],
  climaxTenths: [15, 20],
  climaxAppliesTo: 'BASE_AND_SPEED',
  speedEnabled: true,
};

export const RANKED_TEXT_RULES: PvpScoringRules = {
  answerMode: 'TEXT_ENTRY',
  questionCount: 10,
  answerTimeMs: 20_000,
  baseScore: 1000,
  speedThresholdsMs: [8000, 16000],
  speedBonuses: [100, 50, 0],
  comboThresholds: [],
  comboBonuses: [],
  climaxTenths: [15],
  climaxAppliesTo: 'BASE_ONLY',
  speedEnabled: true,
};

export const LAUNCH_MC_RULES: PvpScoringRules = {
  ...RANKED_MC_RULES,
  speedThresholdsMs: [2500, 10000, 13000],
  speedBonuses: [125, 100, 50, 0],
  comboBonuses: [100, 200],
  climaxTenths: [],
  climaxAppliesTo: 'BASE_ONLY',
  finalBonusPoints: 1000,
};

export const LAUNCH_TEXT_RULES: PvpScoringRules = {
  ...RANKED_TEXT_RULES,
  climaxTenths: [],
  finalBonusPoints: 300,
};

export function validatePvpRules(r: PvpScoringRules): string[] {
  const errs: string[] = [];
  if (r.speedBonuses.length !== r.speedThresholdsMs.length + 1) errs.push('speedBonuses length must be thresholds+1');
  for (let i = 1; i < r.speedThresholdsMs.length; i++)
    if (r.speedThresholdsMs[i]! <= r.speedThresholdsMs[i - 1]!) errs.push('speed thresholds must ascend');
  if (r.speedThresholdsMs.some((t) => t <= 0 || t >= r.answerTimeMs))
    errs.push('speed thresholds must be in (0, limit)');
  for (let i = 1; i < r.speedBonuses.length; i++)
    if (r.speedBonuses[i]! > r.speedBonuses[i - 1]!) errs.push('faster bucket must not earn less');
  if (r.speedBonuses.some((b) => b < 0 || !Number.isInteger(b)))
    errs.push('speed bonuses must be non-negative integers');
  if (r.comboThresholds.length !== r.comboBonuses.length) errs.push('combo thresholds/bonuses mismatch');
  for (let i = 1; i < r.comboThresholds.length; i++)
    if (r.comboThresholds[i]! <= r.comboThresholds[i - 1]!) errs.push('combo thresholds must ascend');
  if (r.climaxTenths.length > r.questionCount) errs.push('climax longer than match');
  if (r.climaxTenths.some((m) => m < 10 || m > 20)) errs.push('climax multipliers must be within 1.0–2.0');
  if (r.finalBonusPoints !== undefined && (!Number.isInteger(r.finalBonusPoints) || r.finalBonusPoints < 0))
    errs.push('final bonus must be a non-negative integer');
  if ((r.finalBonusPoints ?? 0) > 0 && r.climaxTenths.some((m) => m > 10))
    errs.push('fixed final bonus cannot stack with multipliers');
  if (!Number.isInteger(r.baseScore) || r.baseScore <= 0) errs.push('baseScore must be a positive integer');
  return errs;
}

/** Proportional scaling of reference thresholds to a different time limit (friend rooms). */
export function scaleRules(ref: PvpScoringRules, answerTimeMs: number, questionCount: number): PvpScoringRules {
  return {
    ...ref,
    answerTimeMs,
    questionCount,
    speedThresholdsMs: ref.speedThresholdsMs.map((t) => divRoundHalfUp(t * answerTimeMs, ref.answerTimeMs)),
  };
}

export function speedBonus(rules: PvpScoringRules, elapsedMs: number): number {
  if (!rules.speedEnabled) return 0;
  if (elapsedMs < 0 || elapsedMs > rules.answerTimeMs) return 0;
  for (let i = 0; i < rules.speedThresholdsMs.length; i++) {
    if (elapsedMs < rules.speedThresholdsMs[i]!) return rules.speedBonuses[i]!;
  }
  return rules.speedBonuses[rules.speedBonuses.length - 1]!;
}

export function comboBonus(rules: PvpScoringRules, streak: number): number {
  let b = 0;
  for (let i = 0; i < rules.comboThresholds.length; i++)
    if (streak >= rules.comboThresholds[i]!) b = rules.comboBonuses[i]!;
  return b;
}

/** Multiplier ×10 for a 0-based question index. */
export function climaxTenthsFor(rules: PvpScoringRules, questionIndex: number): number {
  const fromEnd = rules.questionCount - questionIndex; // 1 = last
  const k = rules.climaxTenths.length;
  if (fromEnd >= 1 && fromEnd <= k) return rules.climaxTenths[k - fromEnd]!;
  return 10;
}

export interface QuestionScore {
  correct: boolean;
  base: number;
  speed: number;
  combo: number;
  climaxTenths: number;
  streak: number;
  total: number;
}

/** Answers received after the deadline are invalid and must arrive here as TIMEOUT. */
export function scoreQuestion(
  rules: PvpScoringRules,
  questionIndex: number,
  ans: JudgedAnswer,
  prevStreak: number,
): QuestionScore {
  const climax = climaxTenthsFor(rules, questionIndex);
  const valid = ans.kind !== 'TIMEOUT' && ans.elapsedMs !== undefined && ans.elapsedMs <= rules.answerTimeMs;
  if (!ans.correct || !valid) {
    return { correct: false, base: 0, speed: 0, combo: 0, climaxTenths: climax, streak: 0, total: 0 };
  }
  const streak = prevStreak + 1;
  const speed = speedBonus(rules, ans.elapsedMs!);
  const combo = comboBonus(rules, streak);
  const finalBonus = questionIndex === rules.questionCount - 1 ? (rules.finalBonusPoints ?? 0) : 0;
  const total =
    rules.climaxAppliesTo === 'BASE_AND_SPEED'
      ? divRoundHalfUp((rules.baseScore + speed) * climax, 10) + combo
      : divRoundHalfUp(rules.baseScore * climax, 10) + speed + combo;
  return {
    correct: true,
    base: rules.baseScore,
    speed,
    combo,
    climaxTenths: climax,
    streak,
    total: total + finalBonus,
  };
}

export function scoreMatch(
  rules: PvpScoringRules,
  answers: JudgedAnswer[],
): { perQuestion: QuestionScore[]; total: number; correct: number } {
  let streak = 0;
  let total = 0;
  let correct = 0;
  const perQuestion = answers.map((a, i) => {
    const q = scoreQuestion(rules, i, a, streak);
    streak = q.streak;
    total += q.total;
    if (q.correct) correct++;
    return q;
  });
  return { perQuestion, total, correct };
}

/** Theoretical maximum (all correct at the fastest bucket). */
export function maxMatchScore(rules: PvpScoringRules): number {
  const perfect: JudgedAnswer[] = Array.from({ length: rules.questionCount }, () => ({
    correct: true,
    kind: rules.answerMode === 'MULTIPLE_CHOICE' ? 'OPTION' : 'TEXT',
    elapsedMs: 0,
    limitMs: rules.answerTimeMs,
  }));
  return scoreMatch(rules, perfect).total;
}

export type MatchOutcome = 'WIN' | 'LOSS' | 'DRAW';

/** Ties are draws — never broken by milliseconds (plan §03). */
export function outcomeFor(myTotal: number, oppTotal: number): MatchOutcome {
  if (myTotal > oppTotal) return 'WIN';
  if (myTotal < oppTotal) return 'LOSS';
  return 'DRAW';
}

/** Standard competition ranking ("1224") for rooms; ties share rank. */
export function rankScores<T extends { total: number }>(entries: T[]): (T & { rank: number })[] {
  const sorted = [...entries].sort((a, b) => b.total - a.total);
  let rank = 0;
  let prev: number | undefined;
  return sorted.map((e, i) => {
    if (e.total !== prev) {
      rank = i + 1;
      prev = e.total;
    }
    return { ...e, rank };
  });
}
