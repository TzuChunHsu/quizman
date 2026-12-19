// CMS table setup (collections, fields, relations, Insights dashboards, the staff-link field) from
// infra/directus/schema/*.json. One plan, two runners: the ka-publish hook applies it through Directus services when
// the CMS container starts (no local computer needed), and scripts/bootstrap.mjs applies it over the REST API for
// local development. Only adds what is missing and aligns editor meta; it never alters or drops a column, a
// collection or a dashboard. Roles, policies, permissions and bookmarks are applied separately by access.js from schema/access/*.json.

// Editor meta the schema files own. Compared by value (objects as JSON); `options` is only ever added to (choices).
// Form layout too (2026-12-19, "後台怎麼還是這麼亂"): field order, collapsible sections and zh-TW labels follow the files.
const META_KEYS = [
  'required',
  'readonly',
  'note',
  'interface',
  'display',
  'display_options',
  'width',
  'hidden',
  'sort',
  'group',
  'translations',
  'conditions',
];
const sameMeta = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// Collection meta the schema files own (how a row reads in lists and relation pickers).
const COLLECTION_META_KEYS = ['display_template'];

export const STAFF_FIELD = {
  field: 'ka_staff_id',
  type: 'uuid',
  meta: {
    interface: 'input',
    options: { placeholder: '例：3f2a9c1e-5b7d-4e21-9a0c-6d8e2f4b1a73', trim: true, font: 'monospace' },
    note: '員工編號：遊戲後端 ops.staff 的 user_id（36 個字元的 UUID），不是名字或代號。上傳素材、官方信件、補償、兌換碼等管理動作都用這個身分；儲存時會向遊戲後端確認它存在。',
    translations: [{ language: 'zh-TW', translation: '員工編號（Staff ID）' }],
    readonly: false,
  },
};
// the staff link's editor meta, kept aligned like a collection field's
const STAFF_META_KEYS = ['interface', 'options', 'note', 'translations', 'readonly'];

// `relation` on a field is setup-only (reverse O2M name, on_delete); Directus does not take it on the field itself
export const fieldBody = ({ relation: _relation, ...f }) => f;

/**
 * Work out what is missing. `current` is what Directus has now:
 *   collections: string[]; fields: { [collection]: [{ field, meta }] }; relations: [{ collection, field, meta, schema }];
 *   dashboards: string[] (names); userFields: string[].
 * Returns an ordered list of operations; an empty list means the CMS is already set up.
 */
export function planSetup({ collections, dashboards, seeds }, current) {
  const ops = [];
  const have = new Set(current.collections);
  for (const c of collections) {
    if (!have.has(c.collection)) {
      ops.push({
        op: 'createCollection',
        collection: c.collection,
        body: collectionBody(c),
      });
      continue;
    }
    const now = current.fields[c.collection] ?? [];
    const names = new Set(now.map((f) => f.field));
    for (const f of c.fields ?? []) {
      if (!names.has(f.field)) {
        ops.push({ op: 'createField', collection: c.collection, body: fieldBody(f) });
        continue;
      }
      const meta = now.find((x) => x.field === f.field)?.meta;
      if (!meta || !f.meta) continue;
      // `special` (m2o / o2m) is aligned only on relation fields, where the schema declares the relation itself
      const keys = f.relation || f.meta.special?.includes?.('o2m') ? [...META_KEYS, 'special'] : META_KEYS;
      const patch = Object.fromEntries(
        keys.filter((k) => k in f.meta && !sameMeta(meta[k], f.meta[k])).map((k) => [k, f.meta[k]]),
      );
      const options = alignedOptions(meta.options, f.meta.options);
      if (options) patch.options = options;
      if (Object.keys(patch).length)
        ops.push({ op: 'patchFieldMeta', collection: c.collection, field: f.field, meta: patch });
    }
  }
  for (const c of collections) {
    if (!have.has(c.collection) || !c.meta) continue;
    const now = current.collectionMeta?.[c.collection] ?? {};
    // set only while the CMS has none, or still holds a template an earlier version of these files set
    // (`setup.replaces.<key>`), so a template the Owner wrote in the CMS is kept
    const patch = Object.fromEntries(
      COLLECTION_META_KEYS.filter(
        (k) =>
          c.meta[k] &&
          now[k] !== c.meta[k] &&
          ((now[k] ?? null) === null || (c.setup?.replaces?.[k] ?? []).includes(now[k])),
      ).map((k) => [k, c.meta[k]]),
    );
    if (Object.keys(patch).length) ops.push({ op: 'patchCollectionMeta', collection: c.collection, meta: patch });
  }
  for (const c of collections)
    for (const f of c.fields ?? []) {
      // `schema.foreign_key_table` declares the relation. Directus (12.7) always adds a database foreign key with it,
      // even for a relation sent with `schema: null`, so every relation declares its on_delete; an existing relation
      // with another rule (such as the NO ACTION the 2026-12-18 question relations got) is moved to it.
      const target = f.schema?.foreign_key_table;
      if (!target) continue;
      const oneField = f.relation?.one_field ?? null;
      const onDelete = f.relation?.on_delete ?? null;
      const r = current.relations.find((x) => x.collection === c.collection && x.field === f.field);
      if (!r) {
        ops.push({
          op: 'createRelation',
          body: {
            collection: c.collection,
            field: f.field,
            related_collection: target,
            ...(oneField ? { meta: { one_field: oneField } } : {}),
            ...(onDelete ? { schema: { on_delete: onDelete } } : {}),
          },
        });
        continue;
      }
      const patch = {
        ...(oneField && r.meta?.one_field !== oneField ? { meta: { one_field: oneField } } : {}),
        ...(onDelete && r.schema?.on_delete !== onDelete ? { schema: { on_delete: onDelete } } : {}),
      };
      if (Object.keys(patch).length) ops.push({ op: 'patchRelation', collection: c.collection, field: f.field, patch });
    }
  for (const d of dashboards?.dashboards ?? []) {
    if (current.dashboards.includes(d.name)) continue;
    const { panels, ...board } = d;
    ops.push({ op: 'createDashboard', name: d.name, board, panels: panels ?? [] });
  }
  // seed rows (schema/seed-items.json): created once when missing, never changed afterwards
  for (const s of seeds?.items ?? []) {
    if (!collections.some((c) => c.collection === s.collection)) continue;
    const ids = current.items?.[s.collection] ?? [];
    if (!ids.includes(String(s.item.id))) {
      ops.push({ op: 'createItem', collection: s.collection, body: s.item });
      continue;
    }
    // operations-ready §4: a seed may name fields to fill on a row that is still a draft and has them empty (the
    // Owner-approved starting prices); a value someone already entered, or an approved row, is never touched
    const row = current.seedRows?.[s.collection]?.[String(s.item.id)];
    if (!s.fill?.length || !row || row.status !== 'draft') continue;
    const patch = {};
    for (const k of s.fill) {
      // a boolean the seed turns on counts as empty while it is still the column default (false)
      const unset = isEmptyValue(row[k]) || (s.item[k] === true && row[k] === false);
      if (unset && !isEmptyValue(s.item[k])) patch[k] = s.item[k];
    }
    if (Object.keys(patch).length) ops.push({ op: 'fillItem', collection: s.collection, id: s.item.id, patch });
  }
  if (!current.userFields.includes(STAFF_FIELD.field))
    ops.push({ op: 'createField', collection: 'directus_users', body: STAFF_FIELD });
  else {
    const meta = current.userFieldMeta?.[STAFF_FIELD.field] ?? {};
    const patch = Object.fromEntries(
      STAFF_META_KEYS.filter((k) => !sameMeta(meta[k], STAFF_FIELD.meta[k])).map((k) => [k, STAFF_FIELD.meta[k]]),
    );
    if (Object.keys(patch).length)
      ops.push({ op: 'patchFieldMeta', collection: 'directus_users', field: STAFF_FIELD.field, meta: patch });
  }
  return ops;
}

/** The user fields setup looks at: their names, and the staff link's meta. */
export const userFieldsOf = (rows) => ({
  userFields: rows.map((f) => f.field),
  userFieldMeta: Object.fromEntries(
    rows.filter((f) => f.field === STAFF_FIELD.field).map((f) => [f.field, f.meta ?? {}]),
  ),
});

// `setup` on a collection is setup-only (templates it may replace); Directus does not take it on the collection
export const collectionBody = ({ setup: _setup, ...c }) => ({ ...c, fields: (c.fields ?? []).map(fieldBody) });

// List and picker templates, tag presets and the free-text switches inside `options` follow the schema files;
// choices are only ever added to.
const OPTION_KEYS = ['template', 'presets', 'allowCustom', 'allowNone'];
export function alignedOptions(current, wanted) {
  const added = missingChoices(current, wanted);
  const keys = OPTION_KEYS.filter((k) => wanted && k in wanted && !sameMeta(current?.[k], wanted[k]));
  if (!added && !keys.length) return null;
  return { ...(added ?? current ?? {}), ...Object.fromEntries(keys.map((k) => [k, wanted[k]])) };
}

/**
 * Dropdown choices the schema lists and the CMS field lacks (a ka_config group added in a later release). Additive:
 * the CMS keeps every option and choice it already has, in its order, and the missing ones are appended. Returns the
 * new options object, or null when nothing is missing.
 */
export function missingChoices(current, wanted) {
  const want = wanted?.choices;
  if (!Array.isArray(want) || !want.length) return null;
  const have = Array.isArray(current?.choices) ? current.choices : [];
  const values = new Set(have.map((c) => c?.value));
  const add = want.filter((c) => !values.has(c?.value));
  // a choice the schema also lists takes the schema's label (draft → 草稿); values stay, extra choices stay
  const label = new Map(want.map((c) => [c?.value, c?.text]));
  const relabelled = have.map((c) =>
    label.has(c?.value) && label.get(c?.value) !== c?.text ? { ...c, text: label.get(c?.value) } : c,
  );
  const changed = relabelled.some((c, i) => c !== have[i]);
  if (!add.length && !changed) return null;
  return { ...(current ?? {}), choices: [...relabelled, ...add] };
}

export function describeOp(o) {
  switch (o.op) {
    case 'createCollection':
      return `+ ${o.collection}`;
    case 'createField':
      return `+ ${o.collection}.${o.body.field}`;
    case 'patchFieldMeta':
      return `~ ${o.collection}.${o.field} ${Object.keys(o.meta).join(', ')}`;
    case 'patchCollectionMeta':
      return `~ ${o.collection} ${Object.keys(o.meta).join(', ')}`;
    case 'createRelation':
      return `+ relation ${o.body.collection}.${o.body.field} → ${o.body.related_collection}`;
    case 'patchRelation':
      return `~ relation ${o.collection}.${o.field} ${Object.keys(o.patch).join(', ')}`;
    case 'createDashboard':
      return `+ dashboard ${o.name} (${o.panels.length} panels)`;
    case 'createItem':
      return `+ ${o.collection} ${o.body.id} (draft)`;
    case 'fillItem':
      return `~ ${o.collection} ${o.id} fill ${Object.keys(o.patch).join(', ')}`;
    default:
      return `? ${o.op}`;
  }
}

/** Run the plan in order. `run` maps an operation to the Directus call (services or REST). */
// Directus lists an alias field only when its `special` names an alias type; a presentation-only field saved with
// `special: no-data` alone exists in directus_fields but is never read back, so setup tried to create it on every
// start and failed ("already exists"; ka_redeem_campaigns.public_code, 2026-12-17 to 2026-12-19), and the CMS form
// never showed it. Same list as Directus 12.7 (constants ALIAS_TYPES).
const DIRECTUS_ALIAS_TYPES = ['alias', 'o2m', 'm2m', 'm2a', 'o2a', 'files', 'translations'];

/**
 * Alias fields of the schema files whose stored `special` (as Directus keeps it, comma-separated) may still lack
 * an alias type: { collection, field, stored, wanted }. The caller turns `stored` into `wanted` where it finds it.
 */
export function aliasRepairs(collections) {
  const out = [];
  for (const c of collections)
    for (const f of c.fields ?? []) {
      const special = f.meta?.special ?? [];
      // form sections (group) were never saved without `alias`
      if (f.type !== 'alias' || !special.includes('alias') || special.includes('group')) continue;
      const stored = special.filter((s) => s !== 'alias');
      if (!stored.length || stored.some((s) => DIRECTUS_ALIAS_TYPES.includes(s))) continue;
      out.push({ collection: c.collection, field: f.field, stored: stored.join(','), wanted: special.join(',') });
    }
  return out;
}

/** Collections an op needs: its own, and the collection a relation points at. */
export const opCollections = (o) =>
  [o.collection, o.body?.collection, o.body?.related_collection, o.body?.schema?.foreign_key_table].filter(Boolean);

/** Directus refused a new collection over the licence's collections limit (LimitExceededError). */
export const isLimitExceeded = (e) =>
  e?.code === 'LIMIT_EXCEEDED' ||
  e?.extensions?.code === 'LIMIT_EXCEEDED' ||
  /limit exceeded/i.test(String(e?.message));

/**
 * Run the plan in order. One failing step never stops the rest (2026-12-19: one refused table stopped every later
 * step on the live CMS from 2026-12-18, access versions 0014–0020 included). A collection that could not be created
 * is skipped together with every later op on it (its fields, the relations to it, its seed rows). Returns
 * { applied, skipped: [collections the licence refused], failed: [{ step, message }] } for the caller to report.
 */
export async function applySetup(ops, run, log = () => {}) {
  const missing = new Set();
  const skipped = [];
  const failed = [];
  let applied = 0;
  for (const o of ops) {
    if (opCollections(o).some((c) => missing.has(c))) continue;
    try {
      await run(o);
    } catch (e) {
      const message = String(e?.extensions?.reason ?? e?.message ?? e).slice(0, 300);
      if (o.op === 'createCollection') missing.add(o.collection);
      if (o.op === 'createCollection' && isLimitExceeded(e)) {
        skipped.push(o.collection);
        log(`skipped collection ${o.collection}: the Directus licence's collections limit is reached`);
      } else {
        failed.push({ step: describeOp(o), message });
        log(`failed ${describeOp(o)}: ${message}`);
      }
      continue;
    }
    applied++;
    log(describeOp(o));
  }
  return { applied, skipped, failed };
}

/** Read what Directus has now through its services (inside the hook). */
/**
 * QuizMan collections Directus holds as not active. Directus 12 counts active collections against the licence; when a
 * licence lapses or its limit is lower than the collections in use, the admin is asked to deactivate some, and a
 * deactivated collection opens as "page not found" in the CMS. Table setup turns them back on when the licence allows.
 */
export function inactiveCollections(collections, collectionMeta) {
  return collections
    .map((c) => c.collection)
    .filter((name) => {
      const status = collectionMeta?.[name]?.status;
      return status !== undefined && status !== null && status !== 'active';
    });
}

export async function readCurrentWithServices(services, getSchema, collections, seeds) {
  const schema = await getSchema();
  const cs = new services.CollectionsService({ schema });
  const fs = new services.FieldsService({ schema });
  const rs = new services.RelationsService({ schema });
  const ds = new services.DashboardsService({ schema });
  const all = await cs.readByQuery();
  const existing = all.map((c) => c.collection);
  const collectionMeta = Object.fromEntries(all.map((c) => [c.collection, c.meta ?? {}]));
  const fields = {};
  for (const c of collections)
    if (existing.includes(c.collection)) fields[c.collection] = await fs.readAll(c.collection);
  return {
    collections: existing,
    collectionMeta,
    fields,
    relations: await rs.readAll(),
    dashboards: (await ds.readByQuery({ fields: ['name'], limit: -1 })).map((d) => d.name),
    ...userFieldsOf(await fs.readAll('directus_users')),
    items: await readSeedIds(seeds, existing, (collection, ids) =>
      new services.ItemsService(collection, { schema }).readByQuery({
        fields: ['id'],
        filter: { id: { _in: ids } },
        limit: -1,
      }),
    ),
    seedRows: await readSeedRows(seeds, existing, fields, (collection, ids, wanted) =>
      new services.ItemsService(collection, { schema }).readByQuery({
        fields: wanted,
        filter: { id: { _in: ids } },
        limit: -1,
      }),
    ),
  };
}

const isEmptyValue = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * The current values of the fields that fill-seeds may fill, keyed by collection and id. Only fields the collection
 * already has are read (a field the setup is about to add reads as empty).
 */
export async function readSeedRows(seeds, existingCollections, fieldsByCollection, read) {
  const want = {};
  for (const s of seeds?.items ?? []) {
    if (!s.fill?.length) continue;
    const w = (want[s.collection] ??= { ids: [], fields: new Set(['id', 'status']) });
    w.ids.push(String(s.item.id));
    for (const k of s.fill) w.fields.add(k);
  }
  const out = {};
  for (const [collection, w] of Object.entries(want)) {
    if (!existingCollections.includes(collection)) continue;
    const have = new Set((fieldsByCollection[collection] ?? []).map((f) => f.field));
    const fields = [...w.fields].filter((k) => have.has(k));
    out[collection] = Object.fromEntries((await read(collection, w.ids, fields)).map((r) => [String(r.id), r]));
  }
  return out;
}

/** Which seed rows exist already, per collection; a collection that is not there yet has none. */
export async function readSeedIds(seeds, existingCollections, read) {
  const want = {};
  for (const s of seeds?.items ?? []) (want[s.collection] ??= []).push(String(s.item.id));
  const out = {};
  for (const [collection, ids] of Object.entries(want))
    out[collection] = existingCollections.includes(collection)
      ? (await read(collection, ids)).map((r) => String(r.id))
      : [];
  return out;
}

/** Apply one operation through Directus services; a fresh schema each time, since every step changes it. */
export function serviceRunner(services, getSchema) {
  return async (o) => {
    const schema = await getSchema();
    switch (o.op) {
      case 'createCollection':
        return new services.CollectionsService({ schema }).createOne(o.body);
      case 'createField':
        return new services.FieldsService({ schema }).createField(o.collection, o.body);
      case 'patchFieldMeta':
        return new services.FieldsService({ schema }).updateField(o.collection, { field: o.field, meta: o.meta });
      case 'patchCollectionMeta':
        return new services.CollectionsService({ schema }).updateOne(o.collection, { meta: o.meta });
      case 'createRelation':
        return new services.RelationsService({ schema }).createOne(o.body);
      case 'patchRelation':
        return new services.RelationsService({ schema }).updateOne(o.collection, o.field, o.patch);
      case 'createItem':
        return new services.ItemsService(o.collection, { schema }).createOne(o.body);
      case 'fillItem':
        return new services.ItemsService(o.collection, { schema }).updateOne(o.id, o.patch);
      case 'createDashboard': {
        const id = await new services.DashboardsService({ schema }).createOne(o.board);
        const panels = new services.PanelsService({ schema: await getSchema() });
        for (const p of o.panels) await panels.createOne({ ...p, dashboard: id });
        return id;
      }
      default:
        throw new Error(`unknown setup step ${o.op}`);
    }
  };
}
