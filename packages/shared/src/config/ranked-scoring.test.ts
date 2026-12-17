import { RANKED_MC_RULES, RANKED_TEXT_RULES } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './schema';
import { rankedScoringRules } from './ranked-scoring';

describe('ranked scoring version', () => {
  it('keeps the current ranked rules until a release opts in to fairness-v1', () => {
    expect(DEFAULT_CONFIG.ranked.scoringVersion).toBeUndefined();
    expect(rankedScoringRules(DEFAULT_CONFIG, 'MULTIPLE_CHOICE')).toEqual(DEFAULT_CONFIG.pvp.mc);
    expect(rankedScoringRules(DEFAULT_CONFIG, 'TEXT_ENTRY')).toEqual(DEFAULT_CONFIG.pvp.text);
  });

  it('fairness-v1 changes exactly the simulated parameters and nothing else', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.ranked.scoringVersion = 'fairness-v1';
    expect(rankedScoringRules(cfg, 'MULTIPLE_CHOICE')).toEqual({ ...RANKED_MC_RULES, speedBonuses: [150, 75, 0] });
    expect(rankedScoringRules(cfg, 'TEXT_ENTRY')).toEqual({ ...RANKED_TEXT_RULES, speedThresholdsMs: [12000, 17000] });
  });
});
