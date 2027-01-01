import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LIST_COLLECTIONS, listDefaults, missingListDefaults, SETTINGS_LAYOUT } from './list-defaults.js';

const collections = JSON.parse(readFileSync(new URL('../../../schema/collections.json', import.meta.url), 'utf8'));
const fields = new Map(
  (Array.isArray(collections) ? collections : collections.collections).map((c) => [
    c.collection,
    new Map(c.fields.map((f) => [f.field, f])),
  ]),
);

test('every default column and sort is a field of its collection', () => {
  for (const c of LIST_COLLECTIONS) {
    if (c === 'ka_config_fields') continue; // opens the settings page
    const { fields: columns, sort = [] } = listDefaults(c).layout_query.tabular;
    for (const f of [...columns, ...sort.map((x) => x.replace(/^-/, ''))])
      assert.ok(fields.get(c)?.has(f), `${c}.${f}`);
    for (const f of columns) assert.ok(!fields.get(c).get(f).meta?.hidden || f === 'id', `${c}.${f} is hidden`);
  }
});

test('a shared default that exists is left alone; a bookmark is not a default', () => {
  const missing = missingListDefaults([
    { collection: 'ka_topics', bookmark: null },
    { collection: 'ana_kpi', bookmark: '我的指標' },
  ]);
  assert.ok(!missing.includes('ka_topics'));
  assert.ok(missing.includes('ana_kpi'));
});

test('the settings list opens the page with all settings', () => {
  assert.equal(listDefaults('ka_config_fields').layout, SETTINGS_LAYOUT);
});
