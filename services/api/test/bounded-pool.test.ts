import { seededRng, type Candidate } from '@ka/game-engine';
import { expect, it, vi } from 'vitest';
import { tryBoundedDraw } from '../src/services/bounded-pool';

const one: Candidate = { category: 'life', difficulty: 'EASY', factFamilyId: 'f', questionId: 'q', variantId: 'v' };
const req = { count: 1, difficultyQuota: { EASY: 1 }, rng: seededRng('sample') };

it('accepts a bounded draw only when every selected family is fresh and all quotas fit', async () => {
  const draw = vi.fn().mockResolvedValue([one]);
  const familiarity = vi.fn().mockResolvedValue({});
  await expect(tryBoundedDraw(req, draw, familiarity)).resolves.toMatchObject({
    picks: [one],
    unseenCount: 1,
    fallbackReason: null,
  });
  expect(familiarity).toHaveBeenCalledOnce();
});

it('falls back rather than relaxing exposure rules or reporting a sparse sample exhausted', async () => {
  await expect(
    tryBoundedDraw(
      req,
      async () => [one],
      async () => ({ longTermSeenFamilies: new Set(['f']) }),
    ),
  ).resolves.toBeNull();
  await expect(
    tryBoundedDraw(
      { ...req, difficultyQuota: { NORMAL: 1 } },
      async () => [one],
      async () => ({}),
    ),
  ).resolves.toBeNull();
  const familiarity = vi.fn();
  await expect(tryBoundedDraw(req, async () => null, familiarity)).resolves.toBeNull();
  expect(familiarity).not.toHaveBeenCalled();
});
