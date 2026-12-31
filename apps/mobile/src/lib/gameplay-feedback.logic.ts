import type { MatchRulesView } from './campus.logic';
import type { Difficulty } from './types';

export interface SpeedZone {
  elapsedMs: number;
  bonus: number;
}

export function speedZones(rules: MatchRulesView | null, limitMs: number): SpeedZone[] {
  if (!rules?.speedEnabled) return [];
  return (rules.speedThresholdsMs ?? []).flatMap((elapsedMs, i) => {
    const bonus = rules.speedBonuses?.[i];
    return elapsedMs > 0 && elapsedMs < limitMs && bonus !== undefined && bonus > 0 ? [{ elapsedMs, bonus }] : [];
  });
}

export interface RevealedPlayer {
  userId: string;
  optionId?: string | null;
  points: number;
  total: number;
  streak: number;
  correct: boolean;
  speedBonus?: number;
  comboBonus?: number;
  missed?: 'PASS' | 'TIMEOUT';
  previousStreak?: number;
}

export function duelTurn(
  results: readonly RevealedPlayer[],
  previousStreaks: ReadonlyMap<string, number>,
  meId?: string,
) {
  const mine = results.find((x) => x.userId === meId);
  const rival = results.length === 2 ? results.find((x) => x.userId !== meId) : undefined;
  if (!mine || !rival) return { overtook: false, brokeStreak: false };
  return {
    overtook: mine.total - mine.points < rival.total - rival.points && mine.total > rival.total,
    brokeStreak:
      mine.correct && !rival.correct && (rival.previousStreak ?? previousStreaks.get(rival.userId) ?? 0) >= 3,
  };
}

export function topSpeedBonus(player?: RevealedPlayer, rules?: MatchRulesView | null): number {
  const top = rules?.speedEnabled ? rules.speedBonuses?.[0] : undefined;
  return player?.correct && top && player.speedBonus === top ? top : 0;
}

export const starTargets = (count: number, thresholds: readonly number[]) =>
  thresholds.map((pct) => Math.ceil((count * pct) / 100));

export const harderTier = (difficulty: Difficulty | null) =>
  difficulty === 'EASY' ? 'NORMAL' : difficulty === 'NORMAL' ? 'HARD' : null;

/** Keep the climax rounds individually visible when earlier rounds are grouped into ten segments. */
/** One segment per question, so each can take the colour of its own answer. */
const MAX_SEGMENTS = 30;
export function matchProgressSegments(count: number, index: number, climax: readonly number[]) {
  const slots = Math.max(1, Math.min(MAX_SEGMENTS, count));
  const final = Math.min(slots, climax.length);
  const regularRounds = Math.max(0, count - final);
  const regularSlots = slots - final;
  const current =
    index >= regularRounds
      ? regularSlots + index - regularRounds
      : Math.max(0, Math.floor((index * regularSlots) / regularRounds));
  return Array.from({ length: slots }, (_, slot) => ({
    reached: slot <= current,
    current: slot === current,
    tenths: slot < regularSlots ? 10 : (climax[climax.length - final + slot - regularSlots] ?? 10),
  }));
}
