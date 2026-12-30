/** Elo, tiers, seasons (plan §03, §03.1). */
import type { MatchOutcome } from './pvp';

export interface RatingRules {
  initial: number;
  k: number;
  floor: number;
  /** soft reset factor (0–1), applied as new = initial + round((old − initial) × factor) */
  softResetFactor: number;
  seasonDays: number;
}

export const DEFAULT_RATING_RULES: RatingRules = {
  initial: 1000,
  k: 32,
  floor: 0,
  softResetFactor: 0.65,
  seasonDays: 60,
};

export function expectedScore(self: number, opp: number): number {
  return 1 / (1 + Math.pow(10, (opp - self) / 400));
}

function scoreOf(o: MatchOutcome): number {
  return o === 'WIN' ? 1 : o === 'DRAW' ? 0.5 : 0;
}

/**
 * Symmetric integer update: one delta computed from A's perspective, applied +delta/−delta,
 * each side then clamped at the floor (plan §03.1 "對稱整數差值、一致裁切").
 */
export function eloUpdate(
  rules: RatingRules,
  a: number,
  b: number,
  outcomeForA: MatchOutcome,
): { newA: number; newB: number; deltaA: number; deltaB: number } {
  const ea = expectedScore(a, b);
  const raw = rules.k * (scoreOf(outcomeForA) - ea);
  // round half away from zero so the update is symmetric for A and B
  const delta = Math.sign(raw) * Math.round(Math.abs(raw));
  const newA = Math.max(rules.floor, a + delta);
  const newB = Math.max(rules.floor, b - delta);
  return { newA, newB, deltaA: newA - a, deltaB: newB - b };
}

export const SEASON_START_CAP = 1799;

export function softReset(rules: RatingRules, old: number): number {
  const diff = old - rules.initial;
  const scaled = Math.sign(diff) * Math.round(Math.abs(diff) * rules.softResetFactor);
  return Math.max(rules.floor, Math.min(SEASON_START_CAP, rules.initial + scaled));
}

export const TIERS = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'LEGEND'] as const;
export type Tier = (typeof TIERS)[number];

export interface TierRules {
  /** minimum rating for SILVER..GRANDMASTER, strictly ascending (6 values) */
  thresholds: [number, number, number, number, number, number];
  legendTopN: number;
  legendMinGames: number;
}

export const DEFAULT_TIER_RULES: TierRules = {
  thresholds: [900, 1100, 1300, 1500, 1700, 1900],
  legendTopN: 100,
  legendMinGames: 30,
};

export function tierFor(
  rules: TierRules,
  rating: number,
  legend?: { rankAmongGrandmasters: number; validGames: number },
): Tier {
  let idx = 0;
  rules.thresholds.forEach((t, i) => {
    if (rating >= t) idx = i + 1;
  });
  const tier = TIERS[idx]!;
  if (
    tier === 'GRANDMASTER' &&
    legend &&
    legend.rankAmongGrandmasters <= rules.legendTopN &&
    legend.validGames >= rules.legendMinGames
  ) {
    return 'LEGEND';
  }
  return tier;
}

/** Matchmaking search window (plan §03.1): ±100, +100 every 10s, max ±400. */
export interface MatchmakingRules {
  rangeStart: number;
  rangeStep: number;
  stepIntervalMs: number;
  rangeMax: number;
  promptAfterMs: number;
  acceptWindowMs: number;
  /**
   * Network-quality limit for ranked matching (ADR 0025, KI-FAIR-01). 0 = off (the default). When set, only players
   * whose server-measured round trip (median of the last samples) is at or below this many ms are paired.
   */
  maxRttMs: number;
}

export const DEFAULT_MATCHMAKING_RULES: MatchmakingRules = {
  rangeStart: 100,
  rangeStep: 100,
  stepIntervalMs: 10_000,
  rangeMax: 400,
  promptAfterMs: 60_000,
  acceptWindowMs: 10_000,
  maxRttMs: 0,
};

export const RANKED_RTT_SAMPLES = 3;

/** Median of server-measured round trips, or null before the first sample. */
export function medianRtt(samples: readonly number[] | undefined): number | null {
  if (!samples?.length) return null;
  const s = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

/**
 * 'ok' when the limit is off or the measured median is within it; 'unmeasured' until the sample window is
 * complete (wait, do not pair yet); 'slow' when the median is over the limit.
 */
export function networkVerdict(rules: MatchmakingRules, samples: readonly number[] | undefined) {
  if (!rules.maxRttMs) return 'ok' as const;
  const window = samples?.slice(-RANKED_RTT_SAMPLES);
  if (window?.length !== RANKED_RTT_SAMPLES) return 'unmeasured' as const;
  const m = medianRtt(window);
  if (m === null) return 'unmeasured' as const;
  return m <= rules.maxRttMs ? ('ok' as const) : ('slow' as const);
}

export function searchRange(rules: MatchmakingRules, waitedMs: number): number {
  const steps = Math.floor(Math.max(0, waitedMs) / rules.stepIntervalMs);
  return Math.min(rules.rangeMax, rules.rangeStart + steps * rules.rangeStep);
}

/** Two tickets are compatible when each is within the other's current window. */
export function compatible(
  rules: MatchmakingRules,
  a: { rating: number; waitedMs: number },
  b: { rating: number; waitedMs: number },
): boolean {
  const diff = Math.abs(a.rating - b.rating);
  return diff <= searchRange(rules, a.waitedMs) && diff <= searchRange(rules, b.waitedMs);
}
