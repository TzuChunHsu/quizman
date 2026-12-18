import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { foldMigrations, isRuleRestriction, migrationFiles, normPerm, planAccess, samePerm } from './access.js';
import {
  candidates,
  guardedKeys,
  installedPerm,
  isCustomRule,
  mountGuard,
  payloadDecision,
  plainPerm,
  readableFields,
  resolveVars,
  rowFilter,
  stripRecords,
  validationFailure,
} from './guard.js';

const dir = new URL('../../../schema/access/', import.meta.url);
const migrations = migrationFiles(readdirSync(dir)).map((n) => JSON.parse(readFileSync(new URL(n, dir), 'utf8')));
const declared = foldMigrations(migrations).policies;
const GAMEOPS = 'QuizMan 遊戲營運';
const OWNER = 'QuizMan Owner';
const SUPPORT = 'QuizMan 客服';

// a fresh Directus and the same step runner shape as access.test.js
function fresh() {
  return {
    roles: [{ id: 'r-admin', name: 'Administrator' }],
    policies: [{ id: 'p-admin', name: 'Administrator', admin_access: true, app_access: true, enforce_tfa: false }],
    access: [{ id: 'a-admin', role: 'r-admin', user: null, policy: 'p-admin' }],
    permissions: [],
    presets: [],
    users: [],
    migrations: [],
    seq: 0,
  };
}
function apply(s, ops, { refuseCustom = false } = {}) {
  const id = (p) => `${p}-${++s.seq}`;
  const byName = (rows, name) => rows.find((r) => r.name === name)?.id;
  for (const o of ops) {
    if (refuseCustom && (o.op === 'createPermission' || o.op === 'updatePermission') && isCustomRule(o.body))
      throw Object.assign(new Error('custom_permission_rules_enabled'), { code: 'RESOURCE_RESTRICTED' });
    if (o.op === 'createPolicy') s.policies.push({ id: id('p'), ...o.body });
    else if (o.op === 'createRole') s.roles.push({ id: id('r'), ...o.body });
    else if (o.op === 'attach')
      s.access.push({ id: id('a'), role: byName(s.roles, o.role), user: null, policy: byName(s.policies, o.policy) });
    else if (o.op === 'createPermission')
      s.permissions.push({ id: id('perm'), policy: byName(s.policies, o.policy), ...o.body });
    else if (o.op === 'updatePermission')
      Object.assign(
        s.permissions.find((p) => p.id === o.id),
        o.body,
      );
    else if (o.op === 'recordVersion') s.migrations.push({ version: o.version, checksum: o.checksum });
    else if (o.op === 'createPreset') {
      const { role, ...rest } = o.body;
      s.presets.push({ id: id('preset'), ...rest, role: byName(s.roles, role), user: null });
    } else if (o.op !== 'updatePolicy') throw new Error(`no ${o.op}`);
  }
  return s;
}
const plan = (s, rules) => planAccess({ migrations, applied: s.migrations, current: s, rules });
const installed = (s) => {
  const name = new Map(s.policies.map((p) => [p.id, p.name]));
  return s.permissions.map((p) => ({ ...p, policyName: name.get(p.policy) }));
};

test('every custom rule the access migrations declare is either native or guarded', () => {
  const customs = [...declared.values()].flatMap((p) => p.permissions.filter(isCustomRule));
  assert.ok(customs.length >= 40, `found ${customs.length}`);
  // hook mode: Directus holds none of them, the guard holds them all
  const hook = apply(fresh(), plan(fresh(), 'hook').ops);
  const g = guardedKeys(declared, installed(hook));
  let n = 0;
  for (const m of g.values()) n += m.size;
  assert.equal(n, customs.length);
  assert.ok(g.get('ka_config|update').has(GAMEOPS));
  // native mode: Directus holds them, the guard has nothing to do
  const native = apply(fresh(), plan(fresh(), 'native').ops);
  assert.equal(guardedKeys(declared, installed(native)).size, 0);
});

test('hook mode installs only rows Directus Core accepts, and is stable', () => {
  const s = fresh();
  const first = plan(s, 'hook');
  apply(s, first.ops, { refuseCustom: true });
  assert.ok(s.permissions.length > 100);
  assert.equal(s.permissions.filter(isCustomRule).length, 0);
  assert.deepEqual(plan(s, 'hook').ops, []);
  assert.match(first.report.info.join('\n'), /由 ka-publish 在每次存取時檢查/);
});

test('auto mode: native is refused at the first custom rule, hook mode then completes the setup', () => {
  const s = fresh();
  assert.throws(
    () => apply(s, plan(s, 'native').ops, { refuseCustom: true }),
    (e) => isRuleRestriction(e),
  );
  apply(s, plan(s, 'hook').ops, { refuseCustom: true });
  assert.deepEqual(plan(s, 'hook').ops, []);
  assert.equal(s.migrations.length, migrations.length);
});

test('a licence added later upgrades the plain rows quietly; dropping it later changes nothing', () => {
  const s = apply(fresh(), plan(fresh(), 'hook').ops);
  const up = plan(s, 'native');
  assert.equal(up.report.warnings.length, 0);
  assert.equal(up.report.critical.length, 0);
  assert.ok(up.ops.every((o) => o.op === 'updatePermission'));
  apply(s, up.ops);
  assert.deepEqual(plan(s, 'native').ops, []);
  // Directus keeps rows it accepted earlier, so hook mode counts them as in place
  assert.deepEqual(plan(s, 'hook').ops, []);
});

test('installedPerm and plainPerm', () => {
  const d = { collection: 'ka_config', action: 'update', fields: ['overrides'], permissions: { group: { _eq: 'x' } } };
  assert.deepEqual(installedPerm(d, 'native'), normPerm(d));
  assert.deepEqual(installedPerm(d, 'hook'), plainPerm(d));
  assert.ok(samePerm(plainPerm(d), { collection: 'ka_config', action: 'update', fields: '*' }));
  const plain = { collection: 'ka_topics', action: 'read', fields: ['*'] };
  assert.deepEqual(installedPerm(plain, 'hook'), normPerm(plain));
});

test('validation: only the fields a payload carries are checked; unknown operators fail closed', () => {
  const v = { _and: [{ group: { _nin: ['ranked', 'flags'] } }, { status: { _in: ['draft'] } }] };
  assert.equal(validationFailure(v, { group: 'classic' }), null);
  assert.equal(validationFailure(v, { group: 'flags' }), 'group');
  assert.equal(validationFailure(v, { status: 'approved' }), 'status');
  assert.equal(validationFailure(v, {}), null);
  assert.equal(validationFailure({ status: { _regex: 'x' } }, { status: 'x' }), 'status');
  assert.equal(validationFailure({ _or: [{ a: { _eq: 1 } }, { b: { _eq: 2 } }] }, { a: 0, b: 2 }), null);
  assert.equal(validationFailure({ api_status: { _null: true } }, { api_status: null }), null);
});

test('GameOps on ka_config: allowed fields, high-risk groups kept out by the row rule', () => {
  const c = candidates(declared, [GAMEOPS], 'ka_config|update');
  assert.equal(c.length, 1);
  const ok = payloadDecision(c, { overrides: { initialLives: 2 }, change_reason: 'x' }, { user: 'u' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.rows[0], c[0].perm.permissions);
  const denied = payloadDecision(c, { overrides: {}, group: 'flags' }, { user: 'u' });
  assert.equal(denied.ok, false);
  // the Owner has no row rule: no database check needed
  const owner = payloadDecision(candidates(declared, [OWNER], 'ka_config|update'), { overrides: {} }, {});
  assert.deepEqual(owner, { ok: true, rows: null });
});

test('stamped fields stay out of reach: a mail campaign update may not set api_status', () => {
  const c = candidates(declared, [SUPPORT], 'ka_mail_campaigns|update');
  assert.equal(payloadDecision(c, { api_status: 'SENT' }, {}).ok, false);
  assert.match(payloadDecision(c, { api_status: 'SENT' }, {}).problem, /api_status/);
});

test('one passing policy is enough, as in Directus', () => {
  const c = [
    { policy: 'a', perm: normPerm({ collection: 'x', action: 'update', fields: ['title'] }) },
    { policy: 'b', perm: normPerm({ collection: 'x', action: 'update', fields: ['body'] }) },
  ];
  assert.equal(payloadDecision(c, { body: 'x' }, {}).ok, true);
  assert.equal(payloadDecision(c, { title: 'x', body: 'y' }, {}).ok, false);
});

test('dynamic variables and read rules', () => {
  assert.deepEqual(resolveVars({ user_created: { _eq: '$CURRENT_USER' } }, { user: 'u1' }), {
    user_created: { _eq: 'u1' },
  });
  const own = { policy: 'p', perm: normPerm({ collection: 'x', action: 'read', permissions: { a: { _eq: 1 } } }) };
  const all = { policy: 'q', perm: normPerm({ collection: 'x', action: 'read', fields: ['*'] }) };
  assert.deepEqual(rowFilter([own], {}), { a: { _eq: 1 } });
  assert.equal(rowFilter([own, all], {}), null);
  assert.equal(readableFields([all]), null);
  assert.deepEqual(
    [...readableFields([{ perm: normPerm({ collection: 'x', action: 'read', fields: ['b', 'a'] }) }])],
    ['a', 'b'],
  );
});

test('read stripping reaches related objects', () => {
  const fieldsFor = (c) => (c === 'directus_users' ? new Set(['id', 'email']) : null);
  const relatedOf = (c, f) => (c === 'ka_questions' && f === 'user_created' ? 'directus_users' : null);
  const out = stripRecords(
    [{ id: 1, user_created: { id: 'u', email: 'e', token: 't', last_access: 'x' } }],
    'ka_questions',
    fieldsFor,
    relatedOf,
  );
  assert.deepEqual(out, [{ id: 1, user_created: { id: 'u', email: 'e' } }]);
});

// ------------------------------------------------------------------------------------------------ the hook wiring

function harness({ policiesOfUser, rows = [] }) {
  const hook = apply(fresh(), plan(fresh(), 'hook').ops);
  const filters = new Map();
  const reads = [];
  const svcFor = (list) =>
    class {
      readByQuery() {
        return Promise.resolve(list());
      }
    };
  const services = {
    PoliciesService: svcFor(() => hook.policies),
    PermissionsService: svcFor(() => hook.permissions),
    AccessService: svcFor(() => policiesOfUser.map((name) => ({ policy: { name } }))),
    ItemsService: class {
      constructor(collection) {
        this.collection = collection;
      }
      readByQuery(q) {
        reads.push({ collection: this.collection, q });
        return Promise.resolve(rows);
      }
    },
  };
  const refuse = (message) =>
    Object.assign(new Error(message), { name: 'DirectusError', extensions: { reason: message } });
  mountGuard({
    filter: (event, fn) => filters.set(event, fn),
    services,
    getSchema: async () => ({ collections: { ka_config: { primary: 'group' } }, relations: [] }),
    logger: { error() {}, info() {}, warn() {} },
    refuse,
    loadDeclared: async () => declared,
  });
  const ctx = (admin = false) => ({ accountability: { user: 'u1', role: 'r', roles: ['r'], admin } });
  return { filters, reads, ctx };
}

test('hook: GameOps may not save a high-risk group, an allowed group passes, administrators are not checked', async () => {
  const h = harness({ policiesOfUser: [GAMEOPS], rows: [] });
  const update = h.filters.get('items.update');
  await assert.rejects(
    update({ overrides: { rankedText: false } }, { collection: 'ka_config', keys: ['flags'] }, h.ctx()),
    /狀態不允許/,
  );
  assert.deepEqual(h.reads.at(-1).q.filter._and[0], { group: { _in: ['flags'] } });
  const ok = harness({ policiesOfUser: [GAMEOPS], rows: [{ group: 'classic' }] });
  const payload = { overrides: { initialLives: 2 } };
  assert.equal(
    await ok.filters.get('items.update')(payload, { collection: 'ka_config', keys: ['classic'] }, ok.ctx()),
    payload,
  );
  const adminPayload = { overrides: { rankedText: false } };
  assert.equal(await update(adminPayload, { collection: 'ka_config', keys: ['flags'] }, h.ctx(true)), adminPayload);
});

test('hook: a role without the guarded policy, or an unguarded collection, is left to Directus', async () => {
  const h = harness({ policiesOfUser: ['QuizMan 內容編輯'] });
  const p = { overrides: {} };
  assert.equal(await h.filters.get('items.update')(p, { collection: 'ka_config', keys: ['flags'] }, h.ctx()), p);
  const q = { title: 'x' };
  assert.equal(await h.filters.get('items.update')(q, { collection: 'ka_topics_unknown', keys: [1] }, h.ctx()), q);
  assert.equal(h.reads.length, 0);
});

test('hook: Support may not create an admin request outside its list of actions', async () => {
  const h = harness({ policiesOfUser: [SUPPORT] });
  const create = h.filters.get('items.create');
  await assert.rejects(
    create({ action: 'wallet_set' }, { collection: 'ops_admin_requests' }, h.ctx()),
    /不在你的角色允許的範圍內|不能修改欄位/,
  );
});

test('hook: the profile rule limits a user to their own row', async () => {
  const h = harness({ policiesOfUser: ['QuizMan 基本'], rows: [] });
  await assert.rejects(
    h.filters.get('users.update')({ first_name: 'x' }, { keys: ['someone-else'] }, h.ctx()),
    /狀態不允許/,
  );
  assert.deepEqual(h.reads.at(-1).q.filter._and[1], { id: { _eq: 'u1' } });
  await assert.rejects(h.filters.get('users.update')({ role: 'admin' }, { keys: ['u1'] }, h.ctx()), /不能修改欄位/);
});

test('hook: a failure inside the guard refuses the request', async () => {
  const h = harness({ policiesOfUser: [GAMEOPS] });
  const boom = mountGuard({
    filter: (event, fn) => h.filters.set(`boom:${event}`, fn),
    services: {},
    getSchema: async () => {
      throw new Error('schema down');
    },
    logger: { error() {} },
    refuse: (m) => Object.assign(new Error(m), { name: 'DirectusError' }),
    loadDeclared: async () => declared,
  });
  assert.ok(boom.refresh);
  await assert.rejects(
    h.filters.get('boom:items.update')({}, { collection: 'ka_config', keys: ['x'] }, h.ctx()),
    /暫時無法完成/,
  );
});

test('the research AI identity: only AI drafts pass, whatever the payload says', () => {
  const AI = 'QuizMan 研究 AI 草稿';
  const q = candidates(declared, [AI], 'ka_questions|create');
  const base = { version: 1, category: 'science', explanation: 'x', source_text: 's', license: 'CC0', topics: [] };
  assert.equal(payloadDecision(q, { ...base, status: 'draft', origin: 'AI_DRAFT' }, {}).ok, true);
  assert.equal(payloadDecision(q, { ...base, status: 'draft', origin: 'HUMAN' }, {}).ok, false);
  assert.equal(payloadDecision(q, { ...base, status: 'approved', origin: 'AI_DRAFT' }, {}).ok, false);
  assert.equal(payloadDecision(q, { ...base, status: 'in_review', origin: 'AI_DRAFT' }, {}).ok, false);
  assert.equal(payloadDecision(q, { ...base, status: 'draft', origin: 'AI_DRAFT', reviewer: 'u1' }, {}).ok, false);
  assert.equal(
    payloadDecision(q, { ...base, status: 'draft', origin: 'AI_DRAFT', verified_at: '2026-12-18' }, {}).ok,
    false,
  );
  const v = candidates(declared, [AI], 'ka_variants|create');
  assert.equal(payloadDecision(v, { answer_mode: 'MULTIPLE_CHOICE', ranked_eligible: false }, {}).ok, true);
  assert.equal(payloadDecision(v, { answer_mode: 'MULTIPLE_CHOICE', ranked_eligible: true }, {}).ok, false);
  const p = candidates(declared, [AI], 'ka_prompts|create');
  assert.equal(payloadDecision(p, { type: 'TEXT', text: 'q' }, {}).ok, true);
  assert.equal(payloadDecision(p, { type: 'IMAGE', text: 'q' }, {}).ok, false);
  // nothing else: no update, delete or read of questions, options, config, releases or admin requests
  for (const key of [
    'ka_questions|update',
    'ka_questions|read',
    'ka_options|read',
    'ka_questions|delete',
    'ka_config|update',
    'ka_releases|create',
    'ka_release_approvals|create',
    'ops_admin_requests|create',
  ])
    assert.deepEqual(candidates(declared, [AI], key), [], key);
});
