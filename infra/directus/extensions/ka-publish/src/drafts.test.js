import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyImageIndex,
  factFamilyUuid,
  imageAnswerKey,
  imagePictureKey,
  imageQuestionKey,
  importReport,
  OPTION_KEYS,
  planDraftImport,
} from './drafts.js';
import { reviewProblem } from './manifest.js';

const q = (key, over = {}) => ({
  key,
  factFamily: 'water-freezing',
  category: 'science',
  topics: ['nature'],
  difficulty: 'EASY',
  promptType: 'TEXT',
  prompt: `水在攝氏幾度結冰？(${key}) `,
  explanation: '標準大氣壓下純水在攝氏 0 度結冰。',
  source: { text: '國中自然課本', url: 'https://example.org/w' },
  license: 'CC-BY-4.0',
  volatile: false,
  verifiedAt: null,
  reviewer: null,
  mc: { options: ['0 度', '10 度', '-10 度', '100 度'], correctIndex: 0 },
  text: { canonical: '0 度', aliases: ['零度'], negatives: ['100 度'], profile: 'default-v1' },
  rankedEligible: false,
  locale: 'zh-TW',
  origin: 'HUMAN',
  ...over,
});
const topics = new Map([['nature', 'topic-1']]);

test('a checked sheet becomes draft rows with no reviewer and no verification date', () => {
  const { problems, plan } = planDraftImport([q('a'), q('b', { origin: 'AI_DRAFT' })], topics, new Set());
  assert.deepEqual(problems, []);
  assert.equal(plan.length, 2);
  const [a, b] = plan;
  assert.equal(a.question.status, 'draft');
  assert.equal('verified_at' in a.question, false);
  assert.equal('reviewer' in a.question, false);
  assert.deepEqual(a.question.topics, ['topic-1']);
  assert.equal(a.question.fact_family_id, factFamilyUuid('water-freezing'));
  assert.equal(b.question.fact_family_id, a.question.fact_family_id); // same family across rows and imports
  assert.equal(b.question.origin, 'AI_DRAFT');
  assert.equal(a.prompt.text, '水在攝氏幾度結冰？(a)');
  const [mc, text] = a.variants;
  assert.equal(mc.row.answer_mode, 'MULTIPLE_CHOICE');
  assert.deepEqual(
    mc.options.map((o) => [o.option_key, o.correct]),
    OPTION_KEYS.map((k, i) => [k, i === 0]),
  );
  assert.deepEqual(text.row, {
    answer_mode: 'TEXT_ENTRY',
    difficulty: 'EASY',
    ranked_eligible: false,
    canonical: '0 度',
    aliases: ['零度'],
    negatives: ['100 度'],
    profile: 'default-v1',
  });
  assert.deepEqual(text.options, []);
});

test('an unknown topic, a prompt already in the CMS or a repeated prompt stops the whole import', () => {
  const unknown = planDraftImport([q('a', { topics: ['nope'] })], topics, new Set());
  assert.equal(unknown.plan.length, 0);
  assert.match(unknown.problems[0], /nope/);
  const existing = planDraftImport([q('a'), q('b')], topics, new Set(['水在攝氏幾度結冰？(b)']));
  assert.equal(existing.plan.length, 0);
  assert.match(existing.problems[0], /^b：/);
  const twice = planDraftImport([q('a'), q('a2', { prompt: '水在攝氏幾度結冰？(a)' })], topics, new Set());
  assert.equal(twice.plan.length, 0);
});

test('the report names the line of each problem in Chinese', () => {
  const check = {
    rows: 2,
    errors: 1,
    warnings: 1,
    problems: [
      { line: 3, key: 'b', level: 'error', message: 'prompt: too short' },
      { line: null, key: null, level: 'warning', message: 'balance' },
    ],
  };
  const failed = importReport(check, null);
  assert.match(failed, /沒有建立任何題目/);
  assert.match(failed, /✗ 第 3 列 b：prompt: too short/);
  assert.match(failed, /! 整張表：balance/);
  assert.match(importReport({ rows: 2, errors: 0, warnings: 0, problems: [] }, 2), /已建立 2 題草稿/);
});

test('approval needs a verification date and a named reviewer; drafts may leave both empty', () => {
  assert.equal(reviewProblem({ status: 'draft' }), null);
  assert.match(reviewProblem({ status: 'approved', verified_at: null, reviewer: 'r' }), /verified_at/);
  assert.match(reviewProblem({ status: 'approved', verified_at: '2026-12-01', reviewer: '  ' }), /reviewer/);
  assert.equal(reviewProblem({ status: 'approved', verified_at: '2026-12-01', reviewer: 'Ann' }), null);
});

test('image questions share 「這是什麼？」 and become a pending picture plus an image prompt', () => {
  const sha = 'c'.repeat(64);
  const img = (key, file, answer) =>
    q(key, {
      factFamily: `ff-${key}`,
      promptType: 'IMAGE_TEXT',
      prompt: '這是什麼？',
      mc: undefined,
      text: { canonical: answer, aliases: [], negatives: [], profile: 'default-v1' },
      media: {
        file,
        alt: '一顆水果',
        license: 'CC-BY-4.0',
        holder: 'Someone',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:X.jpg',
        sha256: sha,
      },
    });
  const files = new Map([
    ['apple.jpg', 'file-1'],
    ['pear.jpg', 'file-2'],
  ]);
  const { problems, plan } = planDraftImport(
    [img('i1', 'apple.jpg', '蘋果'), img('i2', 'pear.jpg', '梨子')],
    topics,
    new Set(['這是什麼？']),
    new Set(),
    files,
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(plan[0].prompt, { type: 'IMAGE_TEXT', text: '這是什麼？' });
  assert.deepEqual(plan[0].media, {
    source: 'file-1',
    kind: 'image',
    alt: '一顆水果',
    rights_ref: 'CC-BY-4.0 · Someone · https://commons.wikimedia.org/wiki/File:X.jpg',
    source_sha256: sha,
    status: 'pending',
  });
  // the same picture with the same answer in the same topic is already in the CMS
  const again = planDraftImport(
    [img('i3', 'apple.jpg', ' 蘋果 ')],
    topics,
    new Set(),
    new Set([imageQuestionKey(sha, '蘋果', ['nature'])]),
    files,
  );
  assert.equal(again.plan.length, 0);
  assert.match(again.problems[0], /同一張圖/);
  const missing = planDraftImport([img('i4', 'kiwi.jpg', '奇異果')], topics, new Set(), new Set(), files);
  assert.match(missing.problems[0], /找不到圖片 kiwi.jpg/);
});

test('image duplicates across sheets: one answer is one fact family per topic, one picture is one answer', () => {
  const img = (key, family, answer, sha) =>
    q(key, {
      factFamily: family,
      promptType: 'IMAGE_TEXT',
      prompt: '這是什麼？',
      mc: undefined,
      text: { canonical: answer, aliases: [], negatives: [], profile: 'default-v1' },
      media: { file: 'x.jpg', alt: '圖', license: 'OWN', holder: 'Me', sha256: sha },
    });
  const files = new Map([['x.jpg', 'file-x']]);
  const index = emptyImageIndex();
  // the CMS already has 「長頸鹿」 (family ff-giraffe) in nature, pictured by photo a
  index.byAnswer.set(imageAnswerKey('nature', '長頸鹿'), new Set([factFamilyUuid('ff-giraffe')]));
  index.byPicture.set(imagePictureKey('a'.repeat(64), 'nature'), new Set(['長頸鹿']));
  // another AI's photo of the same answer under a new family: a second question about one fact
  const other = planDraftImport([img('d1', 'ff-giraffe-2', '長頸鹿', 'b'.repeat(64))], topics, new Set(), index, files);
  assert.equal(other.plan.length, 0);
  assert.match(other.problems[0], /同一個 fact_family/);
  // the same answer with a new photo in the same family is a fine second picture
  const sibling = planDraftImport(
    [img('d2', 'ff-giraffe', '長頸鹿 ', 'b'.repeat(64))],
    topics,
    new Set(),
    index,
    files,
  );
  assert.deepEqual(sibling.problems, []);
  // the known photo with another answer
  const relabel = planDraftImport([img('d3', 'ff-horse', '馬', 'a'.repeat(64))], topics, new Set(), index, files);
  assert.match(relabel.problems.join('\n'), /一張圖不能有兩個答案/);
});
