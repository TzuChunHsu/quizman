// CMS navigation from infra/directus/schema/navigation.json (Owner decision 2026-12-17): collection folders,
// Traditional Chinese collection names (English kept as a second translation), hidden sub-tables, and the project
// name and default language. Applied by the ka-publish hook on every start, after table and access setup, and kept
// separate from both so a navigation failure never blocks them. It only writes collection meta (group, sort, hidden,
// translations; plus icon and collapse on folders) and two project settings; it never touches tables, fields,
// permissions or data. Folder collections have no table (schema: null); Directus shows a folder to a role that can
// read at least one collection inside it.

const LANGS = [
  ['zh-TW', 'zh'],
  ['en-US', 'en'],
];

export function translations(entry) {
  return LANGS.filter(([, key]) => entry[key]).map(([language, key]) => ({
    language,
    translation: entry[key],
    singular: entry[key],
    plural: entry[key],
  }));
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function diff(want, have) {
  const patch = {};
  for (const [k, v] of Object.entries(want)) if (!same(v, have?.[k])) patch[k] = v;
  return patch;
}

// what Directus 12 shows while the project has no module bar of its own
const DEFAULT_MODULE_BAR = [
  { type: 'module', id: 'content', enabled: true },
  { type: 'module', id: 'visual', enabled: false },
  { type: 'module', id: 'users', enabled: true },
  { type: 'module', id: 'files', enabled: true },
  { type: 'module', id: 'insights', enabled: true },
  { type: 'module', id: 'flows', enabled: true },
  { type: 'module', id: 'deployments', enabled: false },
  {
    type: 'link',
    id: 'docs',
    enabled: true,
    name: '$t:documentation',
    icon: 'help',
    url: 'https://directus.com/docs',
  },
  { type: 'module', id: 'settings', enabled: true, locked: true },
];

/** The module bar with our own modules after the first entry, or null when they are all there (also when turned off). */
export function withModules(ids, bar) {
  const have = Array.isArray(bar) ? bar : DEFAULT_MODULE_BAR;
  const missing = ids.filter((id) => !have.some((m) => m.id === id));
  if (!missing.length) return null;
  const own = missing.map((id) => ({ type: 'module', id, enabled: true }));
  return [...have.slice(0, 1), ...own, ...have.slice(1)];
}

/** The meta each folder and managed collection should have. */
export function desiredMeta(nav) {
  const folders = (nav.folders ?? []).map((f) => ({
    collection: f.collection,
    meta: {
      icon: f.icon,
      collapse: f.collapse ?? 'open',
      sort: f.sort,
      group: null,
      hidden: false,
      translations: translations(f),
    },
  }));
  const collections = Object.entries(nav.collections ?? {}).map(([collection, c]) => ({
    collection,
    meta: { group: c.group, sort: c.sort, hidden: Boolean(c.hidden), translations: translations(c) },
  }));
  return { folders, collections };
}

/**
 * Work out the changes. `current` is what Directus has now:
 *   collections: [{ collection, meta, schema }]; settings: { project_name, default_language }.
 * Folders come first so a collection never points at a folder that does not exist yet.
 */
export function planNavigation(nav, current) {
  const ops = [];
  const byName = new Map((current.collections ?? []).map((c) => [c.collection, c]));
  const { folders, collections } = desiredMeta(nav);
  for (const f of folders) {
    const have = byName.get(f.collection);
    if (!have) {
      ops.push({ op: 'createFolder', collection: f.collection, meta: f.meta });
      continue;
    }
    if (have.schema) throw new Error(`navigation folder ${f.collection} clashes with a table of the same name`);
    const patch = diff(f.meta, have.meta);
    if (Object.keys(patch).length) ops.push({ op: 'patchCollectionMeta', collection: f.collection, meta: patch });
  }
  const folderNames = new Set(folders.map((f) => f.collection));
  for (const c of collections) {
    if (!folderNames.has(c.meta.group))
      throw new Error(`navigation: ${c.collection} names unknown folder ${c.meta.group}`);
    const have = byName.get(c.collection);
    if (!have) continue; // table setup creates it; the next start files it
    const patch = diff(c.meta, have.meta);
    if (Object.keys(patch).length) ops.push({ op: 'patchCollectionMeta', collection: c.collection, meta: patch });
  }
  const project = nav.project;
  if (project?.set) {
    const patch = {};
    for (const [k, v] of Object.entries(project.set)) {
      const now = current.settings?.[k] ?? null;
      const replaceable = project.replaceIf?.[k] ?? [null];
      if (now !== v && replaceable.includes(now)) patch[k] = v;
    }
    const bar = withModules(project.modules ?? [], current.settings?.module_bar);
    if (bar) patch.module_bar = bar;
    if (Object.keys(patch).length) ops.push({ op: 'patchSettings', patch });
  }
  return ops;
}

export function describeNavigationOp(o) {
  switch (o.op) {
    case 'createFolder':
      return `+ folder ${o.collection}`;
    case 'patchCollectionMeta':
      return `~ ${o.collection} ${Object.keys(o.meta).join(', ')}`;
    case 'patchSettings':
      return `~ settings ${Object.keys(o.patch).join(', ')}`;
    default:
      return `? ${o.op}`;
  }
}

/** Read collection meta and the two project settings through Directus services (inside the hook, as admin). */
export async function readNavigationWithServices(services, getSchema) {
  const schema = await getSchema();
  const collections = (await new services.CollectionsService({ schema }).readByQuery()).map((c) => ({
    collection: c.collection,
    meta: c.meta,
    schema: c.schema,
  }));
  const settings = await new services.SettingsService({ schema }).readSingleton({
    fields: ['project_name', 'default_language', 'module_bar'],
  });
  return { collections, settings };
}

export function navigationRunner(services, getSchema) {
  return async (o) => {
    const schema = await getSchema();
    switch (o.op) {
      case 'createFolder':
        return new services.CollectionsService({ schema }).createOne({
          collection: o.collection,
          meta: o.meta,
          schema: null,
        });
      case 'patchCollectionMeta':
        return new services.CollectionsService({ schema }).updateOne(o.collection, { meta: o.meta });
      case 'patchSettings':
        return new services.SettingsService({ schema }).upsertSingleton(o.patch);
      default:
        throw new Error(`unknown navigation step ${o.op}`);
    }
  };
}
