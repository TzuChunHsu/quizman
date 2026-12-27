import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INLINE_QUESTIONS, PART_QUESTIONS, sendRelease } from './release-parts.js';

const questions = (n) => Array.from({ length: n }, (_, i) => ({ id: i }));

test('a small release travels in one request', async () => {
  const sent = [];
  await sendRelease({ questions: questions(3) }, async (b) => sent.push(b), { storePart: () => assert.fail() });
  assert.deepEqual(sent, [{ manifest: { questions: questions(3) } }]);
});

test('a large release sends every question once, in order, then names the parts', async () => {
  const all = questions(INLINE_QUESTIONS + 1);
  const stored = [];
  const storePart = async (list) => {
    stored.push(list);
    return { ok: true, data: { part: `h${stored.length}` } };
  };
  const body = await sendRelease({ seq: 4, questions: all }, async (b) => b, { storePart });
  assert.deepEqual(stored.flat(), all);
  assert.ok(stored.every((l) => l.length <= PART_QUESTIONS));
  assert.deepEqual(body, { manifest: { seq: 4, questions: [] }, parts: stored.map((_, i) => `h${i + 1}`) });
});

test('a refused part stops the release and its reason is reported', async () => {
  const refused = { ok: false, error: { message: 'bad question' } };
  const r = await sendRelease({ questions: questions(INLINE_QUESTIONS + 1) }, () => assert.fail(), {
    storePart: async () => refused,
  });
  assert.equal(r, refused);
});

test('a publish after its check names the parts already stored', async () => {
  const manifest = { questions: questions(INLINE_QUESTIONS + 1) };
  let sent = 0;
  const storePart = async () => ({ ok: true, data: { part: `h${++sent}` } });
  const checked = await sendRelease(manifest, async (b) => b, { storePart });
  const n = sent;
  const published = await sendRelease({ ...manifest, approvedBy: ['x'] }, async (b) => b, { storePart });
  assert.equal(sent, n);
  assert.deepEqual(published.parts, checked.parts);
});
