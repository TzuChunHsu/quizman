import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QUESTION_LENGTH, readable, WRITING, writingProblem } from './question-length.js';

test('the length standard counts the prompt, each option and both together', () => {
  assert.equal(readable('題'.repeat(70), ['甲', '乙', '丙', '丁']), true);
  assert.equal(readable('題'.repeat(71), ['甲', '乙', '丙', '丁']), false);
  assert.equal(readable('題'.repeat(20), ['選'.repeat(21), '乙', '丙', '丁']), false);
  assert.equal(readable('題'.repeat(60), Array(4).fill('選'.repeat(16))), false); // 124 in all
  assert.equal(readable('🐕'.repeat(70)), true); // one emoji is one character
});

test('the question tools warn with the same numbers', () => {
  const source = readFileSync(new URL('../../../../../tools/question-bank/src/validate.ts', import.meta.url), 'utf8');
  const { prompt, option, total } = QUESTION_LENGTH;
  assert.ok(source.includes(`QUESTION_LENGTH = { prompt: ${prompt}, option: ${option}, total: ${total} }`));
});

test('a new question that breaks a writing rule is named, a good one is not', () => {
  const options = ['台北', '台中', '台南', '高雄'];
  assert.equal(writingProblem('台灣的首都是哪裡？', options, 0), null);
  assert.equal(writingProblem('長'.repeat(WRITING.prompt), options, 0), null);
  assert.match(writingProblem('長'.repeat(WRITING.prompt + 1), options, 0), /超過 45 字/);
  assert.match(writingProblem('《大都會》（Metropolis）是誰執導的？', options, 0), /外文/);
  assert.match(writingProblem('為什麼？', ['因為過多水分把糖溶解後析出', '太冷', '太熱', '太乾'], 0), /長度/);
  assert.equal(writingProblem('GPS（全球定位）至少要收到幾顆衛星？'), null);
});
