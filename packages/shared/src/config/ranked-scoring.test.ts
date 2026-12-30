import { RANKED_MC_RULES, RANKED_TEXT_RULES, LAUNCH_MC_RULES, LAUNCH_TEXT_RULES } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, GameConfigSchema } from './schema';
import { rankedScoringRules } from './ranked-scoring';

describe('ranked scoring version', () => {
  it('new releases use the configurable launch scoring version', () => {
    expect(DEFAULT_CONFIG.ranked.scoringVersion).toBe('launch-v1');
    expect(rankedScoringRules(DEFAULT_CONFIG, 'MULTIPLE_CHOICE')).toEqual(DEFAULT_CONFIG.pvp.mc);
    expect(rankedScoringRules(DEFAULT_CONFIG, 'TEXT_ENTRY')).toEqual(DEFAULT_CONFIG.pvp.text);
  });

  it('uses launch values in new releases and permits an independent fixed final amount', () => {
    expect(DEFAULT_CONFIG.pvp.mc).toEqual(LAUNCH_MC_RULES);
    expect(DEFAULT_CONFIG.pvp.text).toEqual(LAUNCH_TEXT_RULES);
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.ranked.scoringVersion = 'launch-v1';
    cfg.pvp.mc.finalBonusPoints = 250;
    expect(rankedScoringRules(cfg, 'MULTIPLE_CHOICE').finalBonusPoints).toBe(250);
    expect(GameConfigSchema.safeParse(cfg).success).toBe(true);
    cfg.pvp.mc.finalBonusPoints = 0;
    cfg.pvp.mc.climaxTenths = [15];
    expect(GameConfigSchema.safeParse(cfg).success).toBe(false);
  });

  it('fairness-v1 changes exactly the simulated parameters and nothing else', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.ranked.scoringVersion = 'fairness-v1';
    expect(rankedScoringRules(cfg, 'MULTIPLE_CHOICE')).toEqual({ ...RANKED_MC_RULES, speedBonuses: [150, 75, 0] });
    expect(rankedScoringRules(cfg, 'TEXT_ENTRY')).toEqual({ ...RANKED_TEXT_RULES, speedThresholdsMs: [12000, 17000] });
  });
});
