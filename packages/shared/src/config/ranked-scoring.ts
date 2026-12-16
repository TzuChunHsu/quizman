import { RANKED_MC_RULES, RANKED_TEXT_RULES, type AnswerMode, type PvpScoringRules } from '@ka/game-engine';
import type { GameConfig } from './schema';

/** Resolve only from the immutable match release. Keep friend rooms on their independent PvP references. */
export function rankedScoringRules(config: GameConfig, mode: AnswerMode): PvpScoringRules {
  const base = mode === 'MULTIPLE_CHOICE' ? config.pvp.mc : config.pvp.text;
  if (config.ranked.scoringVersion !== 'fairness-v1') return { ...base };
  return mode === 'MULTIPLE_CHOICE'
    ? { ...structuredClone(RANKED_MC_RULES), speedBonuses: [150, 75, 0] }
    : { ...structuredClone(RANKED_TEXT_RULES), speedThresholdsMs: [12000, 17000] };
}
