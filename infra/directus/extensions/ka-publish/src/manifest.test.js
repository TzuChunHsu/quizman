import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalProblem, buildManifest, canonicalJson, derivedUuid, signRequest } from './manifest.js';

const Q = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';
const cms = () => ({
  topics: [
    {
      id: T,
      slug: 'taiwan',
      name: '台灣',
      category: 'geography',
      answer_modes: ['MULTIPLE_CHOICE'],
      status: 'approved',
    },
  ],
  questions: [
    {
      id: Q,
      version: 1,
      fact_family_id: Q,
      category: 'geography',
      locale: 'zh-TW',
      region: 'TW',
      explanation: 'e',
      source_text: 's',
      license: 'CC-BY',
      verified_at: '2026-01-01',
      reviewer: 'r',
      topics: [T],
      status: 'approved',
    },
  ],
  prompts: [{ id: 'p1', question: Q, type: 'TEXT', text: '台灣最高峰？' }],
  variants: [
    { id: 'v1', question: Q, prompt: 'p1', answer_mode: 'MULTIPLE_CHOICE', difficulty: 'EASY', ranked_eligible: true },
  ],
  options: [
    { variant: 'v1', option_key: 'a', text: '玉山', correct: true },
    { variant: 'v1', option_key: 'b', text: '雪山', correct: false },
  ],
  media: [],
  shopItems: [],
  skus: [],
  announcements: [],
  offers: [],
  cfg: { classic: { maxLevel: 40 }, pvp: {} },
});

test('derived ids are deterministic and change with content', () => {
  const a = buildManifest(cms(), { release_id: 'r1', seq: 1, approvals: ['u2'], now: 0 });
  const b = buildManifest(cms(), { release_id: 'r1', seq: 1, approvals: ['u2'], now: 0 });
  assert.equal(canonicalJson(a), canonicalJson(b));
  const c2 = cms();
  c2.options[0].text = '玉山主峰';
  const c = buildManifest(c2, { release_id: 'r2', seq: 2, approvals: ['u2'], now: 0 });
  assert.notEqual(a.questions[0].variants[0].variantId, c.questions[0].variants[0].variantId);
  assert.equal(a.questions[0].questionVersionId, c.questions[0].questionVersionId);
  assert.deepEqual(a.topics[0].variantIds, [a.questions[0].variants[0].variantId]);
  assert.deepEqual(a.config, { classic: { maxLevel: 40 } });
  assert.match(derivedUuid('x'), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('draft questions are excluded', () => {
  const c = cms();
  c.questions[0].status = 'draft';
  assert.equal(buildManifest(c, { release_id: 'r', seq: 1, approvals: [] }).questions.length, 0);
});

test('two-person rule for high-risk config', () => {
  assert.equal(approvalProblem({ approvals: ['a'], user_created: 'c' }, ['classic'], 1), null);
  assert.ok(approvalProblem({ approvals: ['a'], user_created: 'c' }, ['pvp'], 1));
  assert.ok(approvalProblem({ approvals: ['c'], user_created: 'c' }, [], 1));
  assert.equal(approvalProblem({ approvals: ['a', 'b'], user_created: 'c' }, ['rewards'], 1), null);
});

test('signature matches the API scheme', () => {
  const sig = signRequest('s', 'post', '/internal/releases/publish', '{}', 1);
  assert.match(sig, /^[0-9a-f]{64}$/);
});
