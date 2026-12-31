import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bankReport, csvParts, rankedReadable } from './bulk-import.js';

test('a bank is cut on row borders, each part with the header, also inside quoted line breaks', () => {
  const text = 'a,b\n1,"x\ny"\n2,z\n3,w\n';
  const { rows, parts } = csvParts(text, 2);
  assert.equal(rows, 3);
  assert.deepEqual(parts, ['a,b\n1,"x\ny"\n2,z', 'a,b\n3,w']);
});

test('only questions that read quickly enter ranked play', () => {
  const q = (prompt, option) => ({ prompt, mc: { options: [option, 'b'] } });
  assert.equal(rankedReadable(q('短題目？', '短')), true);
  assert.equal(rankedReadable(q('長'.repeat(71), '短')), false);
  assert.equal(rankedReadable(q('短題目？', '長'.repeat(17))), false);
});

test('the report says what was added and that nothing was deleted', () => {
  const text = bankReport({ rows: 3, created: 2, skipped: 1, topics: 0, ranked: 1, retired: 5, problems: [] });
  assert.match(text, /新增 2 題/);
  assert.match(text, /沒有刪除/);
  assert.match(bankReport({ created: 0, problems: ['壞掉'] }), /沒有匯入任何題目/);
});

test('the report lists the new questions that break a writing rule', () => {
  const text = bankReport({ rows: 2, created: 1, skipped: 0, refused: ['q-2：題目 50 字，超過 45 字'], problems: [] });
  assert.match(text, /有 1 題不符合出題規則，沒有匯入/);
  assert.match(text, /q-2/);
});
