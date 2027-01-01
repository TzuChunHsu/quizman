import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  desiredMeta,
  describeNavigationOp,
  navigationRunner,
  planNavigation,
  translations,
  withModules,
} from './navigation.js';

const read = (n) => JSON.parse(readFileSync(new URL(`../../../schema/${n}`, import.meta.url), 'utf8'));
const nav = read('navigation.json');
const collections = read('collections.json');
const table = (collection) => ({
  collection,
  meta: { collection, group: null, sort: null, hidden: false },
  schema: { name: collection },
});
const defaults = { project_name: 'Directus', default_language: 'en-US' };
// project settings that need no change: the names, and a module bar with our own modules
const settled = { ...nav.project.set, module_bar: withModules(nav.project.modules, null) };

test('every CMS collection is filed in exactly one folder, and nothing else is', () => {
  const defined = collections.map((c) => c.collection).sort();
  assert.deepEqual(Object.keys(nav.collections).sort(), defined);
  const folders = new Set(nav.folders.map((f) => f.collection));
  for (const [c, m] of Object.entries(nav.collections)) assert.ok(folders.has(m.group), `${c} → ${m.group}`);
  for (const f of folders) assert.ok(!defined.includes(f), `folder ${f} must not share a table name`);
});

test('every folder and collection has a zh-TW and an English name, and sort orders are unique', () => {
  for (const f of nav.folders) assert.ok(f.zh && f.en && f.icon, f.collection);
  for (const [c, m] of Object.entries(nav.collections)) assert.ok(m.zh && m.en, c);
  assert.equal(new Set(nav.folders.map((f) => f.sort)).size, nav.folders.length);
  for (const f of nav.folders) {
    const sorts = Object.values(nav.collections)
      .filter((m) => m.group === f.collection)
      .map((m) => m.sort);
    assert.equal(new Set(sorts).size, sorts.length, f.collection);
  }
});

test('sub-tables, managed drafts and tables with a better form of their own are hidden from the menu', () => {
  const hidden = Object.entries(nav.collections)
    .filter(([, m]) => m.hidden)
    .map(([c]) => c)
    .sort();
  assert.deepEqual(hidden, [
    'ka_config',
    'ka_options',
    'ka_prompts',
    'ka_store_skus',
    'ka_survival_drafts',
    'ka_variants',
    'ops_purchases',
    'ops_reports',
  ]);
});

test('translations carry zh-TW first and English second', () => {
  assert.deepEqual(translations({ zh: '題目', en: 'Questions' }), [
    { language: 'zh-TW', translation: '題目', singular: '題目', plural: '題目' },
    { language: 'en-US', translation: 'Questions', singular: 'Questions', plural: 'Questions' },
  ]);
});

test('a fresh CMS gets every folder first, then every collection meta, then the project settings', () => {
  const ops = planNavigation(nav, { collections: collections.map((c) => table(c.collection)), settings: defaults });
  const kinds = ops.map((o) => o.op);
  const firstPatch = kinds.indexOf('patchCollectionMeta');
  assert.equal(kinds.filter((k) => k === 'createFolder').length, nav.folders.length);
  assert.ok(kinds.slice(0, firstPatch).every((k) => k === 'createFolder'));
  assert.equal(kinds.filter((k) => k === 'patchCollectionMeta').length, collections.length);
  assert.deepEqual(ops.at(-1), { op: 'patchSettings', patch: settled });
  assert.equal(describeNavigationOp(ops[0]), `+ folder ${nav.folders[0].collection}`);
});

test('a CMS that already matches needs no change (safe to run on every start)', () => {
  const { folders, collections: wanted } = desiredMeta(nav);
  const current = {
    collections: [
      ...folders.map((f) => ({
        collection: f.collection,
        meta: { collection: f.collection, ...f.meta },
        schema: null,
      })),
      ...wanted.map((c) => ({
        collection: c.collection,
        meta: { collection: c.collection, icon: 'x', note: 'n', ...c.meta },
        schema: { name: c.collection },
      })),
    ],
    settings: settled,
  };
  assert.deepEqual(planNavigation(nav, current), []);
});

test('a manual move or rename in the CMS is put back on the next start', () => {
  const { folders, collections: wanted } = desiredMeta(nav);
  const current = {
    collections: [
      ...folders.map((f) => ({ collection: f.collection, meta: { ...f.meta }, schema: null })),
      ...wanted.map((c) => ({ collection: c.collection, meta: { ...c.meta }, schema: { name: c.collection } })),
    ],
    settings: settled,
  };
  const q = current.collections.find((c) => c.collection === 'ka_questions');
  q.meta = { ...q.meta, group: 'folder_system', translations: null };
  assert.deepEqual(planNavigation(nav, current), [
    {
      op: 'patchCollectionMeta',
      collection: 'ka_questions',
      meta: { group: 'folder_questions', translations: translations(nav.collections.ka_questions) },
    },
  ]);
});

test('project name and language are only set while they still hold the Directus defaults', () => {
  const base = { collections: [] };
  const mine = { ...settled, project_name: '我的後台', default_language: 'ja-JP' };
  assert.deepEqual(planNavigation({ ...nav, folders: [], collections: {} }, { ...base, settings: mine }), []);
  assert.deepEqual(
    planNavigation(
      { ...nav, folders: [], collections: {} },
      { ...base, settings: { ...settled, project_name: null, default_language: 'en-US' } },
    ),
    [{ op: 'patchSettings', patch: nav.project.set }],
  );
});

test('our own modules join the module bar once, after the content module, and stay off when they were turned off', () => {
  assert.deepEqual(
    settled.module_bar.slice(0, 2).map((m) => m.id),
    ['content', 'ka-settings'],
  );
  assert.ok(settled.module_bar.some((m) => m.id === 'settings' && m.locked));
  assert.equal(withModules(['ka-settings'], settled.module_bar), null);
  const off = [{ type: 'module', id: 'ka-settings', enabled: false }];
  assert.equal(withModules(['ka-settings'], off), null);
  const own = [{ type: 'module', id: 'files', enabled: true }];
  assert.deepEqual(
    withModules(['ka-settings'], own).map((m) => m.id),
    ['files', 'ka-settings'],
  );
});

test('a missing collection is skipped (table setup creates it first); a folder clashing with a table is an error', () => {
  const ops = planNavigation(nav, { collections: [], settings: settled });
  assert.ok(ops.every((o) => o.op === 'createFolder'));
  const clash = {
    collections: [{ collection: nav.folders[0].collection, meta: {}, schema: { name: 'x' } }],
    settings: {},
  };
  assert.throws(() => planNavigation(nav, clash), /clashes with a table/);
  const bad = { ...nav, collections: { ka_topics: { group: 'nope', sort: 1, zh: 'a', en: 'b' } } };
  assert.throws(() => planNavigation(bad, { collections: [], settings: {} }), /unknown folder nope/);
});

test('the runner creates folders without a table and patches meta and settings through Directus services', async () => {
  const calls = [];
  const services = {
    CollectionsService: class {
      createOne(b) {
        calls.push(['createOne', b]);
      }
      updateOne(k, b) {
        calls.push(['updateOne', k, b]);
      }
    },
    SettingsService: class {
      upsertSingleton(p) {
        calls.push(['upsertSingleton', p]);
      }
    },
  };
  const run = navigationRunner(services, async () => ({}));
  await run({ op: 'createFolder', collection: 'folder_x', meta: { icon: 'i' } });
  await run({ op: 'patchCollectionMeta', collection: 'ka_topics', meta: { sort: 1 } });
  await run({ op: 'patchSettings', patch: { default_language: 'zh-TW' } });
  assert.deepEqual(calls, [
    ['createOne', { collection: 'folder_x', meta: { icon: 'i' }, schema: null }],
    ['updateOne', 'ka_topics', { meta: { sort: 1 } }],
    ['upsertSingleton', { default_language: 'zh-TW' }],
  ]);
  await assert.rejects(run({ op: 'nope' }), /unknown navigation step/);
});
