import test from 'node:test';
import assert from 'node:assert/strict';
import { bind, move, parseCsv, validateAnswers, csv } from './bank-core.js';
const t = { slug: 'math', category: 'science' };
test('preserve prior topics, quotes, lines, bind once', () => {
  const s = 'prompt,topics\n"one, ""two""\nthree",other';
  assert.deepEqual(parseCsv(bind(bind(s, t), t))[1], ['one, "two"\nthree', 'other|math', 'science']);
});
test('reject conflicting categories and incomplete rows', () => {
  for (const s of ['a,b\na', 'category\nlife', 'a\n' + 'x\n'.repeat(501)]) assert.throws(() => bind(s, t));
});
test('safe spreadsheet and scoped moves', () => {
  assert.equal(parseCsv(csv([['=1']]))[0][0], "'=1");
  assert.deepEqual(move(['a', 'b', 'c'], 'a', 'c'), ['b', 'c']);
});
test('catch ambiguous aliases', () =>
  assert.throws(() => validateAnswers({ id: 'a', answers: [{ id: 'a.0001', canonical: 'A', aliases: ['ａ'] }] })));
