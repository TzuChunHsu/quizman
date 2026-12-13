import { afterAll, beforeAll, expect, it } from 'vitest';
import { resolveConfig } from '@ka/shared';
import { syntheticManifest, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { loadCandidates, poolHealth, type PoolFilter } from '../src/services/plans';
import { activate, ManifestZ, manifestHash, publish } from '../src/services/releases';
import { publicTopics } from '../src/services/topics';
import { setup, type Harness } from './helpers';

let g: Harness;
const now = Date.parse('2026-07-01T00:00:00Z');
const config = resolveConfig(TEST_CONFIG_LAYER);
const fixture = (releaseId: string, seq: number, shop = true) =>
  syntheticManifest({ releaseId, seq, seed: 'reusable-question-bank', perTier: 15, shop });

beforeAll(async () => {
  g = await setup('reusable_question_banks', { start: now });
});
afterAll(async () => g?.close());

async function publishFixture(
  raw: ReturnType<typeof fixture>,
  expectedActive: string | null,
  reuseContentBanks = true,
) {
  const manifest = ManifestZ.parse(raw);
  return publish(
    g.api,
    { manifest, manifestHash: await manifestHash(manifest) },
    { reuseContentBanks, poolGate: 'warn', activate: { expectedActive }, now, actor: 'test' },
  );
}

it('reuses complete membership while retaining release metadata, pinned reads, and emergency revocation', async () => {
  const first = fixture('bank-first', 1);
  const reuse = fixture('bank-shop-change', 2, false);
  reuse.questions.reverse();
  reuse.topics.reverse();
  for (const t of reuse.topics) t.variantIds.reverse();
  const topic = first.topics[0]!;
  reuse.topics.find((t) => t.topicId === topic.topicId)!.name = '新版主題';

  await publishFixture(first, null);
  const outcome = await publishFixture(reuse, first.releaseId);
  expect(outcome.replayed).toBe(false);
  expect((await publishFixture(reuse, first.releaseId)).replayed).toBe(true);
  expect(await g.admin`SELECT release_id, bank_owner_release_id FROM content.releases ORDER BY seq`).toEqual([
    { release_id: first.releaseId, bank_owner_release_id: null },
    { release_id: reuse.releaseId, bank_owner_release_id: first.releaseId },
  ]);
  expect(await g.admin`SELECT release_id FROM content.active_release`).toEqual([{ release_id: reuse.releaseId }]);
  for (const rows of [
    await g.admin`SELECT release_id, count(*)::int AS n FROM content.release_variants GROUP BY release_id`,
    await g.admin`SELECT release_id, count(*)::int AS n FROM content.release_topic_variants GROUP BY release_id`,
  ]) {
    expect(rows).toEqual([{ release_id: first.releaseId, n: first.questions.length * 2 }]);
  }
  expect(await g.admin`SELECT item_id FROM content.release_shop_items WHERE release_id = ${reuse.releaseId}`).toEqual(
    [],
  );

  const filters: PoolFilter = {
    releaseId: first.releaseId,
    locale: 'zh-TW',
    region: 'TW',
    answerMode: 'TEXT_ENTRY',
    topicIds: [topic.topicId],
    at: now,
    verificationDays: config.pool.verificationDays,
  };
  const canonical = await loadCandidates(g.api, filters);
  expect(canonical).toHaveLength(topic.variantIds.length / 2);
  expect(await loadCandidates(g.api, { ...filters, releaseId: reuse.releaseId })).toEqual(canonical);
  expect(await poolHealth(g.api, config, reuse.releaseId, topic.topicId, now)).toEqual(
    await poolHealth(g.api, config, first.releaseId, topic.topicId, now),
  );
  const catalogue = await publicTopics(g.api, config, reuse.releaseId, null, now);
  expect(catalogue.find((t) => t.topicId === topic.topicId)).toMatchObject({ name: '新版主題' });
  expect(await publicTopics(g.api, config, first.releaseId, null, now)).toEqual(
    catalogue.map((t) => (t.topicId === topic.topicId ? { ...t, name: topic.name } : t)),
  );

  const question = canonical[0]!;
  await g.admin`INSERT INTO content.revoked_questions (question_id, reason, revoked_by)
    VALUES (${question.questionId}, 'test revocation', 'test')`;
  const remaining = canonical.filter((q) => q.questionId !== question.questionId);
  expect(await loadCandidates(g.api, filters)).toEqual(remaining);
  expect(await loadCandidates(g.api, { ...filters, releaseId: reuse.releaseId })).toEqual(remaining);
  await g.api.begin((tx) => activate(tx, first.releaseId, reuse.releaseId, 'test', 'rollback', now));
  expect(await g.admin`SELECT release_id FROM content.active_release`).toEqual([{ release_id: first.releaseId }]);

  const reviewed = fixture('bank-rereview', 3);
  reviewed.questions[0]!.verifiedAt = '2026-02-01T00:00:00Z';
  await publishFixture(reviewed, first.releaseId);
  const retagged = fixture('bank-topic-edit', 4);
  retagged.questions[0]!.verifiedAt = reviewed.questions[0]!.verifiedAt;
  retagged.topics[0]!.variantIds.pop();
  await publishFixture(retagged, reviewed.releaseId);
  expect(await g.admin`SELECT owner_release_id FROM content.question_banks ORDER BY owner_release_id`).toEqual([
    { owner_release_id: first.releaseId },
    { owner_release_id: reviewed.releaseId },
    { owner_release_id: retagged.releaseId },
  ]);

  const conflict = fixture('bank-conflict', 5);
  conflict.questions[0]!.prompts[0]!.text = '修改既有題目';
  await expect(publishFixture(conflict, retagged.releaseId)).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(await g.admin`SELECT release_id FROM content.active_release`).toEqual([{ release_id: retagged.releaseId }]);
  expect(await g.admin`SELECT 1 FROM content.releases WHERE release_id = ${conflict.releaseId}`).toEqual([]);

  const optOut = fixture('bank-flag-off', 5);
  await publishFixture(optOut, retagged.releaseId, false);
  const [counts] = await g.admin<{ n: number }[]>`
    SELECT count(*)::int AS n FROM content.release_variants WHERE release_id = ${optOut.releaseId}`;
  expect(counts?.n).toBe(first.questions.length * 2);
});
