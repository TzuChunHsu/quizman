import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSurvivalDraft } from './survival-draft.js';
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
