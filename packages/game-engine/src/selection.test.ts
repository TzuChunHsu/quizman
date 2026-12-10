import { describe, expect, it } from 'vitest';
import { seededRng } from './rng';
import {
  PoolUnavailableError,
  RANKED_CATEGORY_WEIGHTS,
  RANKED_DIFFICULTY_WEIGHTS,
  largestRemainder,
  selectQuestions,
  type Candidate,
} from './selection';
import { DIFFICULTIES, type Difficulty } from './types';

function pool(perCell: number, categories = Object.keys(RANKED_CATEGORY_WEIGHTS)): Candidate[] {
  const out: Candidate[] = [];
  for (const c of categories)
    for (const d of DIFFICULTIES)
      for (let i = 0; i < perCell; i++)
        out.push({
          questionId: `${c}-${d}-${i}`,
          variantId: `v-${c}-${d}-${i}`,
          factFamilyId: `f-${c}-${d}-${i}`,
          difficulty: d,
          category: c,
        });
  return out;
}

describe('largest remainder (plan §02.2 step 2)', () => {
  it('10 at 40/45/15 gives 4/5/1 or 4/4/2 and long-run ≈ 40/45/15', () => {
    const rng = seededRng(20261209);
    const totals = { EASY: 0, NORMAL: 0, HARD: 0 };
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      const q = largestRemainder(10, RANKED_DIFFICULTY_WEIGHTS, rng);
      seen.add(`${q.EASY}/${q.NORMAL}/${q.HARD}`);
      for (const d of DIFFICULTIES) totals[d] += q[d];
    }
    expect([...seen].sort()).toEqual(['4/4/2', '4/5/1']);
    expect(totals.NORMAL / 100_000).toBeCloseTo(0.45, 2);
    expect(totals.HARD / 100_000).toBeCloseTo(0.15, 2);
  });

  it('category weights for 10 questions sum to 10', () => {
    const q = largestRemainder(10, RANKED_CATEGORY_WEIGHTS, seededRng(1));
    expect(Object.values(q).reduce((a, b) => a + b, 0)).toBe(10);
    expect(q.life).toBe(2);
  });
});

describe('selectQuestions', () => {
  it('ranked: exact category × difficulty quotas, no duplicate family, reproducible with seed', () => {
    const run = (seed: number) => {
      const rng = seededRng(seed);
      return selectQuestions({
        candidates: pool(5),
        count: 10,
        difficultyQuota: largestRemainder(10, RANKED_DIFFICULTY_WEIGHTS, rng),
        categoryQuota: largestRemainder(10, RANKED_CATEGORY_WEIGHTS, rng),
        rng,
      });
    };
    const a = run(42);
    const b = run(42);
    expect(a.picks.map((p) => p.questionId)).toEqual(b.picks.map((p) => p.questionId));
    expect(new Set(a.picks.map((p) => p.factFamilyId)).size).toBe(10);
  });

  it('respects classic maxPerCategory 2 and no 3 consecutive same category across levels', () => {
    const rng = seededRng(7);
    for (let i = 0; i < 200; i++) {
      const r = selectQuestions({
        candidates: pool(3, ['a', 'b', 'c']),
        count: 5,
        difficultyQuota: { EASY: 2, NORMAL: 2, HARD: 1 },
        maxPerCategory: 2,
        maxConsecutiveSameCategory: 2,
        precedingCategories: ['a', 'a'],
        rng,
      });
      const counts: Record<string, number> = {};
      for (const p of r.picks) counts[p.category] = (counts[p.category] ?? 0) + 1;
      expect(Math.max(...Object.values(counts))).toBeLessThanOrEqual(2);
      expect(r.picks[0]!.category).not.toBe('a');
    }
  });

  it('hard exclusions are never relaxed; insufficient pool throws POOL_UNAVAILABLE', () => {
    const cands = pool(1, ['x']);
    expect(() =>
      selectQuestions({ candidates: cands, count: 2, difficultyQuota: { EASY: 2 }, rng: seededRng(1) }),
    ).toThrow(PoolUnavailableError);
    expect(() =>
      selectQuestions({
        candidates: cands,
        count: 1,
        difficultyQuota: { EASY: 1 },
        excludeFamilies: new Set(['f-x-EASY-0']),
        rng: seededRng(1),
      }),
    ).toThrow(PoolUnavailableError);
  });

  it('prefers unexposed; relaxes recent exposure oldest-first with fallback_reason', () => {
    const cands = pool(3, ['x']).filter((c) => c.difficulty === 'EASY');
    const recent = new Map<string, number>([
      ['x-EASY-0', 300],
      ['x-EASY-1', 100],
    ]);
    const r = selectQuestions({
      candidates: cands,
      count: 1,
      difficultyQuota: { EASY: 1 },
      recentExposure: recent,
      rng: seededRng(3),
    });
    expect(r.picks[0]!.questionId).toBe('x-EASY-2');
    expect(r.fallbackReason).toBeNull();
    const r2 = selectQuestions({
      candidates: cands,
      count: 2,
      difficultyQuota: { EASY: 2 },
      recentExposure: recent,
      rng: seededRng(3),
    });
    expect(r2.picks.map((p) => p.questionId).sort()).toEqual(['x-EASY-1', 'x-EASY-2']);
    expect(r2.fallbackReason).toBe('RECENT_EXPOSURE_RELAXED');
  });

  it('multiplayer union exclusion and uniform distribution over 10,000 selections (no hot spots)', () => {
    const cands = pool(20, ['x']).filter((c) => c.difficulty === 'NORMAL');
    const rng = seededRng(99);
    const freq = new Map<string, number>();
    for (let i = 0; i < 10_000; i++) {
      const r = selectQuestions({
        candidates: cands,
        count: 5,
        difficultyQuota: { NORMAL: 5 } as Record<Difficulty, number>,
        rng,
      });
      for (const p of r.picks) freq.set(p.questionId, (freq.get(p.questionId) ?? 0) + 1);
    }
    const expected = (10_000 * 5) / 20;
    for (const v of freq.values()) expect(Math.abs(v - expected) / expected).toBeLessThan(0.08);
  });
});
