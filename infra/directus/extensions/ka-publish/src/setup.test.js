import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  aliasRepairs,
  isLimitExceeded,
  applySetup,
  fieldBody,
  inactiveCollections,
  missingChoices,
  planSetup,
  readSeedIds,
  serviceRunner,
  STAFF_FIELD,
} from './setup.js';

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
    collectionMeta: Object.fromEntries(collections.map((c) => [c.collection, { ...(c.meta ?? {}) }])),
    fields: Object.fromEntries(collections.map((c) => [c.collection, (c.fields ?? []).map((f) => ({ ...f }))])),
    relations,
    dashboards: dashboards.dashboards.map((d) => d.name),
    userFields: ['id', 'email', STAFF_FIELD.field],
    userFieldMeta: { [STAFF_FIELD.field]: { ...STAFF_FIELD.meta } },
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

test('appends ka_config groups added later to the group dropdown, keeping what the CMS already has', () => {
  const cur = fullyApplied();
  const groupField = cur.fields.ka_config.find((f) => f.field === 'group');
  const wanted = groupField.meta.options.choices;
  const custom = { text: 'hand-added', value: 'hand-added' };
  // a CMS set up before the two newest groups existed, with one choice someone added by hand
  groupField.meta = {
    ...groupField.meta,
    options: { ...groupField.meta.options, allowOther: false, choices: [...wanted.slice(0, -2), custom] },
  };
  const ops = planSetup({ collections, dashboards }, cur);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, 'patchFieldMeta');
  assert.equal(ops[0].field, 'group');
  const choices = ops[0].meta.options.choices.map((c) => c.value);
  assert.deepEqual(choices.slice(-3), ['hand-added', ...wanted.slice(-2).map((c) => c.value)]);
  assert.equal(ops[0].meta.options.allowOther, false);
  assert.equal(missingChoices({ choices: wanted }, { choices: wanted }), null);
  assert.equal(missingChoices(undefined, undefined), null);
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
  assert.deepEqual(await applySetup(ops, serviceRunner(services, getSchema), (l) => lines.push(l)), {
    applied: 6,
    skipped: [],
    failed: [],
  });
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

const seeds = read('seed-items.json');

test('seed rows: the pack-only frame is created once, as a draft, and never touched again', async () => {
  const ops = planSetup({ collections, dashboards, seeds }, empty);
  const created = ops.filter((o) => o.op === 'createItem');
  assert.equal(created.length, seeds.items.length);
  const seed = created.filter((o) => o.body.id === 'frame-geo-neon-corgi');
  assert.equal(seed.length, 1);
  assert.equal(seed[0].collection, 'ka_shop_items');
  assert.equal(seed[0].body.status, 'draft');
  // the catalogue requires a price for a non-default item; the ended window keeps it out of sale
  assert.ok(seed[0].body.price > 0 && seed[0].body.currency);
  assert.ok(new Date(seed[0].body.available_to).getTime() < Date.parse('2026-12-01'));
  // items come after the collections they live in, and the staff field stays last
  assert.ok(ops.findIndex((o) => o.op === 'createItem') > ops.map((o) => o.op).lastIndexOf('createCollection'));
  assert.deepEqual(ops.at(-1), { op: 'createField', collection: 'directus_users', body: STAFF_FIELD });
  // seed rows now span several collections (shop items, achievements, missions, announcements)
  const byCollection = (skip) => {
    const out = {};
    for (const x of seeds.items) if (x.item.id !== skip) (out[x.collection] ??= []).push(String(x.item.id));
    return out;
  };
  const present = { ...fullyApplied(), items: byCollection() };
  assert.deepEqual(planSetup({ collections, dashboards, seeds }, present), []);
  // an editor deleting it later gets it back as a draft, nothing else changes
  assert.deepEqual(
    planSetup(
      { collections, dashboards, seeds },
      { ...fullyApplied(), items: byCollection('frame-geo-neon-corgi') },
    ).map((o) => [o.op, o.body?.id]),
    [['createItem', 'frame-geo-neon-corgi']],
  );
});

test('seed rows: launch cosmetics are drafts with no sale window; prices only as fill-on-empty values', () => {
  const art = seeds.items.filter((x) => x.source === 'art-manifest');
  assert.ok(art.length >= 70);
  const ids = new Set(seeds.items.map((x) => x.item.id));
  assert.equal(ids.size, seeds.items.length);
  for (const { collection, item, fill } of art) {
    assert.equal(collection, 'ka_shop_items');
    assert.equal(item.status, 'draft');
    for (const k of ['available_from', 'available_to']) assert.equal(item[k], undefined, `${item.id}.${k}`);
    // operations-ready §4: the Owner-approved price table is written only into empty draft fields (planSetup fill)
    for (const k of ['price', 'currency', 'is_default'])
      if (item[k] !== undefined && item[k] !== null)
        assert.ok(fill?.includes(k), `${item.id}.${k} must be a fill field`);
    assert.match(item.id, /^[a-z0-9_-]{1,64}$/);
    assert.equal(item.asset_id, item.id);
    for (const b of item.bundle_items ?? []) assert.ok(ids.has(b), `${item.id} bundles ${b}`);
  }
  // achievement titles are unlocked, never sold: they are not shop rows (KI-SHOP-01)
  assert.ok(!art.some((x) => x.item.id === 'title-knowledge-collector'));
});

test('readSeedIds asks only collections that exist', async () => {
  const asked = [];
  const ids = await readSeedIds(seeds, ['ka_shop_items'], async (c, want) => {
    asked.push([c, want]);
    return [{ id: 'frame-geo-neon-corgi' }];
  });
  const collectionsSeeded = [...new Set(seeds.items.map((x) => x.collection))];
  const none = Object.fromEntries(collectionsSeeded.map((c) => [c, []]));
  assert.deepEqual(ids, { ...none, ka_shop_items: ['frame-geo-neon-corgi'] });
  assert.deepEqual(asked, [
    ['ka_shop_items', seeds.items.filter((x) => x.collection === 'ka_shop_items').map((x) => String(x.item.id))],
  ]);
  assert.deepEqual(await readSeedIds(seeds, [], async () => assert.fail('not called')), none);
});

test('serviceRunner creates a seed row through ItemsService', async () => {
  const made = [];
  class ItemsService {
    constructor(collection) {
      this.collection = collection;
    }
    async createOne(body) {
      made.push([this.collection, body.id]);
      return body.id;
    }
  }
  const run = serviceRunner({ ItemsService }, async () => ({}));
  await run({ op: 'createItem', collection: 'ka_shop_items', body: { id: 'x' } });
  assert.deepEqual(made, [['ka_shop_items', 'x']]);
});

test('repairs hosted Live Ops and shop-manifest drift without touching existing schema', () => {
  const cur = fullyApplied();
  cur.collections = cur.collections.filter((name) => name !== 'ana_liveops');
  delete cur.fields.ana_liveops;
  cur.fields.ka_shop_items = cur.fields.ka_shop_items.filter((field) => field.field !== 'theme_manifest');
  const ops = planSetup({ collections, dashboards }, cur);
  assert.deepEqual(
    ops.map(({ op, collection }) => [op, collection]),
    [
      ['createField', 'ka_shop_items'],
      ['createCollection', 'ana_liveops'],
    ],
  );
  assert.equal(ops[0].body.field, 'theme_manifest');
  assert.equal(ops[0].body.type, 'json');
  assert.equal(ops[1].body.collection, 'ana_liveops');
});

test('question relations: foreign keys that cascade, reverse lists, previews in the row templates', () => {
  const cur = fullyApplied();
  cur.relations = cur.relations.filter((r) => !['ka_prompts', 'ka_variants', 'ka_options'].includes(r.collection));
  for (const c of ['ka_prompts', 'ka_options']) cur.collectionMeta[c] = { display_template: null };
  const ops = planSetup({ collections, dashboards }, cur);
  const rel = ops.filter((o) => o.op === 'createRelation').map((o) => o.body);
  assert.deepEqual(
    rel.map((r) => [r.collection, r.field, r.related_collection, r.meta?.one_field, r.schema]),
    [
      ['ka_prompts', 'question', 'ka_questions', 'prompts', { on_delete: 'CASCADE' }],
      ['ka_prompts', 'media', 'ka_media', undefined, { on_delete: 'SET NULL' }],
      ['ka_variants', 'question', 'ka_questions', 'variants', { on_delete: 'CASCADE' }],
      ['ka_variants', 'prompt', 'ka_prompts', 'variants', { on_delete: 'CASCADE' }],
      ['ka_options', 'variant', 'ka_variants', 'options', { on_delete: 'CASCADE' }],
    ],
  );
  assert.deepEqual(
    ops.filter((o) => o.op === 'patchCollectionMeta').map((o) => o.collection),
    ['ka_prompts', 'ka_options'],
  );
});

test('relations made with NO ACTION (2026-12-18) move to CASCADE; old templates are replaced, the Owner’s own kept', () => {
  const cur = fullyApplied();
  cur.relations = cur.relations.map((r) =>
    ['ka_prompts', 'ka_variants', 'ka_options'].includes(r.collection) && r.schema?.on_delete === 'CASCADE'
      ? { ...r, schema: { on_delete: 'NO ACTION' } }
      : r,
  );
  cur.collectionMeta.ka_questions = { display_template: '{{category}}・v{{version}}・{{status}}' };
  cur.collectionMeta.ka_variants = { display_template: '{{id}}' }; // the Owner's own
  const ops = planSetup({ collections, dashboards }, cur);
  assert.deepEqual(
    ops.filter((o) => o.op === 'patchRelation').map((o) => [o.collection, o.field, o.patch]),
    [
      ['ka_prompts', 'question', { schema: { on_delete: 'CASCADE' } }],
      ['ka_variants', 'question', { schema: { on_delete: 'CASCADE' } }],
      ['ka_variants', 'prompt', { schema: { on_delete: 'CASCADE' } }],
      ['ka_options', 'variant', { schema: { on_delete: 'CASCADE' } }],
    ],
  );
  assert.deepEqual(
    ops.filter((o) => o.op === 'patchCollectionMeta').map((o) => [o.collection, o.meta]),
    [['ka_questions', { display_template: '{{prompt_preview}}' }]],
  );
});

test('a list template in options follows the file; choices stay additive; setup-only keys never reach Directus', () => {
  const cur = fullyApplied();
  cur.fields.ka_variants = cur.fields.ka_variants.map((f) =>
    f.field === 'options'
      ? { ...f, meta: { ...f.meta, options: { template: '{{option_key}}. {{text}}', extra: 1 } } }
      : f,
  );
  const ops = planSetup({ collections, dashboards }, cur);
  assert.deepEqual(ops, [
    {
      op: 'patchFieldMeta',
      collection: 'ka_variants',
      field: 'options',
      meta: { options: { template: '{{option_key}}. {{text}} {{correct}}', extra: 1 } },
    },
  ]);
  const fresh = planSetup({ collections, dashboards }, { ...fullyApplied(), collections: [] });
  for (const o of fresh.filter((x) => x.op === 'createCollection')) {
    assert.equal('setup' in o.body, false);
    for (const f of o.body.fields) assert.equal('relation' in f, false);
  }
});

test('deactivated QuizMan collections are found for turning back on (Directus 12 licence limit)', () => {
  const cols = [
    { collection: 'ka_questions' },
    { collection: 'ka_topics' },
    { collection: 'ka_media' },
    { collection: 'ka_new' },
  ];
  const meta = {
    ka_questions: { status: 'inactive' },
    ka_topics: { status: 'active' },
    ka_media: {}, // Directus before 12: no status
    other_table: { status: 'inactive' }, // not ours
  };
  assert.deepEqual(inactiveCollections(cols, meta), ['ka_questions']);
  assert.deepEqual(inactiveCollections(cols, undefined), []);
});

test('the staff link keeps its Chinese label, note and placeholder: an older English-only field is updated', () => {
  const current = {
    ...empty,
    userFields: ['id', STAFF_FIELD.field],
    userFieldMeta: {
      [STAFF_FIELD.field]: { note: 'Game staff id (ops.staff.user_id) used for admin actions', readonly: false },
    },
  };
  const ops = planSetup({ collections: [], dashboards: { dashboards: [] } }, current);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, 'patchFieldMeta');
  assert.equal(ops[0].collection, 'directus_users');
  assert.deepEqual(Object.keys(ops[0].meta).sort(), ['interface', 'note', 'options', 'translations']);
  assert.match(ops[0].meta.note, /員工編號/);
});

test('a collection over the licence limit is skipped with everything that needs it; the rest of the plan still runs', async () => {
  const ran = [];
  const run = async (o) => {
    if (o.op === 'createCollection' && o.collection === 'ka_full')
      throw Object.assign(new Error('Collections limit exceeded'), { code: 'LIMIT_EXCEEDED' });
    ran.push(`${o.op}:${o.collection ?? o.body?.collection}:${o.field ?? o.body?.field ?? ''}`);
  };
  const ops = [
    { op: 'createCollection', collection: 'ka_full', body: { collection: 'ka_full', fields: [] } },
    { op: 'createField', collection: 'ka_full', body: { field: 'x' } },
    { op: 'createField', collection: 'ka_topics', body: { field: 'link', schema: { foreign_key_table: 'ka_full' } } },
    { op: 'createRelation', body: { collection: 'ka_topics', field: 'link', related_collection: 'ka_full' } },
    { op: 'createItem', collection: 'ka_full', body: { id: 1 } },
    { op: 'patchFieldMeta', collection: 'ka_topics', field: 'name', meta: { note: 'n' } },
    { op: 'createField', collection: 'directus_users', body: STAFF_FIELD },
  ];
  const lines = [];
  assert.deepEqual(await applySetup(ops, run, (l) => lines.push(l)), { applied: 2, skipped: ['ka_full'], failed: [] });
  assert.deepEqual(ran, ['patchFieldMeta:ka_topics:name', 'createField:directus_users:ka_staff_id']);
  assert.match(lines[0], /skipped collection ka_full/);
  // any other failure is reported and the rest still runs
  const other = await applySetup(
    [
      { op: 'createCollection', collection: 'ka_bad', body: { collection: 'ka_bad', fields: [] } },
      { op: 'createField', collection: 'ka_bad', body: { field: 'f' } },
      { op: 'patchFieldMeta', collection: 'ka_topics', field: 'name', meta: { note: 'n' } },
    ],
    async (o) => {
      if (o.op === 'createCollection') throw Object.assign(new Error('boom'), { extensions: { reason: 'bad field' } });
    },
  );
  assert.deepEqual(other, { applied: 1, skipped: [], failed: [{ step: '+ ka_bad', message: 'bad field' }] });
  assert.equal(isLimitExceeded({ extensions: { code: 'LIMIT_EXCEEDED' } }), true);
  assert.equal(isLimitExceeded(new Error('other')), false);
});

test('an editor field moves from a raw JSON box to tags with presets (ka_topics.tags gets the duel preset)', () => {
  const topics = collections.find((c) => c.collection === 'ka_topics');
  const tags = topics.fields.find((f) => f.field === 'tags');
  const current = fullyApplied();
  current.fields.ka_topics = current.fields.ka_topics.map((f) =>
    f.field === 'tags' ? { ...f, meta: { required: false } } : f,
  );
  const ops = planSetup({ collections, dashboards }, current).filter((o) => o.collection === 'ka_topics');
  assert.equal(ops.length, 1);
  assert.equal(ops[0].meta.interface, 'tags');
  assert.deepEqual(ops[0].meta.options, tags.meta.options);
  assert.ok(ops[0].meta.options.presets.includes('duel'));
});

test('a presentation field saved as special no-data alone is found for repair (Directus never reads it back)', () => {
  const repairs = aliasRepairs(collections);
  assert.deepEqual(repairs, [
    { collection: 'ka_redeem_campaigns', field: 'public_code', stored: 'no-data', wanted: 'alias,no-data' },
  ]);
  // every alias field of the files names an alias type, so Directus lists it
  for (const c of collections)
    for (const f of c.fields ?? [])
      if (f.type === 'alias')
        assert.ok(
          f.meta.special.some((s) => ['alias', 'o2m', 'm2m', 'm2a', 'o2a', 'files', 'translations'].includes(s)),
          `${c.collection}.${f.field}`,
        );
});

test('a dropdown choice the schema also lists takes its label (draft → 草稿); values and extra choices stay', () => {
  const current = {
    choices: [
      { text: 'draft', value: 'draft' },
      { text: 'owner extra', value: 'x' },
    ],
  };
  const wanted = {
    choices: [
      { text: '草稿', value: 'draft' },
      { text: '送審中', value: 'in_review' },
    ],
  };
  assert.deepEqual(missingChoices(current, wanted).choices, [
    { text: '草稿', value: 'draft' },
    { text: 'owner extra', value: 'x' },
    { text: '送審中', value: 'in_review' },
  ]);
  assert.equal(missingChoices(wanted, wanted), null);
});

test('every CMS field has a Traditional Chinese label and picker relations are defined', () => {
  for (const c of collections)
    for (const f of c.fields) {
      const label = c.collection + '.' + f.field;
      assert.ok(
        f.meta.translations?.some((t) => t.language === 'zh-TW' && /\p{Script=Han}/u.test(t.translation)),
        label,
      );
      if (f.meta.interface === 'select-dropdown-m2o') assert.ok(f.schema?.foreign_key_table, label);
      for (const option of f.meta.options?.choices ?? [])
        assert.match(option.text, /\p{Script=Han}|^(?:Android|iOS|[A-D])$/u, label);
    }
});
test('repair missing release picker on existing installs without deleting approval history', () => {
  const cur = fullyApplied();
  cur.relations = cur.relations.filter((r) => r.collection !== 'ka_release_approvals');
  const op = planSetup({ collections, dashboards }, cur).find(
    (o) => o.op === 'createRelation' && o.body.field === 'release',
  );
  assert.equal(op.body.related_collection, 'ka_releases');
  assert.equal(op.body.schema.on_delete, 'RESTRICT');
});

test('only four approval inputs remain and no operator can edit the publish result in the form', () => {
  const fields = (name) => collections.find((c) => c.collection === name).fields;
  assert.deepEqual(
    fields('ka_release_approvals')
      .filter((f) => !f.meta.hidden)
      .map((f) => f.field),
    ['release', 'comment', 'confirm_phrase', 'otp'],
  );
  assert.equal(fields('ka_releases').find((f) => f.field === 'publish_result').meta.readonly, true);
});
