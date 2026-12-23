/** A topic tagged not-classic keeps its questions on its own page: classic never draws them (ADR 0043). */
import { seededRng } from '@ka/game-engine';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadActiveConfig } from '../src/services/config-provider';
import { planClassicLevel } from '../src/services/plans';
import { publishSynthetic, setup, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('classic_topics');
});
afterAll(async () => h?.close());

it('classic draws only from topics that do not opt out', async () => {
  const r = await publishSynthetic(h, { releaseId: 'r-classic-1', seq: 1 });
  const [out, kept] = r.manifest.topics;
  await h.admin`UPDATE content.release_topics SET tags = ${['not-classic']} WHERE release_id = 'r-classic-1' AND topic_id = ${out!.topicId}`;
  const { config } = await loadActiveConfig(h.api, h.clock.now());
  const seen = new Set<string>();
  for (let seed = 1; seed <= 6; seed++) {
    const plan = await planClassicLevel(h.api, config, seededRng(seed), {
      releaseId: 'r-classic-1',
      userId: uid(),
      answerMode: 'MULTIPLE_CHOICE',
      level: 1,
      excludeQuestionIds: new Set(),
      excludeFamilies: new Set(),
      precedingCategories: [],
      at: h.clock.now(),
    });
    for (const q of plan!) seen.add(q.candidate.variantId);
  }
  expect(seen.size).toBeGreaterThan(5);
  const own = new Set(kept!.variantIds);
  expect([...seen].filter((id) => !own.has(id))).toEqual([]);
});
