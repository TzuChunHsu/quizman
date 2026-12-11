// Create the CMS collections (schema/collections.json) and the staff-link field in a fresh Directus.
// Set DIRECTUS_URL and either DIRECTUS_TOKEN or the local DIRECTUS_ADMIN_EMAIL/DIRECTUS_ADMIN_PASSWORD.
// Idempotent: existing collections/fields are kept; fields missing from an existing collection are added and the
// editor meta (required, read-only, note) of existing fields is brought in line. Roles/policies are applied by the Owner per schema/roles.json.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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

// `relation` on a field is bootstrap-only (the reverse O2M field name); Directus does not take it on the field itself
const fieldBody = ({ relation: _relation, ...f }) => f;
const existing = new Set((await directus('/collections')).map((c) => c.collection));
for (const c of collections) {
  if (existing.has(c.collection)) {
    // add fields introduced after the collection was first created (never alters or drops existing fields)
    const current = await directus(`/fields/${c.collection}`);
    const have = new Set(current.map((f) => f.field));
    const missing = (c.fields ?? []).filter((f) => !have.has(f.field));
    for (const f of missing) {
      await directus(`/fields/${c.collection}`, 'POST', fieldBody(f));
      console.log(`+ ${c.collection}.${f.field}`);
    }
    // editor-facing meta only (required / read-only / note), e.g. ka_media's file columns became system-filled;
    // the database column itself is never altered here
    for (const f of c.fields ?? []) {
      const now = current.find((x) => x.field === f.field)?.meta;
      if (!now || !f.meta) continue;
      const patch = Object.fromEntries(
        ['required', 'readonly', 'note']
          .filter((k) => k in f.meta && (now[k] ?? null) !== f.meta[k])
          .map((k) => [k, f.meta[k]]),
      );
      if (Object.keys(patch).length) {
        await directus(`/fields/${c.collection}/${f.field}`, 'PATCH', { meta: patch });
        console.log(`~ ${c.collection}.${f.field} ${Object.keys(patch).join(', ')}`);
      }
    }
    console.log(`= ${c.collection}${missing.length ? ` (+${missing.length} fields)` : ''}`);
    continue;
  }
  await directus('/collections', 'POST', { ...c, fields: (c.fields ?? []).map(fieldBody) });
  console.log(`+ ${c.collection}`);
}
// many-to-one links (e.g. ka_topics.cover → ka_media) need a Directus relation besides the field
const relations = await directus('/relations');
for (const c of collections)
  for (const f of c.fields ?? []) {
    const target = f.schema?.foreign_key_table;
    if (!target) continue;
    // one_field: the O2M list shown on the related item (drill-down, e.g. ka_topics.analytics)
    const oneField = f.relation?.one_field ?? null;
    // on_delete: SET NULL for projections, so deleting a topic in the CMS is never blocked by its analytics rows
    const onDelete = f.relation?.on_delete ?? null;
    const have = relations.find((r) => r.collection === c.collection && r.field === f.field);
    if (!have) {
      await directus('/relations', 'POST', {
        collection: c.collection,
        field: f.field,
        related_collection: target,
        ...(oneField ? { meta: { one_field: oneField } } : {}),
        ...(onDelete ? { schema: { on_delete: onDelete } } : {}),
      });
      console.log(`+ relation ${c.collection}.${f.field} → ${target}${oneField ? ` (${oneField})` : ''}`);
      continue;
    }
    const patch = {
      ...(oneField && have.meta?.one_field !== oneField ? { meta: { one_field: oneField } } : {}),
      ...(onDelete && have.schema?.on_delete !== onDelete ? { schema: { on_delete: onDelete } } : {}),
    };
    if (Object.keys(patch).length) {
      await directus(`/relations/${c.collection}/${f.field}`, 'PATCH', patch);
      console.log(`~ relation ${c.collection}.${f.field} ${Object.keys(patch).join(', ')}`);
    }
  }
// Insights dashboards (schema/dashboards.json): created once by name, never overwritten
const dashboards = JSON.parse(readFileSync(resolve(import.meta.dirname, '../schema/dashboards.json'), 'utf8'));
const haveBoards = await directus('/dashboards?fields=id,name&limit=-1');
for (const d of dashboards.dashboards) {
  if (haveBoards.some((b) => b.name === d.name)) {
    console.log(`= dashboard ${d.name}`);
    continue;
  }
  const { panels, ...board } = d;
  const created = await directus('/dashboards', 'POST', board);
  for (const p of panels) await directus('/panels', 'POST', { ...p, dashboard: created.id });
  console.log(`+ dashboard ${d.name} (${panels.length} panels)`);
}
const userFields = await directus('/fields/directus_users');
if (!userFields.some((field) => field.field === 'ka_staff_id')) {
  await directus('/fields/directus_users', 'POST', {
    field: 'ka_staff_id',
    type: 'uuid',
    meta: { note: 'Game staff id (ops.staff.user_id) used for admin actions', readonly: false },
  });
  console.log('+ directus_users.ka_staff_id');
}
const roles = await directus('/roles?fields=name');
console.log(`Directus administrator access verified. Roles present: ${roles.map((role) => role.name).join(', ')}`);
