/** Topic challenge (plan §02.2, §02.3, §19.4). */
import { ceilPercent } from './math';
import type { AnswerMode, Difficulty } from './types';

export interface TopicRules {
  questionCount: 10 | 20 | 30;
  /** per answer mode, per difficulty, ms per question */
  timeMs: Record<AnswerMode, Record<Difficulty, number>>;
  /** ascending star thresholds in percent, e.g. [60,80,100] */
  starThresholdsPct: [number, number, number];
  /** first ≥1★ reward per difficulty (coins), per answer mode */
  firstClearCoins: Record<Difficulty, number>;
  /** extra first 3★ reward per difficulty (coins), per answer mode */
  firstThreeStarCoins: Record<Difficulty, number>;
}

export const DEFAULT_TOPIC_RULES: TopicRules = {
  questionCount: 10,
  timeMs: {
    MULTIPLE_CHOICE: { EASY: 20_000, NORMAL: 15_000, HARD: 15_000 },
    TEXT_ENTRY: { EASY: 25_000, NORMAL: 30_000, HARD: 35_000 },
  },
  starThresholdsPct: [60, 80, 100],
  firstClearCoins: { EASY: 10, NORMAL: 15, HARD: 25 },
  firstThreeStarCoins: { EASY: 30, NORMAL: 45, HARD: 75 },
};

/** Required correct answers for 1/2/3 stars: ceil(N×pct). */
export function starThresholds(n: number, pct: readonly [number, number, number]): [number, number, number] {
  return [ceilPercent(n, pct[0]), ceilPercent(n, pct[1]), ceilPercent(n, pct[2])];
}

export function computeStars(n: number, correct: number, pct: readonly [number, number, number]): 0 | 1 | 2 | 3 {
  if (correct < 0 || correct > n) throw new RangeError('computeStars: correct out of range');
  const [t1, t2, t3] = starThresholds(n, pct);
  if (correct >= t3) return 3;
  if (correct >= t2) return 2;
  if (correct >= t1) return 1;
  return 0;
}

export interface TopicProgress {
  bestStars: 0 | 1 | 2 | 3;
  bestCorrect: number;
  firstClearAwarded: boolean;
  firstThreeStarAwarded: boolean;
}

export interface TopicRewardOutcome {
  stars: 0 | 1 | 2 | 3;
  newProgress: TopicProgress;
  firstClearCoins: number;
  firstThreeStarCoins: number;
  /** first-ever 3★ for (user, mode, topic, difficulty) → play-credit refill eligibility (plan §19.4) */
  firstThreeStarEvent: boolean;
  xp: number;
}

/** Use only elapsed time measured by the server. */
export function topicPoints(correct: boolean, elapsedMs: number | undefined, limitMs: number) {
  if (!correct || limitMs <= 0) return 0;
  const remaining = Math.max(0, limitMs - Math.max(0, elapsedMs ?? limitMs));
  return 100 + Math.floor((50 * remaining) / limitMs);
}
export function topicChest(n: number, score: number, pct: readonly [number, number, number]) {
  return computeStars(n * 125, Math.min(n * 125, score), pct);
}
/** Pure reward resolution; persistence enforces uniqueness again with DB constraints. */
export function resolveTopicResult(
  rules: TopicRules,
  difficulty: Difficulty,
  correct: number,
  prev: TopicProgress,
  xp: { completion: number; firstThreeStar: number },
): TopicRewardOutcome {
  const stars = computeStars(rules.questionCount, correct, rules.starThresholdsPct);
  const firstClear = stars >= 1 && !prev.firstClearAwarded;
  const firstThree = stars === 3 && !prev.firstThreeStarAwarded;
  return {
    stars,
    newProgress: {
      bestStars: Math.max(prev.bestStars, stars) as 0 | 1 | 2 | 3,
      bestCorrect: Math.max(prev.bestCorrect, correct),
      firstClearAwarded: prev.firstClearAwarded || firstClear,
      firstThreeStarAwarded: prev.firstThreeStarAwarded || firstThree,
    },
    firstClearCoins: firstClear ? rules.firstClearCoins[difficulty] : 0,
    firstThreeStarCoins: firstThree ? rules.firstThreeStarCoins[difficulty] : 0,
    firstThreeStarEvent: firstThree,
    xp: xp.completion + (firstThree ? xp.firstThreeStar : 0),
  };
}

/** Publishing threshold per tier: max(60, 3N) distinct fact families (plan §02.2). */
export function minPoolPerTier(questionCount: number, floor = 60, factor = 3): number {
  return Math.max(floor, factor * questionCount);
}

/** Total first-time coin budget across all three tiers for one answer mode. */
export function topicFirstRewardBudget(rules: TopicRules): number {
  let total = 0;
  for (const d of ['EASY', 'NORMAL', 'HARD'] as const) total += rules.firstClearCoins[d] + rules.firstThreeStarCoins[d];
  return total;
}
