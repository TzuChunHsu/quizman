import assert from 'node:assert/strict';
import test from 'node:test';
import { snapshotRows } from './analytics.js';
import { plainRows, replaceProjection, upsertRows } from './projection.js';

/** A query builder that records what it was asked for. */
function recorder() {
  const calls = [];
  const db = (table) => {
    const q = {
      insert: (rows) => (calls.push(['insert', table, rows.length]), q),
      onConflict: (key) => (calls.push(['conflict', key]), q),
      merge: async () => undefined,
      whereNot: (...a) => (calls.push(['whereNot', ...a]), q),
      orWhereNull: (c) => (calls.push(['orWhereNull', c]), q),
      del: async () => calls.push(['del', table]),
    };
    return q;
  };
  db.transaction = async (fn) => {
    calls.push(['begin']);
    await fn(db);
    calls.push(['commit']);
  };
  return { db, calls };
}

test('lists and objects become the text their column holds, and a repeated id is sent once', () => {
  assert.deepEqual(
    plainRows([
      { id: 'a', n: 1 },
      { id: 'b', flags: ['TOO_EASY', 'SLOW'], option_counts: { x: 2 }, releases: ['r1'], note: undefined, on: false },
      { id: 'a', n: 2 },
    ]),
    [
      { id: 'a', n: 2 },
      { id: 'b', flags: '["TOO_EASY","SLOW"]', option_counts: '{"x":2}', releases: '["r1"]', note: null, on: false },
    ],
  );
});

test('a sync of 1,200 rows is three inserts and one delete, in one transaction', async () => {
  const { db, calls } = recorder();
  const rows = Array.from({ length: 1200 }, (_, i) => ({ id: `r${i}`, synced_at: 't2' }));
  await replaceProjection(db, 'ana_kpi', rows, 't2');
  assert.deepEqual(
    calls.filter((c) => c[0] !== 'conflict'),
    [
      ['begin'],
      ['insert', 'ana_kpi', 500],
      ['insert', 'ana_kpi', 500],
      ['insert', 'ana_kpi', 200],
      ['whereNot', 'synced_at', 't2'],
      ['orWhereNull', 'synced_at'],
      ['del', 'ana_kpi'],
      ['commit'],
    ],
  );
});

test('no rows means an empty table, and another key column can be given', async () => {
  const empty = recorder();
  await replaceProjection(empty.db, 'ana_kpi', [], 't');
  assert.ok(!empty.calls.some((c) => c[0] === 'insert'));
  assert.deepEqual(empty.calls.at(-2), ['del', 'ana_kpi']);
  const fields = recorder();
  await upsertRows(fields.db, 'ka_config_fields', [{ key: 'a' }], 'key');
  assert.deepEqual(fields.calls, [
    ['insert', 'ka_config_fields', 1],
    ['conflict', 'key'],
  ]);
});

test('every column of the analytics rows is a plain value or a list', () => {
  const snap = {
    generatedAt: 't',
    topics: [{ topicId: 't1', name: '主題', readyTiers: 1, totalTiers: 6 }],
    windows: [{ window: 'D7', from: '2027-01-01', to: '2027-01-07', rows: [] }],
  };
  for (const r of plainRows(snapshotRows(snap)))
    for (const v of Object.values(r)) assert.notEqual(typeof v, 'object', r.id);
});
