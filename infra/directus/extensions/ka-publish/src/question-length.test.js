import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QUESTION_LENGTH, readable } from './question-length.js';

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
