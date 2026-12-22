import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outcomeText, reportRow } from './question-reports.js';

const report = {
  reportId: 'r1',
  status: 'TRIAGED',
  reason: 'WRONG_ANSWER',
  note: '答案應該是 B',
  prompt: '台灣最高的山？',
  options: ['玉山', '雪山'],
  answer: '玉山',
  questionId: 'q1',
  nickname: '阿柯',
  guest: true,
  sameQuestion: 2,
  reportedAt: '2026-12-22T00:00:00Z',
};

test('a report row shows the question as the player saw it, with the answer marked', () => {
  const row = reportRow(report, new Set(['q1']));
  assert.equal(row.status, 'OPEN');
  assert.match(row.options_text, /✓ 玉山（正解）/);
  assert.equal(row.question, 'q1');
  assert.equal(row.nickname, '阿柯（訪客）');
  const gone = reportRow({ ...report, prompt: null, options: null, answer: null, nickname: null });
  assert.equal(gone.question, null);
  assert.match(gone.question_text, /不在題庫/);
});

test('the outcome says in words what happened to the reward', () => {
  assert.match(outcomeText({ ok: true, data: { outcome: 'PAID', gems: 15 } }), /已發 15 汪鑽/);
  assert.match(outcomeText({ ok: true, data: { outcome: 'ALREADY_DECIDED' } }), /沒有重複發放/);
  assert.match(outcomeText({ ok: false, status: 503 }), /沒有處理：503/);
});
