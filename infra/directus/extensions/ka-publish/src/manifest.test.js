import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_AUTO_REVIEWER,
  aiQuestionsLive,
  approvalProblem,
  buildManifest,
  canonicalHash,
  canonicalJson,
  cosmeticVersionId,
  derivedUuid,
  needsNewVersion,
  originProblem,
  releasableQuestions,
  sha256,
  signRequest,
  tooLongQuestions,
} from './manifest.js';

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
  // KI-REV-01: an answer edit is a new question version with all-new child ids; nothing published is reused
  assert.notEqual(a.questions[0].questionVersionId, c.questions[0].questionVersionId);
  assert.notEqual(a.questions[0].prompts[0].promptVersionId, c.questions[0].prompts[0].promptVersionId);
  assert.equal(c.questions[0].variants[0].promptVersionId, c.questions[0].prompts[0].promptVersionId);
  assert.deepEqual(a.topics[0].variantIds, [a.questions[0].variants[0].variantId]);
  assert.deepEqual(a.config, { classic: { maxLevel: 40 } });
  assert.match(derivedUuid('x'), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('every playable field changes the version id; review metadata does not', () => {
  const base = buildManifest(cms(), { release_id: 'r', seq: 1, approvals: [], now: 0 }).questions[0];
  const edits = [
    (c) => (c.prompts[0].text = '台灣第一高峰？'),
    (c) => (c.options[1].correct = true),
    (c) => (c.variants[0].difficulty = 'HARD'),
    (c) => (c.questions[0].explanation = 'e2'),
    (c) => (c.questions[0].source_text = 's2'),
    (c) => (c.questions[0].category = 'history'),
  ];
  for (const edit of edits) {
    const c = cms();
    edit(c);
    const q = buildManifest(c, { release_id: 'r', seq: 1, approvals: [], now: 0 }).questions[0];
    assert.notEqual(q.questionVersionId, base.questionVersionId, edit.toString());
    assert.notEqual(q.variants[0].variantId, base.variants[0].variantId, edit.toString());
  }
  const r = cms();
  r.questions[0].verified_at = '2026-12-01';
  r.questions[0].reviewer = 'r2';
  r.questions[0].valid_to = '2027-12-31';
  r.questions[0].volatile = true;
  const q = buildManifest(r, { release_id: 'r', seq: 1, approvals: [], now: 0 }).questions[0];
  assert.equal(q.questionVersionId, base.questionVersionId);
  assert.equal(q.variants[0].variantId, base.variants[0].variantId);
  assert.equal(q.verifiedAt, '2026-12-01T00:00:00.000Z');
  assert.equal(q.volatile, true);
  assert.equal('volatile' in base, false);
});

test('a text variant without a profile takes the ruleset default (KI-CFG-09)', () => {
  const c = cms();
  c.variants.push({
    id: 'v2',
    question: Q,
    prompt: 'p1',
    answer_mode: 'TEXT_ENTRY',
    difficulty: 'EASY',
    ranked_eligible: false,
    canonical: '玉山',
  });
  const text = (cms_) =>
    buildManifest(cms_, { release_id: 'r', seq: 1, approvals: [], now: 0 }).questions[0].variants.find(
      (v) => v.answerMode === 'TEXT_ENTRY',
    ).text;
  assert.equal(text(c).profile, 'default-v1');
  c.cfg = { text: { defaultProfile: 'strict-v1' } };
  assert.equal(text(c).profile, 'strict-v1');
  c.variants[1].profile = 'nfc-loose-v1';
  assert.equal(text(c).profile, 'nfc-loose-v1');
});

test('a topic without answer modes leaves them to the ruleset default (KI-CFG-01)', () => {
  const c = cms();
  c.topics[0].answer_modes = [];
  const t = buildManifest(c, { release_id: 'r', seq: 1, approvals: [], now: 0 }).topics[0];
  assert.equal('answerModes' in t, false);
  c.topics[0].answer_modes = null;
  assert.equal('answerModes' in buildManifest(c, { release_id: 'r', seq: 1, approvals: [], now: 0 }).topics[0], false);
});

test('draft questions are excluded', () => {
  const c = cms();
  c.questions[0].status = 'draft';
  assert.equal(buildManifest(c, { release_id: 'r', seq: 1, approvals: [] }).questions.length, 0);
});

test('origin: HUMAN is not sent (same hash as before the field); other origins are sent unchanged (KI-QB-01)', () => {
  const rel = { release_id: 'r', seq: 1, approvals: [], now: 0 };
  const before = buildManifest(cms(), rel);
  const human = cms();
  human.questions[0].origin = 'HUMAN';
  const h = buildManifest(human, rel);
  assert.equal('origin' in h.questions[0], false);
  assert.equal(canonicalJson(h), canonicalJson(before));
  const draft = cms();
  draft.questions[0].origin = 'AI_DRAFT';
  draft.cfg.flags = { aiQuestionsLive: true, aiQuestionsRanked: true }; // ADR 0038: otherwise the AI row is left out
  const d = buildManifest(draft, rel).questions[0];
  assert.equal(d.origin, 'AI_DRAFT');
  assert.equal(d.questionVersionId, before.questions[0].questionVersionId);
});

test('only a HUMAN question can be approved in the CMS (KI-QB-01)', () => {
  assert.equal(originProblem({ status: 'approved' }), null); // no origin yet = HUMAN (the field default)
  assert.equal(originProblem({ origin: 'HUMAN', status: 'approved' }), null);
  assert.equal(originProblem({ origin: 'AI_DRAFT', status: 'draft' }), null);
  assert.equal(originProblem({ origin: 'PLACEHOLDER', status: 'in_review' }), null);
  assert.match(originProblem({ origin: 'AI_DRAFT', status: 'approved' }), /AI_DRAFT.*不能核准/);
  assert.match(originProblem({ origin: 'PLACEHOLDER', status: 'approved' }), /PLACEHOLDER.*不能核准/);
  assert.match(originProblem({ origin: 'GPT', status: 'draft' }), /未知的題目來源/);
});

test('ADR 0038: with flags.aiQuestionsLive an AI question may be approved; PLACEHOLDER never', () => {
  assert.equal(originProblem({ origin: 'AI_DRAFT', status: 'approved' }, true), null);
  assert.match(originProblem({ origin: 'AI_DRAFT', status: 'approved' }, false), /AI_DRAFT.*不能核准/);
  assert.match(originProblem({ origin: 'PLACEHOLDER', status: 'approved' }, true), /PLACEHOLDER.*不能核准/);
  assert.match(originProblem({ origin: 'GPT', status: 'approved' }, true), /未知的題目來源/);
  assert.equal(aiQuestionsLive(undefined), false);
  assert.equal(aiQuestionsLive({ flags: {} }), false);
  assert.equal(aiQuestionsLive({ flags: { aiQuestionsLive: 'true' } }), false); // only a real boolean turns it on
  assert.equal(aiQuestionsLive({ flags: { aiQuestionsLive: true } }), true);
  assert.equal(AI_AUTO_REVIEWER, 'AI 自動上架');
});

test('ADR 0038: a release leaves AI questions out while the switch is off, and carries them while it is on', () => {
  const rows = [
    { id: 'h', status: 'approved' },
    { id: 'h2', status: 'approved', origin: 'HUMAN' },
    { id: 'ai', status: 'approved', origin: 'AI_DRAFT' },
    { id: 'aid', status: 'draft', origin: 'AI_DRAFT' },
    { id: 'ph', status: 'approved', origin: 'PLACEHOLDER' },
  ];
  assert.deepEqual(
    releasableQuestions(rows, {}).map((q) => q.id),
    ['h', 'h2'],
  );
  assert.deepEqual(
    releasableQuestions(rows, { flags: { aiQuestionsLive: true } }).map((q) => q.id),
    ['h', 'h2', 'ai'],
  );
  const rel = { release_id: 'r', seq: 1, approvals: [], now: 0 };
  const off = cms();
  off.questions[0].origin = 'AI_DRAFT';
  assert.equal(buildManifest(off, rel).questions.length, 0);
  const on = cms();
  on.questions[0].origin = 'AI_DRAFT';
  on.cfg.flags = { aiQuestionsLive: true };
  assert.equal(buildManifest(on, rel).questions.length, 1);
});

test('ADR 0041: a duel topic is what ranks an approved typed question, picture or text, AI or human', () => {
  const rel = { release_id: 'r', seq: 1, approvals: [], now: 0 };
  const ranked = ({
    tags = ['duel'],
    origin = 'AI_DRAFT',
    type = 'TEXT',
    mode = 'TEXT_ENTRY',
    mark = false,
    live = true,
  }) => {
    const c = cms();
    c.topics[0].tags = tags;
    c.questions[0].origin = origin;
    c.prompts[0].type = type;
    Object.assign(c.variants[0], { answer_mode: mode, canonical: '玉山', ranked_eligible: mark });
    c.cfg.flags = { aiQuestionsLive: live, aiQuestionsRanked: false };
    return buildManifest(c, rel).questions[0]?.variants[0].rankedEligible;
  };
  for (const origin of ['HUMAN', 'AI_DRAFT'])
    for (const type of ['TEXT', 'IMAGE', 'IMAGE_TEXT']) {
      assert.equal(ranked({ origin, type }), true);
      assert.equal(ranked({ origin, type, tags: [], mark: true }), false);
    }
  assert.equal(ranked({ live: false }), undefined); // AI questions are off: not in the release at all
  assert.equal(ranked({ mode: 'MULTIPLE_CHOICE', mark: true }), false); // multiple choice keeps its own rule
  assert.equal(ranked({ mode: 'MULTIPLE_CHOICE', mark: true, origin: 'HUMAN' }), true);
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

test('topic covers are published as approved media; unapproved covers are left out', () => {
  const c = cms();
  c.media.push(
    {
      id: 'cov',
      object_key: 'c'.repeat(64) + '.webp',
      sha256: 'd'.repeat(64),
      mime: 'image/webp',
      width: 1280,
      height: 720,
      bytes: 90000,
      alt: '夜市',
      rights_ref: 'own-2026-001',
      status: 'approved',
    },
    {
      id: 'draft',
      object_key: 'e'.repeat(64) + '.webp',
      sha256: 'f'.repeat(64),
      mime: 'image/webp',
      width: 480,
      height: 270,
      bytes: 9000,
      alt: '',
      rights_ref: 'own',
      status: 'draft',
    },
  );
  c.topics[0].cover = 'cov';
  c.topics[0].cover_thumb = 'draft';
  c.topics[0].featured_rank = 2;
  c.topics[0].show_play_count = false;
  const m = buildManifest(c, { release_id: 'r', seq: 1, approvals: [], now: 0 });
  const t = m.topics[0];
  assert.ok(t.coverMediaVersionId);
  assert.equal(t.coverThumbMediaVersionId, undefined);
  assert.equal(t.featuredRank, 2);
  assert.equal(t.showPlayCount, false);
  assert.ok(m.media.some((x) => x.mediaVersionId === t.coverMediaVersionId && x.alt === '夜市'));
});

test('a pipeline thumbnail follows its cover; no thumbnail is published without an approved cover', () => {
  const row = (id, status, extra = {}) => ({
    id,
    object_key: id[0].repeat(64) + '.webp',
    sha256: id[0].repeat(64),
    mime: 'image/webp',
    width: id === 'cov' ? 1280 : 480,
    height: id === 'cov' ? 720 : 270,
    bytes: 1000,
    alt: '捷運',
    rights_ref: 'own',
    status,
    ...extra,
  });
  const c = cms();
  c.media.push(row('cov', 'approved', { kind: 'cover', thumb: 'thb' }), row('thb', 'approved', { kind: 'thumb' }));
  c.topics[0].cover = 'cov';
  let t = buildManifest(c, { release_id: 'r', seq: 1, approvals: [], now: 0 }).topics[0];
  assert.equal(t.coverThumbMediaVersionId, derivedUuid('mv', 'thb', 't'.repeat(64)));

  // cover sent back for review → neither the cover nor its thumbnail is published
  c.media[c.media.length - 2].status = 'pending';
  const m = buildManifest(c, { release_id: 'r', seq: 2, approvals: [], now: 0 });
  t = m.topics[0];
  assert.equal(t.coverMediaVersionId, undefined);
  assert.equal(t.coverThumbMediaVersionId, undefined);
  assert.ok(!m.media.some((x) => x.width === 480));
});

// ------------------------------------------------------------------------------------------------ ASSET-08
const V1 = '33333333-3333-4333-8333-333333333333';
const V2 = '44444444-4444-4444-8444-444444444444';
const files = { icon: { sha256: 'a'.repeat(64), width: 96, height: 96, bytes: 7000 } };
const version = (o = {}) => ({
  id: V1,
  asset_id: 'avatar-corgi',
  version: 1,
  type: 'avatar',
  status: 'approved',
  files,
  render: {},
  rights_ref: 'license-1',
  min_app_version: null,
  ...o,
});
const item = (o = {}) => ({
  id: 'avatar-corgi',
  type: 'avatar',
  name: '柯基',
  rarity: 'COMMON',
  currency: 'gems',
  price: 100,
  asset_id: 'avatar-corgi',
  status: 'approved',
  ...o,
});
const rel1 = { release_id: 'r1', seq: 1, approvals: ['u2'], now: Date.parse('2026-12-17T00:00:00Z') };

test('a release without linked art has no cosmeticAssets and no assetVersionId', () => {
  const m = buildManifest({ ...cms(), shopItems: [item()], cosmeticAssets: [version()] }, rel1);
  assert.equal('cosmeticAssets' in m, false);
  assert.equal('assetVersionId' in m.shopItems[0], false);
  // the same as a CMS without the collection at all
  assert.equal(canonicalJson(m), canonicalJson(buildManifest({ ...cms(), shopItems: [item()] }, rel1)));
});

test('linked approved versions are sent with the item and only once', () => {
  const m = buildManifest(
    {
      ...cms(),
      shopItems: [item({ asset_version: V1, asset_id: 'stale' }), item({ id: 'avatar-corgi-2', asset_version: V1 })],
      cosmeticAssets: [version(), version({ id: V2, version: 2, status: 'draft' })],
    },
    rel1,
  );
  assert.equal(m.cosmeticAssets.length, 1);
  const v = m.cosmeticAssets[0];
  assert.equal(v.assetVersionId, cosmeticVersionId(version()));
  assert.deepEqual(
    { assetId: v.assetId, version: v.version, type: v.type, minAppVersion: v.minAppVersion, rightsRef: v.rightsRef },
    { assetId: 'avatar-corgi', version: 1, type: 'avatar', minAppVersion: '0.1.0', rightsRef: 'license-1' },
  );
  assert.deepEqual(v.files, files);
  assert.equal(m.shopItems[0].assetVersionId, v.assetVersionId);
  assert.equal(m.shopItems[0].assetId, 'avatar-corgi');
});

test('a draft version is never sent; a retired version still is', () => {
  const draftOnly = buildManifest(
    { ...cms(), shopItems: [item({ asset_version: V2 })], cosmeticAssets: [version({ id: V2, status: 'draft' })] },
    rel1,
  );
  assert.equal(draftOnly.cosmeticAssets, undefined);
  assert.equal(draftOnly.shopItems[0].assetVersionId, undefined);
  const retired = buildManifest(
    { ...cms(), shopItems: [item({ asset_version: V1 })], cosmeticAssets: [version({ status: 'retired' })] },
    rel1,
  );
  assert.equal(retired.cosmeticAssets.length, 1);
});

test('a row of a type the game no longer has never enters a release', () => {
  const m = buildManifest(
    {
      ...cms(),
      shopItems: [item(), ...['approved', 'retired'].map((status) => item({ id: status, type: 'home_theme', status }))],
    },
    rel1,
  );
  assert.deepEqual(
    m.shopItems.map((s) => s.itemId),
    [item().id],
  );
});

test('a reward that names an item of a removed type keeps its other items', () => {
  const goal = { id: 'right_10000', status: 'approved', metric: 'correct', target: 10000 };
  const m = buildManifest(
    {
      ...cms(),
      shopItems: [item({ id: 'home-theme-x', type: 'home_theme', status: 'retired' })],
      achievements: [{ ...goal, reward_items: ['home-theme-x', 'title-knowledge-king'] }],
    },
    rel1,
  );
  assert.deepEqual(m.achievements[0].reward.items, ['title-knowledge-king']);
});

test('retired shop items stay in the release, off sale from the time they were retired (KI-SHOP-04)', () => {
  const m = buildManifest(
    {
      ...cms(),
      shopItems: [
        item({ status: 'retired', retired_at: '2026-12-10T00:00:00Z' }),
        item({ id: 'b', status: 'retired', retired_at: '2026-12-10T00:00:00Z', available_to: '2026-12-01T00:00:00Z' }),
        item({ id: 'c', status: 'retired' }),
        item({ id: 'd', status: 'draft' }),
      ],
    },
    rel1,
  );
  assert.deepEqual(
    m.shopItems.map((s) => [s.itemId, s.availableTo]),
    [
      ['avatar-corgi', '2026-12-10T00:00:00.000Z'],
      ['b', '2026-12-01T00:00:00.000Z'],
      ['c', '2026-12-17T00:00:00.000Z'],
    ],
  );
});
test('classic pool ignores manual membership and rejects niche and unreviewed facts', () => {
  const c = cms();
  c.cfg.rewards = { classicV2: { topicId: T } };
  const list = () => buildManifest(c, { release_id: 'r', seq: 1, approvals: [], now: 0 }).topics[0].variantIds;
  assert.equal(list().length, 0);
  const q = c.questions[0];
  Object.assign(q, {
    topics: [],
    classic_eligible: true,
    classic_review_status: 'approved',
    audience: 'general',
    familiarity_score: 70,
    knowledge_depth: 3,
    editorial_quality_score: 85,
  });
  assert.equal(list().length, 1);
  for (const patch of [
    { niche_tags: ['character-trait'] },
    { knowledge_depth: 4 },
    { familiarity_score: 69 },
    { editorial_quality_score: 84 },
    { audience: 'fan' },
  ]) {
    c.questions[0] = { ...q, ...patch };
    assert.equal(list().length, 0);
  }
});

test('a question over the length standard stays out of the release and is counted for the preview', () => {
  const long = cms();
  long.prompts[0].text = '題'.repeat(71);
  assert.equal(buildManifest(long, { release_id: 'r', seq: 1, approvals: [], now: 0 }).questions.length, 0);
  assert.equal(tooLongQuestions(long), 1);
  assert.equal(tooLongQuestions(cms()), 0);
  // typed answers have no options to read, so only the choice version goes
  const mixed = cms();
  mixed.options[0].text = '山'.repeat(21);
  mixed.variants.push({
    id: 'v2',
    question: Q,
    prompt: 'p1',
    answer_mode: 'TEXT_ENTRY',
    difficulty: 'EASY',
    canonical: '玉山',
  });
  const [q] = buildManifest(mixed, { release_id: 'r', seq: 1, approvals: [], now: 0 }).questions;
  assert.deepEqual(
    q.variants.map((v) => v.answerMode),
    ['TEXT_ENTRY'],
  );
});

test('the hash of a release is the same taken entry by entry', () => {
  for (const v of [{}, { b: [], a: 1, u: undefined }, { q: [{ z: 1, a: '題目' }, [1, null]], c: { y: [2] }, n: null }])
    assert.equal(canonicalHash(v), sha256(canonicalJson(v)));
});

test('an edited achievement takes a new version; its order and status do not need one', () => {
  assert.equal(needsNewVersion({ reward_items: ['title-a'] }), true);
  assert.equal(needsNewVersion({ sort: 3, status: 'approved' }), false);
  assert.equal(needsNewVersion({ title: 'x', version: 5 }), false);
});
