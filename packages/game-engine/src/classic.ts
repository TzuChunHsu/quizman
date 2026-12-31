/**
 * Classic endless mode (plan §02, §02.1, §02.3, §19.4).
 * Pure state reducer: the API persists the state; this module never reads clocks or randomness.
 */
import { divRoundHalfUp } from './math';
import type { AnswerMode, Difficulty, JudgedAnswer } from './types';

export interface ComboTier {
  /** streak (consecutive correct, including this one) at which tier applies */
  minStreak: number;
  /** multiplier ×10 (e.g. 12 = 1.2×) */
  multiplierTenths: number;
}

export interface ClassicStage {
  /** first level this stage applies to (stages sorted ascending, first must be 1) */
  fromLevel: number;
  quota: Record<Difficulty, number>;
  timeMs: Record<AnswerMode, number>;
}

export interface AdReviveRules {
  /** offered only at the run's first death; the per-day quota and the ad itself are checked by the server */
  enabled: boolean;
  restoredLives: number;
}

export interface ReviveRules {
  enabled: boolean;
  /** paid revives per run */
  maxUses: number;
  /** gems price per paid use, index = paid revives already used */
  prices: number[];
  /** lives restored by a paid revive when `livesByUse` has no entry for that use (legacy single value) */
  restoredLives: number;
  /** lives restored per paid use (index = paid revives already used); 2026Q4: [2, 3] = +2, then full */
  livesByUse: number[];
  /** a paid revive puts back the streak from before the fatal miss (2026Q4); false = streak resets (legacy) */
  keepStreak: boolean;
  /** rewarded-ad revive (+1 life, streak resets, once per day, first death only) */
  ad: AdReviveRules;
  windowMs: number;
}

export interface CheckpointRules {
  everyLevels: number;
  base: number;
  noDamageBonus: number;
  comboBonus: number;
  comboTarget: number;
  fastBonus: number;
  /** a question is "fast" when received within this % of its own limit */
  speedFractionPct: number;
}

export interface ClassicRules {
  questionsPerLevel: number;
  initialLives: number;
  lifeCap: number;
  wrongPenalty: number;
  timeoutPenalty: number;
  /** points a level is worth before combo and speed; each correct answer earns its fifth at once */
  scorePerLevel: number;
  comboTiers: ComboTier[];
  /** TEXT_ENTRY: combo is presentation only (plan §02.3) */
  textComboScores: boolean;
  stages: ClassicStage[];
  maxLevel: number;
  maxQuestions: number;
  maxSessionMs: number;
  idleTimeoutMs: number;
  revive: ReviveRules;
  checkpoint: CheckpointRules;
}

export const DEFAULT_CLASSIC_RULES: ClassicRules = {
  questionsPerLevel: 5,
  initialLives: 3,
  lifeCap: 3,
  wrongPenalty: 1,
  timeoutPenalty: 1,
  scorePerLevel: 100,
  comboTiers: [
    { minStreak: 3, multiplierTenths: 12 },
    { minStreak: 5, multiplierTenths: 15 },
  ],
  textComboScores: false,
  stages: [
    { fromLevel: 1, quota: { EASY: 4, NORMAL: 1, HARD: 0 }, timeMs: { MULTIPLE_CHOICE: 20_000, TEXT_ENTRY: 25_000 } },
    { fromLevel: 2, quota: { EASY: 3, NORMAL: 2, HARD: 0 }, timeMs: { MULTIPLE_CHOICE: 18_000, TEXT_ENTRY: 25_000 } },
    { fromLevel: 3, quota: { EASY: 2, NORMAL: 2, HARD: 1 }, timeMs: { MULTIPLE_CHOICE: 15_000, TEXT_ENTRY: 22_000 } },
    { fromLevel: 5, quota: { EASY: 1, NORMAL: 2, HARD: 2 }, timeMs: { MULTIPLE_CHOICE: 12_000, TEXT_ENTRY: 20_000 } },
    { fromLevel: 6, quota: { EASY: 1, NORMAL: 2, HARD: 2 }, timeMs: { MULTIPLE_CHOICE: 10_000, TEXT_ENTRY: 20_000 } },
    { fromLevel: 7, quota: { EASY: 0, NORMAL: 1, HARD: 4 }, timeMs: { MULTIPLE_CHOICE: 10_000, TEXT_ENTRY: 20_000 } },
  ],
  maxLevel: 60,
  maxQuestions: 300,
  maxSessionMs: 4 * 3600_000,
  idleTimeoutMs: 600_000,
  revive: {
    enabled: true,
    maxUses: 2,
    prices: [30, 60],
    restoredLives: 2,
    livesByUse: [2, 3],
    keepStreak: true,
    ad: { enabled: true, restoredLives: 1 },
    windowMs: 120_000,
  },
  checkpoint: {
    everyLevels: 3,
    base: 60,
    noDamageBonus: 30,
    comboBonus: 30,
    comboTarget: 5,
    fastBonus: 30,
    speedFractionPct: 40,
  },
};

export function stageForLevel(rules: ClassicRules, level: number): ClassicStage {
  let found = rules.stages[0];
  for (const s of rules.stages) if (s.fromLevel <= level) found = s;
  if (!found) throw new Error('classic: no stages configured');
  return found;
}

export function comboMultiplierTenths(tiers: ComboTier[], streak: number): number {
  let m = 10;
  for (const t of tiers) if (streak >= t.minStreak) m = Math.max(m, t.multiplierTenths);
  return m;
}

export type ClassicStatus = 'PLAYING' | 'REVIVE_OFFER' | 'FINISHED';
export type ClassicFinishReason =
  | 'DIED'
  | 'QUIT'
  | 'SAFETY_CAP'
  | 'POOL_EXHAUSTED'
  | 'IDLE'
  | 'SESSION_LIMIT'
  | 'ABORTED';

export interface SegmentState {
  index: number;
  damaged: boolean;
  streak: number;
  maxStreak: number;
  allFastCorrect: boolean;
  answered: number;
}

/** 柯基幣 of one 經典十題 game: for right answers, for fast ones, and for the share answered right. */
export interface TenPay {
  answers: number;
  speed: number;
  accuracy: number;
}

export interface ClassicState {
  earnedXp?: number;
  /** 柯基幣 this run has paid so far, for its receipt */
  earnedCoins?: number;
  earnedItems?: string[];
  format?: 'TEN' | 'SURVIVAL';
  answerMode: AnswerMode;
  status: ClassicStatus;
  finishReason?: ClassicFinishReason;
  level: number;
  indexInLevel: number;
  lives: number;
  streak: number;
  /** points earned in the open level, reported when it clears */
  levelPoints: number;
  /** what the last answer earned, for the score pop-up */
  lastPoints?: ClassicPoints;
  /** correct answers in the current (unfinished) level; display only, never scored. Optional for stored states. */
  levelCorrect?: number;
  /** 經典十題: right answers of the current level given within the fast share of the time limit */
  levelFast?: number;
  /** 經典十題: what the game has paid so far, by reason, for its receipt */
  tenPay?: TenPay;
  score: number;
  levelsCleared: number;
  questionsAnswered: number;
  correctAnswers: number;
  /** paid (gems) revives used */
  revivesUsed: number;
  /** rewarded-ad revives used; optional for states stored before 2026Q4 (undefined = 0) */
  adRevivesUsed?: number;
  /** streak just before the miss that cost the last life; restored by a paid revive when rules keep it */
  streakBeforeDeath?: number;
  pendingLevelClear: boolean;
  segment: SegmentState;
}

export interface CheckpointBreakdown {
  base: number;
  noDamage: number;
  combo: number;
  fast: number;
  raw: number;
}

export type ClassicEvent =
  | { type: 'LIFE_LOST'; lives: number }
  | {
      type: 'LEVEL_CLEARED';
      level: number;
      levelScore: number;
      totalScore: number;
      /** 經典十題 only: right and fast answers of these five, and of the whole game once it is over */
      tenCorrect?: number;
      tenFast?: number;
      tenTotal?: number;
    }
  | {
      type: 'CHECKPOINT';
      checkpointIndex: number;
      throughLevel: number;
      segment?: SegmentState;
      breakdown: CheckpointBreakdown;
    }
  | { type: 'REVIVE_OFFER'; reviveIndex: number; price: number | null; adAvailable: boolean }
  | { type: 'FINISHED'; reason: ClassicFinishReason; score: number; levelsCleared: number };

function freshSegment(index: number): SegmentState {
  return { index, damaged: false, streak: 0, maxStreak: 0, allFastCorrect: true, answered: 0 };
}

export function initClassicState(
  rules: ClassicRules,
  answerMode: AnswerMode,
  format?: 'TEN' | 'SURVIVAL',
): ClassicState {
  return {
    answerMode,
    status: 'PLAYING',
    level: 1,
    indexInLevel: 0,
    ...(format ? { format } : {}),
    lives: rules.initialLives,
    streak: 0,
    levelPoints: 0,
    levelCorrect: 0,
    score: 0,
    levelsCleared: 0,
    questionsAnswered: 0,
    correctAnswers: 0,
    revivesUsed: 0,
    pendingLevelClear: false,
    segment: freshSegment(0),
  };
}

/** Largest share of the base points a fast answer can add, in percent. */
export const CLASSIC_SPEED_BONUS_PCT = 50;

export interface ClassicPoints {
  total: number;
  /** points before combo and speed */
  base: number;
  multiplierTenths: number;
  /** points added by answering quickly */
  speed: number;
}

/**
 * Points for one correct answer: base (scorePerLevel × level ÷ questions) × combo, plus up to half the base for the
 * time left on the clock. Scored at once so the total moves with every answer. A wrong answer or a timeout earns 0.
 */
export function classicAnswerPoints(
  rules: ClassicRules,
  level: number,
  multiplierTenths: number,
  elapsedMs: number | undefined,
  limitMs: number,
): ClassicPoints {
  const base = divRoundHalfUp(rules.scorePerLevel * level, rules.questionsPerLevel);
  const left = elapsedMs === undefined || limitMs <= 0 ? 0 : Math.min(limitMs, Math.max(0, limitMs - elapsedMs));
  const speed = left === 0 ? 0 : divRoundHalfUp(base * CLASSIC_SPEED_BONUS_PCT * left, 100 * limitMs);
  return { base, multiplierTenths, speed, total: divRoundHalfUp(base * multiplierTenths, 10) + speed };
}

export function evaluateCheckpoint(
  rules: CheckpointRules,
  seg: SegmentState,
  questionsInSegment: number,
): CheckpointBreakdown {
  const noDamage = seg.damaged ? 0 : rules.noDamageBonus;
  const combo = seg.maxStreak >= rules.comboTarget ? rules.comboBonus : 0;
  const fast = seg.allFastCorrect && seg.answered === questionsInSegment && !seg.damaged ? rules.fastBonus : 0;
  return { base: rules.base, noDamage, combo, fast, raw: rules.base + noDamage + combo + fast };
}

/** Questions in one 經典十題 game. */
export const TEN_QUESTIONS = 10;

export interface TenRules {
  /** each right answer */
  perCorrect: number;
  /** on top, for a right answer within the fast share of its time limit */
  perFast: number;
  /** once at the end, for the highest share of right answers reached; percentages rise */
  accuracy: readonly { pct: number; coins: number }[];
}

/** What five answers of 經典十題 pay; the last five also carry the reward for the whole game. */
export function tenPay(rules: TenRules, correct: number, fast: number, total?: number): TenPay {
  const reached = total === undefined ? [] : rules.accuracy.filter((a) => total * 100 >= a.pct * TEN_QUESTIONS);
  return {
    answers: correct * rules.perCorrect,
    speed: Math.min(fast, correct) * rules.perFast,
    accuracy: reached.reduce((most, a) => Math.max(most, a.coins), 0),
  };
}

/** A question counts as "fast" when received at or before limit × pct (exact integer compare). */
export function isFastAnswer(elapsedMs: number, limitMs: number, pct: number): boolean {
  return elapsedMs * 100 <= limitMs * pct;
}

function clone(s: ClassicState): ClassicState {
  return { ...s, segment: { ...s.segment } };
}

function clearLevel(rules: ClassicRules, s: ClassicState, events: ClassicEvent[]): void {
  const levelScore = s.levelPoints;
  s.levelsCleared += 1;
  events.push({
    type: 'LEVEL_CLEARED',
    level: s.level,
    levelScore,
    totalScore: s.score,
    ...(s.format === 'TEN'
      ? {
          tenCorrect: s.levelCorrect ?? 0,
          tenFast: s.levelFast ?? 0,
          ...(s.questionsAnswered >= TEN_QUESTIONS ? { tenTotal: s.correctAnswers } : {}),
        }
      : {}),
  });
  if (s.levelsCleared % rules.checkpoint.everyLevels === 0) {
    const breakdown = evaluateCheckpoint(
      rules.checkpoint,
      s.segment,
      rules.checkpoint.everyLevels * rules.questionsPerLevel,
    );
    events.push({
      type: 'CHECKPOINT',
      checkpointIndex: s.segment.index,
      throughLevel: s.level,
      breakdown,
      segment: { ...s.segment },
    });
    s.segment = freshSegment(s.segment.index + 1);
  }
  s.level += 1;
  s.indexInLevel = 0;
  s.levelPoints = 0;
  s.levelCorrect = 0;
  s.levelFast = 0;
  s.pendingLevelClear = false;
  if (
    (s.format === 'TEN' && s.questionsAnswered >= TEN_QUESTIONS) ||
    s.level > rules.maxLevel ||
    s.questionsAnswered >= rules.maxQuestions
  ) {
    finish(s, 'SAFETY_CAP', events);
  }
}

function finish(s: ClassicState, reason: ClassicFinishReason, events: ClassicEvent[]): void {
  s.status = 'FINISHED';
  s.finishReason = reason;
  events.push({ type: 'FINISHED', reason, score: s.score, levelsCleared: s.levelsCleared });
}

/** Paid revive still possible (gems). */
export function canRevive(rules: ClassicRules, s: ClassicState): boolean {
  return rules.revive.enabled && s.revivesUsed < rules.revive.maxUses && s.revivesUsed < rules.revive.prices.length;
}

/** Ad revive possible by the rules: first death of the run only. The server adds the daily quota and the flag. */
export function canAdRevive(rules: ClassicRules, s: ClassicState): boolean {
  return rules.revive.enabled && rules.revive.ad.enabled && s.revivesUsed === 0 && (s.adRevivesUsed ?? 0) === 0;
}

export function revivePrice(rules: ClassicRules, s: ClassicState): number {
  const p = rules.revive.prices[s.revivesUsed];
  if (p === undefined) throw new Error('no revive price');
  return p;
}

/** Lives a paid revive restores for the next use. */
export function reviveLives(rules: ClassicRules, s: ClassicState): number {
  return rules.revive.livesByUse[s.revivesUsed] ?? rules.revive.restoredLives;
}

/** A run that used any revive (paid or ad) is not PURE and never enters the public classic board. */
export function isPureRun(s: ClassicState): boolean {
  return s.revivesUsed === 0 && (s.adRevivesUsed ?? 0) === 0;
}

export function applyClassicAnswer(
  rules: ClassicRules,
  prev: ClassicState,
  ans: JudgedAnswer,
): { state: ClassicState; events: ClassicEvent[]; multiplierTenths: number } {
  if (prev.status !== 'PLAYING') throw new Error(`classic: cannot answer in status ${prev.status}`);
  const s = clone(prev);
  const events: ClassicEvent[] = [];
  let mult = 10;
  if (ans.correct) {
    s.streak += 1;
    s.correctAnswers += 1;
    s.levelCorrect = (s.levelCorrect ?? 0) + 1;
    s.segment.streak += 1;
    s.segment.maxStreak = Math.max(s.segment.maxStreak, s.segment.streak);
    const scored = s.answerMode === 'MULTIPLE_CHOICE' || rules.textComboScores;
    mult = scored ? comboMultiplierTenths(rules.comboTiers, s.streak) : 10;
    if (ans.elapsedMs === undefined || !isFastAnswer(ans.elapsedMs, ans.limitMs, rules.checkpoint.speedFractionPct)) {
      s.segment.allFastCorrect = false;
    } else if (s.format === 'TEN') s.levelFast = (s.levelFast ?? 0) + 1;
  } else {
    s.streakBeforeDeath = s.streak;
    s.streak = 0;
    s.segment.streak = 0;
    s.segment.damaged = true;
    s.segment.allFastCorrect = false;
    const penalty = ans.kind === 'TIMEOUT' ? rules.timeoutPenalty : rules.wrongPenalty;
    if (s.format !== 'TEN') {
      s.lives = Math.max(0, s.lives - penalty);
      events.push({ type: 'LIFE_LOST', lives: s.lives });
    }
  }
  if (ans.correct) {
    s.lastPoints = classicAnswerPoints(rules, s.level, mult, ans.elapsedMs, ans.limitMs);
    s.score += s.lastPoints.total;
    s.levelPoints += s.lastPoints.total;
  } else s.lastPoints = undefined;
  s.indexInLevel += 1;
  s.questionsAnswered += 1;
  s.segment.answered += 1;

  const levelComplete = s.indexInLevel >= rules.questionsPerLevel;
  if (s.lives <= 0) {
    s.pendingLevelClear = levelComplete;
    const paid = canRevive(rules, s);
    const ad = canAdRevive(rules, s);
    if (paid || ad) {
      s.status = 'REVIVE_OFFER';
      events.push({
        type: 'REVIVE_OFFER',
        reviveIndex: s.revivesUsed,
        price: paid ? revivePrice(rules, s) : null,
        adAvailable: ad,
      });
    } else {
      finish(s, 'DIED', events);
    }
  } else if (levelComplete) {
    clearLevel(rules, s, events);
  } else if (s.questionsAnswered >= rules.maxQuestions) {
    finish(s, 'SAFETY_CAP', events);
  }
  return { state: s, events, multiplierTenths: mult };
}

export function applyClassicRevive(
  rules: ClassicRules,
  prev: ClassicState,
): { state: ClassicState; events: ClassicEvent[]; price: number } {
  if (prev.status !== 'REVIVE_OFFER') throw new Error('classic: no revive offer');
  if (!canRevive(rules, prev)) throw new Error('classic: revive not available');
  const price = revivePrice(rules, prev);
  const lives = reviveLives(rules, prev);
  const s = clone(prev);
  const events: ClassicEvent[] = [];
  s.revivesUsed += 1;
  s.lives = Math.min(rules.lifeCap, s.lives + lives);
  if (rules.revive.keepStreak) {
    // the fatal miss is forgiven for the combo: score multipliers continue from the streak before it
    s.streak = prev.streakBeforeDeath ?? 0;
  } else {
    s.streak = 0;
    s.segment.streak = 0;
  }
  s.status = 'PLAYING';
  if (s.pendingLevelClear) clearLevel(rules, s, events);
  return { state: s, events, price };
}

/** Rewarded-ad revive: +ad.restoredLives, streak resets, first death only. No gems move. */
export function applyClassicAdRevive(
  rules: ClassicRules,
  prev: ClassicState,
): { state: ClassicState; events: ClassicEvent[] } {
  if (prev.status !== 'REVIVE_OFFER') throw new Error('classic: no revive offer');
  if (!canAdRevive(rules, prev)) throw new Error('classic: ad revive not available');
  const s = clone(prev);
  const events: ClassicEvent[] = [];
  s.adRevivesUsed = (prev.adRevivesUsed ?? 0) + 1;
  s.lives = Math.min(rules.lifeCap, s.lives + rules.revive.ad.restoredLives);
  s.streak = 0;
  s.segment.streak = 0;
  s.status = 'PLAYING';
  if (s.pendingLevelClear) clearLevel(rules, s, events);
  return { state: s, events };
}

export function finishClassic(
  prev: ClassicState,
  reason: ClassicFinishReason,
): { state: ClassicState; events: ClassicEvent[] } {
  if (prev.status === 'FINISHED') return { state: prev, events: [] };
  const s = clone(prev);
  const events: ClassicEvent[] = [];
  finish(s, reason, events);
  return { state: s, events };
}

/** Daily-capped checkpoint award: amount = min(raw, remaining coin cap), 0 if chest count exhausted (plan §19.4). */
export function cappedCheckpointAward(
  raw: number,
  usedToday: { chests: number; coins: number },
  caps: { dailyChests: number; dailyCoins: number },
): number {
  if (usedToday.chests >= caps.dailyChests) return 0;
  return Math.max(0, Math.min(raw, caps.dailyCoins - usedToday.coins));
}
