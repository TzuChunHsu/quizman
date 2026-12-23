import assert from 'node:assert/strict';
import test from 'node:test';
import { batches, findCategories, newestDrafts, survivalReport } from './survival-launch.js';

const rows = [
  { slug: 'fruits', name: '水果', revision: 2 },
  { slug: 'fruits', name: '果', revision: 1 },
  { slug: 'dogs', name: '狗的品種', revision: 1 },
];

test('only the newest revision of a category goes live', () => {
  assert.deepEqual(
    [...newestDrafts(rows).values()].map((r) => `${r.slug}:${r.revision}`),
    ['fruits:2', 'dogs:1'],
  );
});

test('a category is found by its name or id; a typo is reported', () => {
  assert.deepEqual(findCategories([' 水果 ', 'FRUITS', 'dogs', '水過', ''], newestDrafts(rows)), {
    ids: ['fruits', 'dogs'],
    unknown: ['水過'],
  });
  assert.deepEqual(findCategories(null, newestDrafts(rows)), { ids: [], unknown: [] });
});

test('calls carry ten categories at most', () => {
  assert.deepEqual(
    batches([...Array(23).keys()]).map((b) => b.length),
    [10, 10, 3],
  );
});

test('the report says whether players can see the categories yet', () => {
  assert.match(survivalReport({ published: 118, answers: 9 }), /118 個主題新上架，共 9 個答案。\n玩家現在/);
  assert.match(survivalReport({ published: 1, answers: 9, open: false }), /下一次「內容發布」/);
  assert.match(survivalReport({ retired: ['水果'], problems: ['找不到主題「水過」'] }), /已下架：水果[^]*・找不到/);
  assert.match(survivalReport({}), /沒有/);
});
