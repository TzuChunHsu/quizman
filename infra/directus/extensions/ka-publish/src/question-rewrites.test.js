import assert from 'node:assert/strict';
import { test } from 'node:test';
import rewrites from './question-rewrites.json' with { type: 'json' };
import { applyRewrites, planRewrites, REWRITE_MAX, rewriter, textKey } from './question-rewrites.js';

test('every new text is short, ends as a question and is used once', () => {
  const texts = Object.values(rewrites).map(([, text]) => text);
  assert.ok(texts.length > 400);
  assert.equal(new Set(texts).size, texts.length);
  for (const [id, [key, text]] of Object.entries(rewrites)) {
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.match(key, /^[0-9a-f]{12}$/);
    assert.ok([...text].length <= REWRITE_MAX, text);
    assert.match(text, /[？。＿]$/, text);
  }
});

test('only a prompt that still holds the old text is changed', () => {
  const file = { a: [textKey('舊的長題目'), '短題目？'], b: [textKey('另一題'), '短？'] };
  const plan = planRewrites(file, [
    { id: 'a', question: 'q1', text: '舊的長題目' },
    { id: 'b', question: 'q2', text: 'Owner 改過的題目' },
    { id: 'c', question: 'q3', text: '不在檔案裡' },
  ]);
  assert.deepEqual(plan, [{ id: 'a', question: 'q1', text: '短題目？' }]);
});

test('applying writes the text, the preview and the version, and a second run changes nothing', async () => {
  const long = '長'.repeat(66);
  const tables = {
    ka_prompts: [{ id: 'a', question: 'q1', text: long }],
    ka_questions: [{ id: 'q1', prompt_preview: long, version: 1, status: 'approved' }],
  };
  const db = (name) => {
    let rows = tables[name];
    const chain = {
      whereRaw: (_sql, [max]) => ((rows = rows.filter((r) => [...r.text].length > max)), chain),
      where: (match) => ((rows = rows.filter((r) => Object.entries(match).every(([k, v]) => r[k] === v))), chain),
      orderBy: () => chain,
      select: async () => rows.map((r) => ({ ...r })),
      update: async (patch) => rows.forEach((r) => Object.assign(r, patch)),
    };
    return chain;
  };
  db.raw = (sql) => sql;
  db.transaction = (fn) => fn(db);
  const file = { a: [textKey(long), '短題目？'] };
  assert.equal(await applyRewrites(db, file), 1);
  assert.equal(tables.ka_prompts[0].text, '短題目？');
  assert.equal(tables.ka_questions[0].prompt_preview, '短題目？');
  assert.equal(tables.ka_questions[0].status, 'approved');
  assert.equal(await applyRewrites(db, file), 0);
});

test('a bank file with the long wording is recognised by the new text', () => {
  const long = '長'.repeat(66);
  const shorten = rewriter({ a: [textKey(long), '短題目？'] });
  assert.equal(shorten(long), '短題目？');
  assert.equal(shorten('別的題目？'), '別的題目？');
});
