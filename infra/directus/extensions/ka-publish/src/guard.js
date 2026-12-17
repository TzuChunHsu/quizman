// Permission rules enforced by the hook when Directus cannot hold them (takeover spec §7, "Core permission limitation").
//
// Directus 12 without a licence that includes custom permission rules refuses any permission row that limits fields,
// filters rows, validates or presets values (ResourceRestrictedError, RESOURCE_RESTRICTED). The access migrations in
// schema/access/ rely on 45 such rules (draft-only edits, stamped api_* fields, high-risk config groups, own profile
// only, ...). Paying for a licence is not an option this project may take on its own, so:
//
//   - access.js installs a declared rule natively when Directus accepts it, and otherwise installs the plain form of
//     the same row (same collection and action, all fields, no filter) and records nothing else;
//   - this file enforces the declared rule for every request whose rule Directus is not holding natively, through
//     filter events that run inside the same transaction as the write. A request passes when one of the user's
//     managed policies allows it, as Directus would decide with the rule installed.
//
// Administrators and the system context (no user) are never checked here, like in Directus.
// Pure helpers are exported for the tests; mountGuard wires them into the hook.
import { isCustomRule, normPerm, permKey, samePerm, MANAGED_PREFIX } from './access.js';

export { installedPerm, isCustomRule, plainPerm } from './access.js';

const EMPTY = (o) => !o || (typeof o === 'object' && Object.keys(o).length === 0);

/** Event scope → collection, for the system collections our rules cover. */
export const SCOPE_COLLECTION = { users: 'directus_users', files: 'directus_files' };

/**
 * Rules the guard must enforce: declared custom rules of managed policies whose installed row is not the declared
 * rule itself. declared: Map policyName → { permissions: normPerm[] }; installed: [{ policyName, ...permission }].
 * Returns Map `${collection}|${action}` → Map policyName → declared perm, for the keys that need the guard.
 */
export function guardedKeys(declared, installed) {
  const have = new Map(installed.map((r) => [`${r.policyName}|${permKey(r)}`, r]));
  const out = new Map();
  for (const [name, pol] of declared) {
    for (const d of pol.permissions ?? []) {
      if (!isCustomRule(d)) continue;
      const row = have.get(`${name}|${permKey(d)}`);
      if (row && samePerm(row, d)) continue; // Directus holds it
      const k = permKey(d);
      if (!out.has(k)) out.set(k, new Map());
      out.get(k).set(name, d);
    }
  }
  return out;
}

/** Every declared rule (custom or not) of the given policies for one key: the candidates a request may pass. */
export function candidates(declared, policyNames, key) {
  const out = [];
  for (const name of policyNames) {
    const d = (declared.get(name)?.permissions ?? []).find((p) => permKey(p) === key);
    if (d) out.push({ policy: name, perm: d });
  }
  return out;
}

/** Replace Directus's dynamic variables in a filter. */
export function resolveVars(filter, { user = null, role = null, roles = [] } = {}) {
  if (Array.isArray(filter)) return filter.map((f) => resolveVars(f, { user, role, roles }));
  if (filter && typeof filter === 'object')
    return Object.fromEntries(Object.entries(filter).map(([k, v]) => [k, resolveVars(v, { user, role, roles })]));
  if (filter === '$CURRENT_USER') return user;
  if (filter === '$CURRENT_ROLE') return role;
  if (filter === '$CURRENT_ROLES') return roles;
  if (filter === '$NOW') return new Date().toISOString();
  return filter;
}

const OPS = {
  _eq: (v, x) => v === x,
  _neq: (v, x) => v !== x,
  _in: (v, x) => Array.isArray(x) && x.includes(v),
  _nin: (v, x) => Array.isArray(x) && !x.includes(v),
  _null: (v, x) => (x ? v === null || v === undefined : v !== null && v !== undefined),
  _nnull: (v, x) => (x ? v !== null && v !== undefined : v === null || v === undefined),
};

/**
 * A validation filter checked against a payload, the way Directus validates: only the fields the payload carries are
 * checked (an omitted field keeps its stored or default value). Unknown operators fail closed.
 * Returns the first failing field path, or null when the payload passes.
 */
export function validationFailure(filter, payload) {
  if (EMPTY(filter)) return null;
  if (Array.isArray(filter._and)) {
    for (const f of filter._and) {
      const bad = validationFailure(f, payload);
      if (bad) return bad;
    }
  }
  if (Array.isArray(filter._or)) {
    const fails = filter._or.map((f) => validationFailure(f, payload));
    if (fails.length && fails.every(Boolean)) return fails[0];
  }
  for (const [field, cond] of Object.entries(filter)) {
    if (field === '_and' || field === '_or') continue;
    if (!payload || !(field in payload)) continue;
    if (!cond || typeof cond !== 'object') return field;
    for (const [op, arg] of Object.entries(cond)) {
      const fn = OPS[op];
      if (!fn || !fn(payload[field], arg)) return field;
    }
  }
  return null;
}

/** Fields of a payload that the permission does not allow (relation sub-objects count by their top field). */
export function deniedFields(perm, payload) {
  const p = normPerm(perm);
  if (p.fields.includes('*')) return [];
  return Object.keys(payload ?? {}).filter((f) => !p.fields.includes(f));
}

/**
 * Create and update payload check against the candidates (one must allow it). Row filters are checked separately
 * against the database. Returns { ok: true, rows: [filters to check, one per passing candidate] } or { ok: false,
 * problem }. A candidate without a row filter makes `rows` null: no row check is needed.
 */
export function payloadDecision(cands, payload, ctx) {
  let problem = null;
  const rows = [];
  for (const { perm } of cands) {
    const denied = deniedFields(perm, payload);
    if (denied.length) {
      problem ??= `你的角色不能修改欄位：${denied.join('、')}`;
      continue;
    }
    const bad = validationFailure(resolveVars(perm.validation, ctx), payload);
    if (bad) {
      problem ??= `欄位「${bad}」的值不在你的角色允許的範圍內`;
      continue;
    }
    if (EMPTY(perm.permissions)) return { ok: true, rows: null };
    rows.push(resolveVars(perm.permissions, ctx));
  }
  return rows.length ? { ok: true, rows } : { ok: false, problem: problem ?? '你的角色不能做這個修改' };
}

/** Row filter for reads and deletes: null when one candidate has none, else an _or of theirs. */
export function rowFilter(cands, ctx) {
  const filters = [];
  for (const { perm } of cands) {
    if (EMPTY(perm.permissions)) return null;
    filters.push(resolveVars(perm.permissions, ctx));
  }
  return filters.length === 1 ? filters[0] : { _or: filters };
}

/** Fields a read may return: null for all, else the union of the candidates' lists. */
export function readableFields(cands) {
  const out = new Set();
  for (const { perm } of cands) {
    const p = normPerm(perm);
    if (p.fields.includes('*')) return null;
    for (const f of p.fields) out.add(f);
  }
  return out;
}

/** Defaults a passing create gets from its candidate's presets (the first candidate with presets wins). */
export function presetsFor(cands, ctx) {
  const c = cands.find(({ perm }) => !EMPTY(perm.presets));
  return c ? resolveVars(c.perm.presets, ctx) : null;
}

/**
 * Strip fields a role may not read from records, also inside related objects (Directus would apply the related
 * collection's read permission to them). fieldsFor(collection) → Set or null; relatedOf(collection, field) →
 * collection or null.
 */
export function stripRecords(records, collection, fieldsFor, relatedOf, depth = 0) {
  if (depth > 6 || records === null || records === undefined) return records;
  if (Array.isArray(records)) return records.map((r) => stripRecords(r, collection, fieldsFor, relatedOf, depth));
  if (typeof records !== 'object') return records;
  const allowed = fieldsFor(collection);
  const out = {};
  for (const [k, v] of Object.entries(records)) {
    if (allowed && !allowed.has(k)) continue;
    const rel = v && typeof v === 'object' ? relatedOf(collection, k) : null;
    out[k] = rel ? stripRecords(v, rel, fieldsFor, relatedOf, depth + 1) : v;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- runtime

/**
 * Wire the guard into the hook. deps: { filter, services, getSchema, logger, refuse, loadDeclared }.
 * loadDeclared() → Map policyName → { permissions } for the access versions applied (access.js foldMigrations).
 * Returns { refresh } so the access setup can drop the caches after it changed permissions.
 */
export function mountGuard({ filter, services, getSchema, logger, refuse, loadDeclared }) {
  const TTL = 30_000;
  let state = null; // { at, declared, guarded }
  const userCache = new Map(); // user → { at, policies }

  async function load() {
    if (state && Date.now() - state.at < TTL) return state;
    const schema = await getSchema();
    const declared = await loadDeclared();
    const [policies, perms] = await Promise.all([
      new services.PoliciesService({ schema }).readByQuery({ limit: -1, fields: ['id', 'name'] }),
      new services.PermissionsService({ schema }).readByQuery({
        limit: -1,
        fields: ['policy', 'collection', 'action', 'fields', 'permissions', 'validation', 'presets'],
      }),
    ]);
    const nameOf = new Map(policies.map((p) => [p.id, p.name]));
    const installed = perms
      .map((r) => ({ ...r, policyName: nameOf.get(r.policy) }))
      .filter((r) => r.policyName?.startsWith(MANAGED_PREFIX));
    state = { at: Date.now(), declared, guarded: guardedKeys(declared, installed) };
    return state;
  }

  async function policiesOf(accountability) {
    const user = accountability.user;
    const hit = userCache.get(user);
    if (hit && Date.now() - hit.at < TTL) return hit.policies;
    const schema = await getSchema();
    const roles = accountability.roles?.length
      ? accountability.roles
      : accountability.role
        ? [accountability.role]
        : [];
    const rows = await new services.AccessService({ schema }).readByQuery({
      limit: -1,
      fields: ['policy.name'],
      filter: { _or: [{ user: { _eq: user } }, ...(roles.length ? [{ role: { _in: roles } }] : [])] },
    });
    const policies = [...new Set(rows.map((r) => r.policy?.name).filter((n) => n?.startsWith(MANAGED_PREFIX)))];
    userCache.set(user, { at: Date.now(), policies });
    return policies;
  }

  const ctxOf = (a) => ({ user: a.user, role: a.role ?? null, roles: a.roles ?? (a.role ? [a.role] : []) });
  const checked = (a) => Boolean(a?.user) && !a.admin;

  // The candidates for this request, or null when the guard has nothing to add to what Directus checks.
  async function decide(collection, action, accountability) {
    if (!checked(accountability)) return null;
    const key = `${collection}|${action}`;
    const s = await load();
    if (!s.guarded.has(key)) return null;
    const mine = await policiesOf(accountability);
    if (!mine.some((n) => s.guarded.get(key).has(n))) return null;
    const cands = candidates(s.declared, mine, key);
    return cands.length ? cands : null;
  }

  const fail = (e) => {
    if (e?.extensions?.reason || e?.name === 'DirectusError') throw e;
    logger.error(`ka-publish permission guard failed, request refused: ${e?.message ?? e}`);
    throw refuse('權限檢查暫時無法完成，這次修改沒有儲存，請稍後再試。');
  };

  const pkOf = (schema, collection) => schema?.collections?.[collection]?.primary ?? 'id';
  async function rowsMatch(collection, keys, filters, context) {
    const schema = context?.schema ?? (await getSchema());
    const pk = pkOf(schema, collection);
    const rowFilterAny = filters.length === 1 ? filters[0] : { _or: filters };
    const found = await new services.ItemsService(collection, { schema, knex: context?.database }).readByQuery({
      limit: -1,
      fields: [pk],
      filter: { _and: [{ [pk]: { _in: keys } }, rowFilterAny] },
    });
    return new Set(found.map((r) => String(r[pk]))).size === new Set(keys.map(String)).size;
  }

  const on = (events, handler) => {
    for (const e of events) filter(e, handler(e));
  };
  const collectionOf = (event, meta) => {
    const scope = event.split('.')[0];
    return scope === 'items' ? meta?.collection : SCOPE_COLLECTION[scope];
  };

  on(['items.create', 'users.create', 'files.create'], (event) => async (payload, meta, context) => {
    try {
      const collection = collectionOf(event, meta);
      const cands = collection && (await decide(collection, 'create', context?.accountability));
      if (!cands) return payload;
      const ctx = ctxOf(context.accountability);
      const d = payloadDecision(cands, payload, ctx);
      if (!d.ok) throw refuse(d.problem);
      // a create has no stored row: a row filter on create is a validation of the new row (Directus semantics)
      if (d.rows && d.rows.every((f) => validationFailure(f, payload))) throw refuse('你的角色不能建立這筆資料');
      const preset = presetsFor(cands, ctx);
      return preset ? { ...preset, ...payload } : payload;
    } catch (e) {
      return fail(e);
    }
  });

  on(['items.update', 'users.update', 'files.update'], (event) => async (payload, meta, context) => {
    try {
      const collection = collectionOf(event, meta);
      const cands = collection && (await decide(collection, 'update', context?.accountability));
      if (!cands) return payload;
      const d = payloadDecision(cands, payload, ctxOf(context.accountability));
      if (!d.ok) throw refuse(d.problem);
      const keys = meta?.keys ?? [];
      if (d.rows && keys.length && !(await rowsMatch(collection, keys, d.rows, context)))
        throw refuse('這筆資料目前的狀態不允許你的角色修改（例如已送審、已核准或已發布）');
      return payload;
    } catch (e) {
      return fail(e);
    }
  });

  on(['items.delete', 'users.delete', 'files.delete'], (event) => async (keys, meta, context) => {
    try {
      const collection = collectionOf(event, meta);
      const cands = collection && (await decide(collection, 'delete', context?.accountability));
      if (!cands) return keys;
      const f = rowFilter(cands, ctxOf(context.accountability));
      if (f && keys?.length && !(await rowsMatch(collection, keys, [f], context)))
        throw refuse('這筆資料目前的狀態不允許你的角色刪除');
      return keys;
    } catch (e) {
      return fail(e);
    }
  });

  on(['items.query', 'users.query', 'files.query'], (event) => async (query, meta, context) => {
    try {
      const collection = collectionOf(event, meta);
      const cands = collection && (await decide(collection, 'read', context?.accountability));
      if (!cands) return query;
      const f = rowFilter(cands, ctxOf(context.accountability));
      if (!f) return query;
      return { ...query, filter: query?.filter && !EMPTY(query.filter) ? { _and: [query.filter, f] } : f };
    } catch (e) {
      return fail(e);
    }
  });

  on(['items.read', 'users.read', 'files.read'], (event) => async (records, meta, context) => {
    try {
      const a = context?.accountability;
      if (!checked(a)) return records;
      const s = await load();
      const mine = await policiesOf(a);
      const top = collectionOf(event, meta);
      if (!top) return records;
      const schema = context?.schema ?? (await getSchema());
      const fieldsFor = (c) => {
        const key = `${c}|read`;
        if (!s.guarded.has(key) || !mine.some((n) => s.guarded.get(key).has(n))) return null;
        return readableFields(candidates(s.declared, mine, key));
      };
      const relatedOf = (c, f) => {
        for (const r of schema?.relations ?? []) {
          if (r.collection === c && r.field === f) return r.related_collection ?? null;
          if (r.related_collection === c && r.meta?.one_field === f) return r.collection;
        }
        return null;
      };
      return stripRecords(records, top, fieldsFor, relatedOf);
    } catch (e) {
      return fail(e);
    }
  });

  return {
    refresh() {
      state = null;
      userCache.clear();
    },
    async summary() {
      const s = await load();
      let n = 0;
      for (const m of s.guarded.values()) n += m.size;
      return { rules: n, keys: [...s.guarded.keys()].sort() };
    },
  };
}
