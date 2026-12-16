import { afterAll, beforeAll, expect, it } from 'vitest';
import { rolloverSeason } from '../src/jobs/tasks';
import { syntheticPublishBody, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { activate, publish } from '../src/services/releases';
import { setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('ranked_scoring_version');
});
afterAll(async () => h?.close());

it('switches the ranked version only between seasons and rejects mid-season rollback', async () => {
  const now = h.clock.now();
  const legacy = await syntheticPublishBody({ releaseId: 'legacy-ranked', seq: 1, seed: 'ranked-version' }, undefined);
  const config = { ...TEST_CONFIG_LAYER, ranked: { scoringVersion: 'fairness-v1' as const } };
  const next = await syntheticPublishBody(
    { releaseId: 'versioned-ranked', seq: 2, seed: 'ranked-version', config },
    undefined,
  );
  await publish(h.api, legacy, { actor: 'test', poolGate: 'warn', activate: { expectedActive: null }, now });
  await publish(h.api, next, { actor: 'test', poolGate: 'warn', now });
  await rolloverSeason(h.api, now);
  const toggle = (to: string, from: string, at: number) =>
    h.api.begin((tx) => activate(tx, to, from, 'test', 'ranked scoring test', at));
  await expect(toggle('versioned-ranked', 'legacy-ranked', now + 1)).rejects.toMatchObject({ code: 'CONFLICT' });
  const [season] = await h.admin<{ ends_at: Date }[]>`SELECT ends_at FROM game.seasons WHERE status = 'ACTIVE'`;
  const boundary = season!.ends_at.getTime();
  await toggle('versioned-ranked', 'legacy-ranked', boundary);
  await rolloverSeason(h.api, boundary);
  await expect(toggle('legacy-ranked', 'versioned-ranked', boundary + 1)).rejects.toMatchObject({ code: 'CONFLICT' });
  const [active] = await h.admin<{ release_id: string }[]>`SELECT release_id FROM content.active_release WHERE id = 1`;
  expect(active?.release_id).toBe('versioned-ranked');
});
