import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSurvivalDraft, survivalPackRows } from './survival-draft.js';
import { draftRow, appendAnswers, nextAnswerId } from '../../ka-candidate-review/src/bank-core.js';
const base = {
  schemaVersion: 1,
  id: 'fruit',
  version: 0,
  nameZhTW: '水果',
  nameEn: 'Fruit',
  boundaryZhTW: '可食水果',
  license: 'TBD',
  ageRating: 'ALL',
  difficulty: 'EASY',
  origin: 'AI_DRAFT',
  sources: [{ text: '待查' }],
  answers: [],
};
const sample = appendAnswers(base, 'canonical,synonyms,aliases,variants\n鳳梨,菠蘿,Pineapple,\n香蕉,,banana,');
test('import creates a draft, never publishes, and rejects stale edits', () => {
  const first = draftRow({ ...sample, enabled: true, publishStatus: 'PUBLISHED' }, 1);
  assert.equal(checkSurvivalDraft(first).bank.enabled, false);
  assert.throws(() => checkSurvivalDraft(first, first));
  assert.throws(() => checkSurvivalDraft({ ...first, bank: { ...first.bank, enabled: true } }));
  const updated = { ...first.bank, sequence: first.sequence, answers: first.bank.answers.slice(0, 1) };
  assert.equal(nextAnswerId(updated), 'fruit.0003');
  checkSurvivalDraft(draftRow(updated, 2), first);
});
test('invalid append never changes existing answers', () => {
  for (const csv of ['canonical\nＰＩＮＥＡＰＰＬＥ', 'canonical\n菠蘿', 'x\n蘋果', 'canonical\nA,B'])
    assert.throws(() => appendAnswers(sample, csv));
  assert.equal(sample.answers.length, 2);
});
test('the approved export needs a saved human-reviewed draft and matches the private exporter format', async () => {
  const { approvedBank } = await import('../../ka-candidate-review/src/bank-core.js');
  const saved = checkSurvivalDraft(draftRow({ ...sample, origin: 'HUMAN', license: 'CC-BY-4.0' }, 1)).bank;
  const out = approvedBank({ ...saved, sequence: 2 }, ' ZJ ', '2026-12-18');
  assert.deepEqual(out.review, { status: 'APPROVED', reviewer: 'ZJ', reviewedAt: '2026-12-18' });
  assert.equal(out.publishStatus, 'PUBLISHED');
  assert.equal(out.enabled, true);
  assert.equal(out.version, 1);
  assert.equal('sequence' in out, false);
  assert.throws(() => approvedBank({ ...saved, origin: 'AI_DRAFT' }, 'ZJ', '2026-12-18'), /HUMAN/);
  assert.throws(() => approvedBank({ ...saved, license: 'TBD' }, 'ZJ', '2026-12-18'), /授權/);
  assert.throws(() => approvedBank({ ...sample, origin: 'HUMAN', license: 'CC0' }, 'ZJ', '2026-12-18'), /儲存/);
  assert.throws(() => approvedBank(saved, ' ', '2026-12-18'), /核准者/);
});

test('a pack stores every category as the next unreviewed draft and skips what did not change', () => {
  const { bank } = draftRow(sample, 1);
  const file = (b) => new Map([['fruit.json', Buffer.from(JSON.stringify(b))]]);
  const claimed = { ...bank, enabled: true, publishStatus: 'PUBLISHED', review: { status: 'APPROVED', reviewer: 'x' } };
  const first = survivalPackRows(file(claimed), new Map());
  assert.deepEqual(first.problems, []);
  assert.equal(first.rows[0].stamp, 'fruit:1');
  assert.deepEqual([first.rows[0].bank.enabled, first.rows[0].bank.review.status], [false, 'UNREVIEWED']);
  const latest = new Map([['fruit', first.rows[0]]]);
  assert.deepEqual(survivalPackRows(file(claimed), latest), { rows: [], problems: [], same: 1 });
  const more = { ...bank, answers: [...bank.answers, { id: 'fruit.0003', canonical: '芒果' }] };
  const second = survivalPackRows(file(more), latest);
  assert.deepEqual([second.rows[0].stamp, second.rows[0].bank.version], ['fruit:2', 2]);
  const clash = { ...bank, answers: [...bank.answers, { id: 'fruit.0003', canonical: '菠蘿' }] };
  assert.match(survivalPackRows(file(clash), new Map()).problems[0], /fruit\.json：答案重複/);
  assert.match(survivalPackRows(new Map([['x.json', Buffer.from('{')]]), new Map()).problems[0], /x\.json/);
});
