import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';
let h: Harness;
afterAll(async () => h?.close());

const codeOf = (q: { promptText?: string }) => /測試題 (\d+)/.exec(q.promptText ?? '')![1]!;

async function start(tok: string, body: Record<string, unknown>) {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', { token: tok, body });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  const r = await call(h, 'POST', '/v1/solo/runs', {
    token: tok,
    body: { quoteId: q.body.data.quoteId },
    idem: idemKey('create'),
  });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  return r.body.data.run;
}

async function answer(tok: string, run: { runId: string; revision: number }, correct: boolean) {
  const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
    token: tok,
    body: { expectedRevision: run.revision },
  });
  expect(n.status, JSON.stringify(n.body.error)).toBe(200);
  const q = n.body.data.question;
  const sub =
    q.answerMode === 'MULTIPLE_CHOICE'
      ? { answerMode: 'MULTIPLE_CHOICE', optionId: correct ? 'a' : 'b' }
      : { answerMode: 'TEXT_ENTRY', action: 'SUBMIT', answerText: correct ? `代號${codeOf(q)}` : '錯誤答案' };
  const a = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
    token: tok,
    body: {
      questionId: q.questionId,
      variantId: q.variantId,
      requestId: idemKey('ans'),
      expectedRevision: n.body.data.run.revision,
      ...sub,
    },
  });
  expect(a.status, JSON.stringify(a.body.error)).toBe(200);
  return { question: q, result: a.body.data };
}
import { syntheticManifest, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import preset from '../../../infra/directus/classic-v2.example.json';
const opts = { releaseId: 'r-v2', seq: 1 };
const topics = syntheticManifest(opts).topics;
beforeAll(async () => {
  h = await setup('classicv2');
  await publishSynthetic(h, {
    ...opts,
    config: {
      ...TEST_CONFIG_LAYER,
      ...preset,
      rewards: {
        classicV2: {
          ...preset.rewards.classicV2,
          topicId: topics[0]!.topicId,
          items: [{ id: 'frame_chalk', weight: 1 }],
          tiers: [{ from: 1, name: '木製', base: 10, rates: [10000, 0, 0] }],
        },
      },
    } as never,
  });
});
it('credits every level, drops an item and compensates a duplicate', async () => {
  const tok = await token(h, uid());
  let run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
  for (let i = 1; i <= 30; i++) {
    const { result } = await answer(tok, run, true);
    run = result.run;
    if (i % 5 === 0)
      expect(result.events).toContainEqual(expect.objectContaining({ type: 'LEVEL_CLEARED', awarded: 2 }));
    if (i % 15 === 0)
      expect(result.events).toContainEqual(
        expect.objectContaining({
          type: 'CHECKPOINT',
          chest: expect.objectContaining({
            drop: expect.objectContaining(i === 15 ? { itemId: 'frame_chalk' } : { coins: 30 }),
          }),
        }),
      );
  }
  expect((await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet.coins).toBe(12 + 30 + 26 + 30);
});
it('pays the second star once and every completed replay', async () => {
  const tok = await token(h, uid());
  for (const [score, total] of [
    [8, 48],
    [10, 108],
    [10, 138],
  ] as const) {
    let run = await start(tok, {
      mode: 'TOPIC',
      answerMode: 'MULTIPLE_CHOICE',
      topicId: topics[1]!.topicId,
      difficulty: 'NORMAL',
    });
    for (let i = 0; i < 10; i++) run = (await answer(tok, run, i < score)).result.run;
    expect(run.score).toBe(score * 150);
    expect((await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet.coins).toBe(total);
  }
});
