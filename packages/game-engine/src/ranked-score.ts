/**
 * What one ranked match is worth (Owner 2026-12-21). Elo stays the backbone: beating a stronger player pays more and
 * losing to a weaker one costs more. On top of it, how the match was played moves a few points: win streaks, speed,
 * accuracy, the margin, ending a rival's streak, and walking out. Every point is returned as a named part, so the
 * review can show the whole sum. A win always gains and a loss always loses, whatever the parts say.
 */
import { expectedScore, type RatingRules, type TierRules, TIERS, type Tier } from './elo';
import type { MatchOutcome } from './pvp';

export interface PerformanceRules {
  /** the first games of a season move faster so a new player reaches their own tier soon */
  placementGames: number;
  placementKPct: number;
  /** bonus for the 3rd, 5th and 8th win in a row (the highest one reached counts) */
  streak3: number;
  streak5: number;
  streak8: number;
  /** correct answers inside the first third of the time: this share of them earns the speed points */
  fastSharePct: number;
  fastPoints: number;
  accuratePct: number;
  accuratePoints: number;
  poorPct: number;
  poorPoints: number;
  /** the loser finished within this share of the winner's score */
  closePct: number;
  closePoints: number;
  /** the winner scored this much more than the loser */
  dominantPct: number;
  dominantPoints: number;
  breakerPoints: number;
  leavePenalty: number;
  /** limits of all extra points together */
  maxBonus: number;
  maxMalus: number;
  /** from DIAMOND up only this share of the extra gain counts, so the top is climbed by winning */
  highTierPct: number;
}

export const DEFAULT_PERFORMANCE_RULES: PerformanceRules = {
  placementGames: 5,
  placementKPct: 150,
  streak3: 2,
  streak5: 4,
  streak8: 6,
  fastSharePct: 60,
  fastPoints: 3,
  accuratePct: 90,
  accuratePoints: 3,
  poorPct: 40,
  poorPoints: 2,
  closePct: 10,
  closePoints: 3,
  dominantPct: 50,
  dominantPoints: 2,
  breakerPoints: 3,
  leavePenalty: 8,
  maxBonus: 10,
  maxMalus: 10,
  highTierPct: 25,
};

export interface RankedSide {
  rating: number;
  /** ranked games finished this season before this one */
  games: number;
  /** wins in a row before this match */
  streak: number;
  total: number;
  abandoned: boolean;
  /** measured by the room; absent from an older room or a mode without them */
  accuracyPct?: number;
  fastPct?: number;
}

export type RatingPartCode =
  | 'BASE'
  | 'PLACEMENT'
  | 'STREAK'
  | 'FAST'
  | 'ACCURATE'
  | 'POOR'
  | 'CLOSE'
  | 'DOMINANT'
  | 'BREAKER'
  | 'LEAVE'
  | 'LIMIT';
export interface RatingPart {
  code: RatingPartCode;
  points: number;
}

const round = (x: number) => Math.sign(x) * Math.round(Math.abs(x)) || 0;

export function ratingChange(
  rules: RatingRules,
  perf: PerformanceRules,
  tiers: TierRules,
  me: RankedSide,
  other: RankedSide,
  outcome: MatchOutcome,
  breakerStreak = 3,
): { delta: number; after: number; parts: RatingPart[] } {
  const score = outcome === 'WIN' ? 1 : outcome === 'DRAW' ? 0.5 : 0;
  const raw = rules.k * (score - expectedScore(me.rating, other.rating));
  const base = round(raw);
  const parts: RatingPart[] = [{ code: 'BASE', points: base }];
  const add = (code: RatingPartCode, points: number) => {
    if (points) parts.push({ code, points });
  };
  const placing = me.games < perf.placementGames ? round((raw * perf.placementKPct) / 100) - base : 0;
  add('PLACEMENT', placing);

  let extra = 0;
  const earn = (code: RatingPartCode, points: number) => {
    add(code, points);
    extra += points;
  };
  if (me.abandoned) earn('LEAVE', -perf.leavePenalty);
  else {
    const run = me.streak + 1;
    if (outcome === 'WIN')
      earn('STREAK', run >= 8 ? perf.streak8 : run >= 5 ? perf.streak5 : run >= 3 ? perf.streak3 : 0);
    const accuracy = me.accuracyPct;
    if (accuracy !== undefined) {
      if (accuracy >= perf.accuratePct) earn('ACCURATE', perf.accuratePoints);
      else if (accuracy < perf.poorPct) earn('POOR', -perf.poorPoints);
      // guessing fast is not playing fast
      if (accuracy >= 50 && (me.fastPct ?? 0) >= perf.fastSharePct) earn('FAST', perf.fastPoints);
    }
    if (outcome === 'WIN' && other.streak >= breakerStreak) earn('BREAKER', perf.breakerPoints);
    if (!other.abandoned && me.total + other.total > 0) {
      // 極限攻防 counts legs (2:0, 2:1), not points: a clean sweep is dominant and taking a leg is close
      const legs = Math.max(me.total, other.total) < 10;
      const dominant = legs ? other.total === 0 : me.total >= other.total * (1 + perf.dominantPct / 100);
      const close = legs ? me.total > 0 : me.total >= other.total * (1 - perf.closePct / 100);
      if (outcome === 'WIN' && dominant) earn('DOMINANT', perf.dominantPoints);
      if (outcome === 'LOSS' && close) earn('CLOSE', perf.closePoints);
    }
  }
  const high = me.rating >= tiers.thresholds[3];
  const scaled = extra > 0 && high ? round((extra * perf.highTierPct) / 100) : extra;
  let delta = base + placing + Math.max(-perf.maxMalus, Math.min(perf.maxBonus, scaled));
  if (outcome === 'WIN') delta = Math.max(1, delta);
  if (outcome === 'LOSS') delta = Math.min(-1, delta);
  const after = Math.max(rules.floor, me.rating + delta);
  // whatever a limit, the high-tier share or the rating floor changed is shown as its own line, so the parts add up
  add('LIMIT', after - me.rating - (base + placing + extra));
  return { delta: after - me.rating, after, parts };
}

/** Three steps inside a tier: 3 (just in), 2, 1 (next to promotion). MASTER and above have none. */
export function divisionFor(rules: TierRules, rating: number): 1 | 2 | 3 | null {
  const idx = rules.thresholds.filter((t) => rating >= t).length;
  if (idx >= 5) return null;
  const next = rules.thresholds[idx]!;
  const start = idx === 0 ? next - (rules.thresholds[1] - rules.thresholds[0]) : rules.thresholds[idx - 1]!;
  const step = Math.floor(((rating - start) / (next - start)) * 3);
  return (3 - Math.max(0, Math.min(2, step))) as 1 | 2 | 3;
}

export const tierIndex = (t: Tier) => TIERS.indexOf(t);
