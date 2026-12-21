import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  answerPreview,
  topicChoices,
  childLockProblem,
  mixedSaveProblem,
  nestedChanges,
  orphanRows,
  promptPreview,
  questionContentProblem,
  revisionPatch,
  revisionProblem,
  structureProblems,
  structureText,
} from './question-editor.js';

const mc = (id, opts) => ({
  variant: { id, prompt: 'p1', answer_mode: 'MULTIPLE_CHOICE' },
  options: opts.map(([option_key, text, correct], i) => ({ id: `${id}-${i}`, variant: id, option_key, text, correct })),
});
const good = mc('v1', [
  ['a', '玉山', true],
  ['b', '雪山', false],
  ['c', '合歡山', false],
  ['d', '阿里山', false],
]);
const prompts = [{ id: 'p1', type: 'TEXT', text: '台灣最高峰？' }];

test('an approved or retired question keeps its content; drafts and review fields stay editable', () => {
  for (const status of ['approved', 'retired']) {
    assert.match(questionContentProblem(status, { explanation: 'x' }), /內容已鎖定.*題目改版/);
    assert.match(questionContentProblem(status, { prompts: { create: [], update: [], delete: [] } }), /鎖定/);
    assert.match(questionContentProblem(status, { version: 3 }), /鎖定/);
    assert.equal(questionContentProblem(status, { status: 'retired', verified_at: 'x', reviewer: 'r' }), null);
    assert.equal(questionContentProblem(status, { topics: ['t'] }), null);
    assert.match(childLockProblem(status), /鎖定/);
  }
  for (const status of ['draft', 'in_review', undefined]) {
    assert.equal(questionContentProblem(status, { explanation: 'x', prompts: [] }), null);
    assert.equal(childLockProblem(status), null);
  }
});

test('a save that sends a question to review with nested changes is refused; a status-only save is not', () => {
  assert.equal(nestedChanges(undefined), false);
  assert.equal(nestedChanges({ create: [], update: [], delete: [] }), false);
  assert.equal(nestedChanges({ create: [{}], update: [], delete: [] }), true);
  assert.equal(nestedChanges(['id']), true);
  assert.match(
    mixedSaveProblem({ status: 'approved', variants: { create: [], update: [{ id: 'v' }], delete: [] } }),
    /先儲存/,
  );
  assert.equal(mixedSaveProblem({ status: 'approved' }), null);
  assert.equal(mixedSaveProblem({ status: 'draft', prompts: ['x'] }), null);
  assert.equal(mixedSaveProblem({ status: 'in_review', prompts: { create: [], update: [], delete: [] } }), null);
});

test('a complete choice question passes; 3 options, 0 or 2 correct, bad keys and blanks are named', () => {
  assert.deepEqual(structureProblems({ prompts, variants: [good.variant], options: good.options }), []);
  const three = mc('v1', [
    ['a', '玉山', true],
    ['b', '雪山', false],
    ['c', '合歡山', false],
  ]);
  assert.match(
    structureProblems({ prompts, variants: [three.variant], options: three.options }).join(),
    /剛好 4 個選項，現在有 3 個/,
  );
  const none = mc('v1', [
    ['a', '玉山', false],
    ['b', '雪山', false],
    ['c', '合歡山', false],
    ['d', '阿里山', false],
  ]);
  assert.match(
    structureProblems({ prompts, variants: [none.variant], options: none.options }).join(),
    /剛好 1 個正確選項，現在有 0 個/,
  );
  const two = mc('v1', [
    ['a', '玉山', true],
    ['a', '雪山', true],
    ['c', '', false],
    ['d', '阿里山', false],
  ]);
  const p = structureProblems({ prompts, variants: [two.variant], options: two.options }).join('|');
  assert.match(p, /現在有 2 個/);
  assert.match(p, /選項代號/);
  assert.match(p, /空白的選項/);
});

test('text entry needs a canonical answer; a question needs a prompt and a variant', () => {
  const t = { id: 'v2', prompt: 'p1', answer_mode: 'TEXT_ENTRY', canonical: ' ' };
  assert.match(structureProblems({ prompts, variants: [t] }).join(), /標準答案/);
  assert.deepEqual(structureProblems({ prompts, variants: [{ ...t, canonical: '玉山' }] }), []);
  const empty = structureProblems({});
  assert.match(empty.join(), /至少要有一個題幹/);
  assert.match(empty.join(), /至少要有一個作答變體/);
  assert.match(
    structureProblems({ prompts: [{ id: 'p1', type: 'IMAGE' }], variants: [{ ...t, canonical: 'x' }] }).join(),
    /題目媒體/,
  );
  assert.match(
    structureProblems({ prompts, variants: [{ ...t, canonical: 'x', prompt: 'other' }] }).join(),
    /不屬於這一題/,
  );
  assert.equal(structureText([]), null);
  assert.match(structureText(['a', 'b']), /^這一題還不能送審或核准：a；b$/);
});

test('previews: first prompt text (clipped), a picture marker, and the answer of each variant', () => {
  assert.equal(promptPreview(prompts), '台灣最高峰？');
  assert.equal(promptPreview([{ id: 'p', type: 'IMAGE', media: 'm' }]), '（圖片題）');
  assert.equal(promptPreview([]), null);
  const long = promptPreview([{ id: 'p', text: `  ${'長'.repeat(200)}\n` }]);
  assert.equal(long.length, 80);
  assert.ok(long.endsWith('…'));
  assert.equal(answerPreview(good.variant, good.options), '選擇題｜A. 玉山（正解）　B. 雪山　C. 合歡山　D. 阿里山');
  assert.equal(answerPreview(good.variant, []), '（還沒有選項）');
  assert.equal(
    answerPreview(
      good.variant,
      good.options.map((o) => ({ ...o, correct: false })),
    ),
    '（還沒有勾選正解）',
  );
  assert.equal(
    answerPreview(
      good.variant,
      good.options.map((o) => ({ ...o, correct: true })),
    ),
    '（正解不只一個）',
  );
  assert.equal(
    answerPreview({ answer_mode: 'TEXT_ENTRY', canonical: '玉山', aliases: ['Yushan', '新高山'] }),
    '填空｜答案：玉山（另有 2 個同義答案）',
  );
  assert.equal(answerPreview({ answer_mode: 'TEXT_ENTRY', canonical: '' }), '（還沒有標準答案）');
});

test('a revision takes an approved or retired question back to draft with the next version and no review stamp', () => {
  assert.equal(revisionProblem(null), '找不到這一題');
  assert.match(revisionProblem({ status: 'draft' }), /可以直接編輯/);
  assert.equal(revisionProblem({ status: 'approved' }), null);
  assert.equal(revisionProblem({ status: 'retired' }), null);
  assert.deepEqual(revisionPatch({ version: 2 }), { status: 'draft', version: 3, verified_at: null, reviewer: null });
  assert.equal(revisionPatch({ version: null }).version, 2);
});

test('orphans: rows whose question, prompt or variant is gone; live rows are kept', () => {
  const dead = orphanRows({
    questions: ['q1'],
    prompts: [
      { id: 'p1', question: 'q1' },
      { id: 'p2', question: 'gone' },
    ],
    variants: [
      { id: 'v1', question: 'q1', prompt: 'p1' },
      { id: 'v2', question: 'q1', prompt: 'p2' },
      { id: 'v3', question: 'gone', prompt: 'p1' },
    ],
    options: [
      { id: 'o1', variant: 'v1' },
      { id: 'o2', variant: 'v2' },
      { id: 'o3', variant: 'nope' },
    ],
  });
  assert.deepEqual(dead, { prompts: ['p2'], variants: ['v2', 'v3'], options: ['o2', 'o3'] });
});

test('the 所屬主題 dropdown lists every topic by name and slug, with the id as the value', () => {
  assert.deepEqual(
    topicChoices([
      { id: 'b', name: '動物', slug: 'animals', status: 'approved', sort: 2 },
      { id: 'a', name: '水果', slug: 'fruit', status: 'draft', sort: 1 },
      { id: 'c', name: '舊主題', slug: 'old', status: 'archived', sort: 3 },
    ]),
    [
      { text: '水果（fruit）（草稿）', value: 'a' },
      { text: '動物（animals）', value: 'b' },
      { text: '舊主題（old）（已封存）', value: 'c' },
    ],
  );
});

test('bulk approval limits reads and rejects a cross-question prompt in the last chunk', async () => {
  const { mountQuestionEditor } = await import('./question-editor-hook.js');
  const keys = Array.from({ length: 543 }, (_, i) => String(i));
  const filters = new Map();
  let reads = 0;
  let invalid = false;
  class ItemsService {
    constructor(name) {
      this.name = name;
    }
    async readByQuery({ filter, fields }) {
      reads++;
      const ids = Object.values(filter)[0]._in;
      assert.ok(ids.length <= 500);
      if (this.name === 'ka_questions') return ids.map((id) => ({ id, status: 'draft' }));
      if (this.name === 'ka_options') return [];
      assert.ok(fields.includes('question'));
      if (this.name === 'ka_prompts')
        return ids.map((question) => ({ question, id: 'p' + question, type: 'TEXT', text: 'Prompt' }));
      return ids.map((question) => ({
        question,
        id: 'v' + question,
        answer_mode: 'TEXT_ENTRY',
        canonical: 'Answer',
        prompt: invalid && question === '542' ? 'p541' : 'p' + question,
      }));
    }
  }
  mountQuestionEditor({
    filter: (key, fn) => filters.set(key, fn),
    action: () => {},
    services: { ItemsService },
    refuse: (message) => new Error(message),
  });
  const approve = () =>
    filters.get('ka_questions.items.update')(
      { status: 'approved' },
      { keys },
      { accountability: { user: 'editor' }, schema: {} },
    );
  await approve();
  assert.equal(reads, 8);
  invalid = true;
  await assert.rejects(approve, /542:/);
});
