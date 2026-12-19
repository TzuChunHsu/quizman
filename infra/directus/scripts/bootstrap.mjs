// Create the CMS collections (schema/collections.json), dashboards and the staff-link field in a local Directus.
// The CMS container does the same on start through the ka-publish hook (src/setup.js, the shared plan), so this
// script is only for local development.
// Set DIRECTUS_URL and either DIRECTUS_TOKEN or the local DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD.
// Idempotent: existing collections/fields are kept; fields missing from an existing collection are added and the
// editor meta (required, read-only, note) of existing fields is brought in line. Roles/policies are applied by the hook from schema/access/ (see access.js).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { userFieldsOf, applySetup, planSetup, readSeedIds } from '../extensions/ka-publish/src/setup.js';

const url = process.env.DIRECTUS_URL ?? 'http://127.0.0.1:8055';
let token = process.env.DIRECTUS_TOKEN;
if (!token && process.env.DIRECTUS_ADMIN_EMAIL && process.env.DIRECTUS_ADMIN_PASSWORD) {
  const response = await fetch(`${url}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.DIRECTUS_ADMIN_EMAIL, password: process.env.DIRECTUS_ADMIN_PASSWORD }),
  });
  if (!response.ok) throw new Error(`Directus admin login failed (HTTP ${response.status})`);
  token = (await response.json()).data.access_token;
}
if (!token) {
  console.error('Set DIRECTUS_TOKEN or local administrator credentials.');
  process.exit(1);
}
const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const collections = JSON.parse(readFileSync(resolve(import.meta.dirname, '../schema/collections.json'), 'utf8'));
async function directus(path, method = 'GET', body) {
  const response = await fetch(`${url}${path}`, { method, headers: h, body: body && JSON.stringify(body) });
  if (!response.ok)
    throw new Error(`Directus ${method} ${path} failed (HTTP ${response.status}): ${await response.text()}`);
  return (await response.json()).data;
}

const dashboards = JSON.parse(readFileSync(resolve(import.meta.dirname, '../schema/dashboards.json'), 'utf8'));
const seeds = JSON.parse(readFileSync(resolve(import.meta.dirname, '../schema/seed-items.json'), 'utf8'));
const allCollections = await directus('/collections');
const existing = allCollections.map((c) => c.collection);
const collectionMeta = Object.fromEntries(allCollections.map((c) => [c.collection, c.meta ?? {}]));
const fields = {};
for (const c of collections)
  if (existing.includes(c.collection)) fields[c.collection] = await directus(`/fields/${c.collection}`);
const current = {
  collections: existing,
  collectionMeta,
  fields,
  relations: await directus('/relations'),
  dashboards: (await directus('/dashboards?fields=name&limit=-1')).map((d) => d.name),
  ...userFieldsOf(await directus('/fields/directus_users')),
  items: await readSeedIds(seeds, existing, (collection, ids) =>
    directus(`/items/${collection}?fields=id&limit=-1&filter[id][_in]=${ids.map(encodeURIComponent).join(',')}`),
  ),
};
const ops = planSetup({ collections, dashboards, seeds }, current);
const { skipped } = await applySetup(
  ops,
  async (o) => {
    switch (o.op) {
      case 'createCollection':
        return directus('/collections', 'POST', o.body);
      case 'createField':
        return directus(`/fields/${o.collection}`, 'POST', o.body);
      case 'patchFieldMeta':
        return directus(`/fields/${o.collection}/${o.field}`, 'PATCH', { meta: o.meta });
      case 'patchCollectionMeta':
        return directus(`/collections/${o.collection}`, 'PATCH', { meta: o.meta });
      case 'createRelation':
        return directus('/relations', 'POST', o.body);
      case 'createItem':
        return directus(`/items/${o.collection}`, 'POST', o.body);
      case 'patchRelation':
        return directus(`/relations/${o.collection}/${o.field}`, 'PATCH', o.patch);
      case 'createDashboard': {
        const created = await directus('/dashboards', 'POST', o.board);
        for (const p of o.panels) await directus('/panels', 'POST', { ...p, dashboard: created.id });
        return created;
      }
    }
  },
  (line) => console.log(line),
);
if (!ops.length) console.log('= nothing to add');
if (skipped.length) console.log(`! not created (Directus licence collections limit): ${skipped.join(', ')}`);
const roles = await directus('/roles?fields=name');
console.log(`Directus administrator access verified. Roles present: ${roles.map((role) => role.name).join(', ')}`);
