/**
 * KI-REV-07: ranked readiness must match what the ranked planner needs. The planner fills every category and
 * difficulty to its exact share of a 10-question match, so a release with no family in one weighted category passed
 * the old "600 unique questions" check and then failed every match with POOL_UNAVAILABLE.
 */
import { DEFAULT_CONFIG, type GameConfig } from '@ka/shared';
import type { Difficulty } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';
import { rankedMixWarnings, rankedQuotaShortfalls } from '../src/services/releases';

const cfg: GameConfig = structuredClone(DEFAULT_CONFIG);
const CATS = Object.keys(cfg.ranked.categoryWeights);
const DIFFS: Difficulty[] = ['EASY', 'NORMAL', 'HARD'];

/** `n` questions per category × difficulty, each its own fact family. */
function bank(n: number, skip: (c: string, d: Difficulty) => boolean = () => false) {
  const out: { familyId: string; questionId: string; difficulty: Difficulty; category: string }[] = [];
  for (const c of CATS)
    for (const d of DIFFS)
      for (let i = 0; i < n; i++) {
        if (skip(c, d)) continue;
        out.push({ familyId: `f-${c}-${d}-${i}`, questionId: `q-${c}-${d}-${i}`, difficulty: d, category: c });
      }
  return out;
}

describe('ranked readiness quotas (KI-REV-07)', () => {
  it('a full bank has no shortfall', () => {
    expect(rankedQuotaShortfalls(bank(30), cfg, 'MULTIPLE_CHOICE')).toEqual([]);
    expect(rankedMixWarnings(bank(40), cfg, cfg.ranked.minUniquePerMode)).toEqual([]);
  });

  it('a weighted category with no question closes the queue, even with plenty of others', () => {
    const missing = bank(60, (c) => c === 'sports');
    expect(new Set(missing.map((q) => q.questionId)).size).toBeGreaterThan(cfg.ranked.minUniquePerMode);
    expect(rankedQuotaShortfalls(missing, cfg, 'MULTIPLE_CHOICE')).toEqual([
      'category sports: 0 fact families < 1 one match may need',
    ]);
  });

  it('counts fact families, not questions, against what one match may ask', () => {
    // life weighs 20% of 10 questions → 2; two questions from one family can only fill one slot
    const oneFamily = bank(30, (c) => c === 'life').concat(
      ['a', 'b'].map((x) => ({
        familyId: 'f-life',
        questionId: `q-life-${x}`,
        difficulty: 'EASY' as const,
        category: 'life',
      })),
    );
    expect(rankedQuotaShortfalls(oneFamily, cfg, 'TEXT_ENTRY')).toEqual([
      'category life: 1 fact families < 2 one match may need',
    ]);
  });

  it('a missing difficulty closes the queue; a zero weight does not', () => {
    const noHard = bank(30, (_c, d) => d === 'HARD');
    expect(rankedQuotaShortfalls(noHard, cfg, 'MULTIPLE_CHOICE')).toEqual([
      'difficulty HARD: 0 fact families < 2 one match may need',
    ]);
    const zeroHard = structuredClone(cfg);
    zeroHard.ranked.difficultyWeights = { EASY: 50, NORMAL: 50, HARD: 0 };
    expect(rankedQuotaShortfalls(noHard, zeroHard, 'MULTIPLE_CHOICE')).toEqual([]);
  });

  it('a thin slice only warns: matches still plan, players see repeats sooner', () => {
    const thin = bank(50, (c) => c === 'technology').concat(
      DIFFS.map((d, i) => ({ familyId: `f-t-${i}`, questionId: `q-t-${i}`, difficulty: d, category: 'technology' })),
    );
    expect(rankedQuotaShortfalls(thin, cfg, 'MULTIPLE_CHOICE')).toEqual([]);
    expect(rankedMixWarnings(thin, cfg, 600)).toEqual([
      'category technology: 3 eligible < 60 weighted share (repeats sooner)',
    ]);
  });
});
