// Create the CMS collections (schema/collections.json) and the staff-link field in a fresh Directus.
// Usage: DIRECTUS_URL=http://127.0.0.1:8055 DIRECTUS_TOKEN=<admin static token> node infra/directus/scripts/bootstrap.mjs
// Idempotent: existing collections/fields are kept; fields missing from an existing collection are added. Roles/policies are applied by the Owner per schema/roles.json.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const url = process.env.DIRECTUS_URL ?? 'http://127.0.0.1:8055';
const token = process.env.DIRECTUS_TOKEN;
if (!token) {
  console.error('Set DIRECTUS_TOKEN (an admin static token; never commit it).');
  process.exit(1);
}
const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const collections = JSON.parse(readFileSync(resolve(import.meta.dirname, '../schema/collections.json'), 'utf8'));
const existing = new Set(
  ((await (await fetch(`${url}/collections`, { headers: h })).json()).data ?? []).map((c) => c.collection),
);
for (const c of collections) {
  if (existing.has(c.collection)) {
    // add fields introduced after the collection was first created (never alters or drops existing fields)
    const have = new Set(
      ((await (await fetch(`${url}/fields/${c.collection}`, { headers: h })).json()).data ?? []).map((f) => f.field),
    );
    const missing = (c.fields ?? []).filter((f) => !have.has(f.field));
    for (const f of missing) {
      const res = await fetch(`${url}/fields/${c.collection}`, { method: 'POST', headers: h, body: JSON.stringify(f) });
      console.log(
        `${res.ok ? '+' : '!'} ${c.collection}.${f.field}${res.ok ? '' : ` ${res.status} ${await res.text()}`}`,
      );
    }
    console.log(`= ${c.collection}${missing.length ? ` (+${missing.length} fields)` : ''}`);
    continue;
  }
  const res = await fetch(`${url}/collections`, { method: 'POST', headers: h, body: JSON.stringify(c) });
  console.log(`${res.ok ? '+' : '!'} ${c.collection}${res.ok ? '' : ` ${res.status} ${await res.text()}`}`);
}
const f = await fetch(`${url}/fields/directus_users`, {
  method: 'POST',
  headers: h,
  body: JSON.stringify({
    field: 'ka_staff_id',
    type: 'uuid',
    meta: { note: 'Game staff id (ops.staff.user_id) used for admin actions', readonly: false },
  }),
});
console.log(f.ok ? '+ directus_users.ka_staff_id' : '= directus_users.ka_staff_id');
