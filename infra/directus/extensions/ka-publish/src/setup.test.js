import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applySetup, fieldBody, planSetup, serviceRunner, STAFF_FIELD } from './setup.js';

const read = (n) => JSON.parse(readFileSync(new URL(`../../../schema/${n}`, import.meta.url), 'utf8'));
const collections = read('collections.json');
const dashboards = read('dashboards.json');
const empty = { collections: [], fields: {}, relations: [], dashboards: [], userFields: [] };

/** What Directus would hold after the plan ran: every collection, field, relation and dashboard. */
function fullyApplied() {
  const relations = [];
  for (const c of collections)
    for (const f of c.fields ?? [])
      if (f.schema?.foreign_key_table)
        relations.push({
          collection: c.collection,
          field: f.field,
          meta: f.relation?.one_field ? { one_field: f.relation.one_field } : {},
          schema: f.relation?.on_delete ? { on_delete: f.relation.on_delete } : {},
        });
  return {
    collections: collections.map((c) => c.collection),
    fields: Object.fromEntries(collections.map((c) => [c.collection, (c.fields ?? []).map((f) => ({ ...f }))])),
    relations,
    dashboards: dashboards.dashboards.map((d) => d.name),
    userFields: ['id', 'email', STAFF_FIELD.field],
  };
}

test('a fresh CMS gets every collection, relation, dashboard and the staff field, in that order', () => {
  const ops = planSetup({ collections, dashboards }, empty);
  const kinds = ops.map((o) => o.op);
  assert.equal(kinds.filter((k) => k === 'createCollection').length, collections.length);
  assert.equal(kinds.filter((k) => k === 'createDashboard').length, dashboards.dashboards.length);
  assert.ok(kinds.includes('createRelation'));
  assert.ok(kinds.lastIndexOf('createCollection') < kinds.indexOf('createRelation'));
  assert.deepEqual(ops.at(-1), { op: 'createField', collection: 'directus_users', body: STAFF_FIELD });
  // the setup-only `relation` key never reaches Directus
  for (const o of ops.filter((x) => x.op === 'createCollection'))
    for (const f of o.body.fields) assert.equal('relation' in f, false);
});

test('a CMS that is already set up needs nothing (safe to run on every start)', () => {
  assert.deepEqual(planSetup({ collections, dashboards }, fullyApplied()), []);
});

test('adds a field that came later and aligns editor meta, never dropping anything', () => {
  const cur = fullyApplied();
  const first = collections[0];
  cur.fields[first.collection] = cur.fields[first.collection]
    .slice(1)
    .map((f) => (f.meta ? { ...f, meta: { ...f.meta, note: 'old note', required: !f.meta.required } } : f));
  cur.fields.extra_collection = [{ field: 'x' }];
  const ops = planSetup({ collections, dashboards }, cur);
  assert.deepEqual(ops[0], {
    op: 'createField',
    collection: first.collection,
    body: fieldBody(first.fields[0]),
  });
  assert.ok(ops.slice(1).every((o) => o.op === 'patchFieldMeta' && o.collection === first.collection));
  assert.ok(ops.every((o) => !o.op.startsWith('delete')));
});

test('fixes a relation whose reverse list or delete rule drifted, and keeps existing dashboards by name', () => {
  const cur = fullyApplied();
  const withOneField = cur.relations.find((r) => r.meta.one_field);
  assert.ok(withOneField, 'collections.json has at least one O2M drill-down');
  const want = withOneField.meta.one_field;
  withOneField.meta = {};
  const ops = planSetup({ collections, dashboards }, cur);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, 'patchRelation');
  assert.deepEqual(ops[0].patch, { meta: { one_field: want } });
});

test('the hook runner calls Directus services and creates panels on the new dashboard', async () => {
  const calls = [];
  const services = {
    CollectionsService: class {
      constructor(opts) {
        assert.ok(opts.schema);
      }
      createOne(b) {
        calls.push(['collection', b.collection]);
      }
    },
    FieldsService: class {
      createField(c, f) {
        calls.push(['field', c, f.field]);
      }
      updateField(c, f) {
        calls.push(['meta', c, f.field, f.meta]);
      }
    },
    RelationsService: class {
      createOne(b) {
        calls.push(['relation', b.collection, b.field]);
      }
      updateOne(c, f, p) {
        calls.push(['relationPatch', c, f, p]);
      }
    },
    DashboardsService: class {
      createOne(b) {
        calls.push(['dashboard', b.name]);
        return 'd1';
      }
    },
    PanelsService: class {
      createOne(p) {
        calls.push(['panel', p.dashboard, p.name]);
      }
    },
  };
  const getSchema = async () => ({ collections: {} });
  const ops = [
    { op: 'createCollection', collection: 'a', body: { collection: 'a', fields: [] } },
    { op: 'createField', collection: 'directus_users', body: STAFF_FIELD },
    { op: 'patchFieldMeta', collection: 'a', field: 'f', meta: { note: 'n' } },
    { op: 'createRelation', body: { collection: 'a', field: 'r', related_collection: 'b' } },
    { op: 'patchRelation', collection: 'a', field: 'r', patch: { meta: { one_field: 'x' } } },
    { op: 'createDashboard', name: 'D', board: { name: 'D' }, panels: [{ name: 'P1' }, { name: 'P2' }] },
  ];
  const lines = [];
  assert.equal(await applySetup(ops, serviceRunner(services, getSchema), (l) => lines.push(l)), 6);
  assert.deepEqual(calls, [
    ['collection', 'a'],
    ['field', 'directus_users', 'ka_staff_id'],
    ['meta', 'a', 'f', { note: 'n' }],
    ['relation', 'a', 'r'],
    ['relationPatch', 'a', 'r', { meta: { one_field: 'x' } }],
    ['dashboard', 'D'],
    ['panel', 'd1', 'P1'],
    ['panel', 'd1', 'P2'],
  ]);
  assert.equal(lines.at(-1), '+ dashboard D (2 panels)');
  await assert.rejects(serviceRunner(services, getSchema)({ op: 'dropEverything' }), /unknown setup step/);
});
