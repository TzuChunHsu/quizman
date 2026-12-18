import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  accessRunner,
  allowedValues,
  checksum,
  foldMigrations,
  HIGH_RISK_GROUPS,
  migrationFiles,
  migrationProblems,
  normPerm,
  permissionProblems,
  planAccess,
  policyProblems,
  questionLockProblem,
  reportText,
} from './access.js';

const dir = new URL('../../../schema/access/', import.meta.url);
const migrations = migrationFiles(readdirSync(dir)).map((n) => JSON.parse(readFileSync(new URL(n, dir), 'utf8')));
const roleSpec = JSON.parse(readFileSync(new URL('../../../schema/roles.json', import.meta.url), 'utf8'));
const desired = foldMigrations(migrations);
const ROLES = roleSpec.roles.map((r) => r.name);
const API_ONLY_ROLES = roleSpec.roles.filter((r) => r.apiOnly).map((r) => r.name);
const STAFF_ROLES = ROLES.filter((n) => !API_ONLY_ROLES.includes(n));

// ------------------------------------------------------------------------------------------------ a small Directus

/** In-memory Directus access tables, with a fresh-install Administrator and Public policy. */
function freshDirectus() {
  return {
    roles: [{ id: 'r-admin', name: 'Administrator' }],
    policies: [
      { id: 'p-admin', name: 'Administrator', admin_access: true, app_access: true, enforce_tfa: false },
      { id: 'p-public', name: '$t:public_label', admin_access: false, app_access: false, enforce_tfa: false },
    ],
    access: [
      { id: 'a-admin', role: 'r-admin', user: null, policy: 'p-admin' },
      { id: 'a-public', role: null, user: null, policy: 'p-public' },
    ],
    permissions: [],
    presets: [],
    users: [{ id: 'u-zj', role: 'r-admin', status: 'active' }],
    migrations: [],
    seq: 0,
  };
}

/** Run planned steps against the in-memory tables the way accessRunner does against Directus. */
function apply(state, ops) {
  const id = (p) => `${p}-${++state.seq}`;
  const byName = (rows, name) => rows.find((r) => r.name === name)?.id;
  for (const o of ops) {
    switch (o.op) {
      case 'createPolicy':
        state.policies.push({ id: id('p'), ...o.body });
        break;
      case 'updatePolicy':
        Object.assign(
          state.policies.find((p) => p.name === o.name),
          o.patch,
        );
        break;
      case 'deletePolicy': {
        const pid = byName(state.policies, o.name);
        state.policies = state.policies.filter((p) => p.id !== pid);
        state.permissions = state.permissions.filter((p) => p.policy !== pid);
        state.access = state.access.filter((a) => a.policy !== pid);
        break;
      }
      case 'createRole':
        state.roles.push({ id: id('r'), ...o.body });
        break;
      case 'attach':
        state.access.push({
          id: id('a'),
          role: byName(state.roles, o.role),
          user: null,
          policy: byName(state.policies, o.policy),
        });
        break;
      case 'detach': {
        const role = byName(state.roles, o.role);
        const policy = byName(state.policies, o.policy);
        state.access = state.access.filter((a) => !(a.role === role && a.policy === policy));
        break;
      }
      case 'createPermission':
        state.permissions.push({ id: id('perm'), policy: byName(state.policies, o.policy), ...o.body });
        break;
      case 'updatePermission':
        Object.assign(
          state.permissions.find((p) => p.id === o.id),
          o.body,
        );
        break;
      case 'deletePermission':
        state.permissions = state.permissions.filter((p) => p.id !== o.id);
        break;
      case 'createPreset': {
        const { role, ...rest } = o.body;
        state.presets.push({ id: id('preset'), ...rest, role: byName(state.roles, role), user: null });
        break;
      }
      case 'recordVersion':
        state.migrations.push({ version: o.version, checksum: o.checksum });
        break;
      default:
        throw new Error(`test runner has no ${o.op}`);
    }
  }
  return state;
}

const plan = (state, opts = {}) =>
  planAccess({ migrations: opts.migrations ?? migrations, applied: state.migrations, current: state, ...opts });
function bootstrapped() {
  const s = freshDirectus();
  return apply(s, plan(s).ops);
}

// ---- permission evaluation, close to how Directus decides (any matching permission row of any of the role's policies)

const resolve = (v, ctx) => (v === '$CURRENT_USER' ? ctx.user : v);
function matches(filter, item, ctx) {
  if (!filter) return true;
  return Object.entries(filter).every(([k, cond]) => {
    if (k === '_and') return cond.every((f) => matches(f, item, ctx));
    if (k === '_or') return cond.some((f) => matches(f, item, ctx));
    const v = item?.[k];
    if (cond && typeof cond === 'object' && !Object.keys(cond).some((x) => x.startsWith('_')))
      return matches(cond, v, ctx); // relation: { question: { status: ... } }
    return Object.entries(cond).every(([op, want]) => {
      const w = Array.isArray(want) ? want.map((x) => resolve(x, ctx)) : resolve(want, ctx);
      switch (op) {
        case '_eq':
          return v === w;
        case '_neq':
          return v !== w;
        case '_in':
          return w.includes(v);
        case '_nin':
          return !w.includes(v);
        case '_null':
          return w ? v === null || v === undefined : v !== null && v !== undefined;
        case '_nnull':
          return w ? v !== null && v !== undefined : v === null || v === undefined;
        default:
          throw new Error(`test evaluator has no ${op}`);
      }
    });
  });
}

/** Can a user with this role do this? item = the row as stored (with relations expanded), payload = what is sent. */
function can(state, roleName, action, collection, { item = {}, payload = {}, user = 'u-1', fields } = {}) {
  const role = state.roles.find((r) => r.name === roleName);
  const policyIds = state.access.filter((a) => a.role === role?.id).map((a) => a.policy);
  if (state.policies.some((p) => policyIds.includes(p.id) && p.admin_access)) return true;
  const ctx = { user };
  const rows = state.permissions
    .filter((p) => policyIds.includes(p.policy) && p.collection === collection && p.action === action)
    .map(normPerm);
  const asked = fields ?? Object.keys(payload);
  return rows.some((p) => {
    if (action !== 'create' && !matches(p.permissions, item, ctx)) return false;
    if (!p.fields.includes('*') && asked.some((f) => !p.fields.includes(f))) return false;
    if (action === 'create' || action === 'update') return matches(p.validation, { ...item, ...payload }, ctx);
    return true;
  });
}

// ------------------------------------------------------------------------------------------------ the repository files

test('the migrations are well formed and every managed policy keeps the safety rules', () => {
  assert.ok(migrations.length >= 1);
  for (const m of migrations) assert.deepEqual(migrationProblems(m), [], m.version);
  for (const p of desired.policies.values()) assert.deepEqual(policyProblems(p), [], p.name);
});

test('the six staff roles of roles.json exist, each with the basic policy and one role policy', () => {
  assert.deepEqual(STAFF_ROLES, ['Owner', 'ContentEditor', 'ContentReviewer', 'GameOps', 'Support', 'Finance']);
  assert.deepEqual([...desired.roles.keys()].sort(), [...ROLES].sort());
  for (const r of desired.roles.values()) {
    if (API_ONLY_ROLES.includes(r.name)) continue;
    assert.equal(r.policies.length, 2, r.name);
    assert.ok(r.policies.includes('QuizMan 基本'));
    for (const p of r.policies) assert.ok(desired.policies.has(p), `${r.name} → ${p}`);
  }
  for (const p of desired.policies.values()) assert.equal(p.admin_access, false);
  assert.deepEqual(roleSpec.highRiskConfigGroups, HIGH_RISK_GROUPS);
});

test('a migration that grants admin access or names a policy outside QuizMan is refused', () => {
  const bad = { version: '0009', title: 't', policies: [{ name: 'Editors', admin_access: true, permissions: [] }] };
  assert.equal(migrationProblems(bad).length, 2);
  assert.ok(migrationProblems({ version: '9', title: 't' }).length);
  assert.ok(migrationProblems({ version: '0009', title: 't', roles: [{ name: 'Administrator' }] }).length);
});

// ------------------------------------------------------------------------------------------------ bootstrap and re-runs

test('a fresh CMS gets every policy, role, permission and bookmark, and records the version', () => {
  const s = freshDirectus();
  const { ops, report } = plan(s);
  const count = (k) => ops.filter((o) => o.op === k).length;
  assert.equal(count('createPolicy'), desired.policies.size);
  assert.equal(count('createRole'), 7);
  assert.equal(count('attach'), 13);
  assert.equal(
    count('createPermission'),
    [...desired.policies.values()].reduce((n, p) => n + p.permissions.length, 0),
  );
  assert.equal(count('createPreset'), desired.presets.size);
  assert.deepEqual(
    ops.filter((o) => o.op === 'recordVersion').map((o) => o.version),
    migrations.map((m) => m.version),
  );
  assert.deepEqual(report.critical, []);
  assert.deepEqual(report.warnings, []);
  // never a user, never the Administrator role or policy
  const kinds = new Set(ops.map((o) => o.op));
  for (const k of kinds) assert.ok(!/user/i.test(k), k);
  assert.ok(ops.every((o) => o.name !== 'Administrator' && o.role !== 'Administrator'));
});

test('a restart, a wake from sleep or a new image finds nothing to do (idempotent)', () => {
  const s = bootstrapped();
  const before = JSON.stringify(s);
  for (let i = 0; i < 3; i += 1) {
    const { ops, report } = plan(s);
    assert.deepEqual(ops, []);
    assert.deepEqual(report.critical, []);
    assert.deepEqual(report.warnings, []);
    apply(s, ops);
  }
  assert.equal(JSON.stringify(s), before);
  assert.match(reportText(plan(s).report), /沒有新的權限版本/);
});

test('an empty CMS database is rebuilt to the same access state (disaster recovery)', () => {
  const first = bootstrapped();
  const again = bootstrapped();
  const shape = (st) =>
    JSON.stringify({
      roles: st.roles.map((r) => r.name).sort(),
      policies: st.policies.map((p) => [p.name, p.admin_access, p.app_access]).sort(),
      perms: st.permissions
        .map((p) => [st.policies.find((x) => x.id === p.policy).name, JSON.stringify(normPerm(p))])
        .sort(),
      versions: st.migrations,
    });
  assert.equal(shape(again), shape(first));
});

test('users and role assignments are never touched; extra administrators are reported', () => {
  const s = bootstrapped();
  const owner = s.roles.find((r) => r.name === 'Owner').id;
  s.users.push({ id: 'u-2', role: owner, status: 'active' }, { id: 'u-3', role: 'r-admin', status: 'active' });
  const users = JSON.stringify(s.users);
  const { ops, report } = plan(s);
  assert.deepEqual(ops, []);
  assert.match(report.warnings.join('\n'), /2 個啟用中的管理員帳號/);
  assert.equal(JSON.stringify(s.users), users);
});

// ------------------------------------------------------------------------------------------------ drift and risk

test('a hand-narrowed permission is reported and kept', () => {
  const s = bootstrapped();
  const pid = s.policies.find((p) => p.name === 'QuizMan 財務').id;
  s.permissions = s.permissions.filter((p) => !(p.policy === pid && p.collection === 'ka_store_skus'));
  const { ops, report } = plan(s);
  assert.deepEqual(ops, []);
  assert.match(report.warnings[0], /ka_store_skus\|read 被手動刪除/);
});

test('a hand-added safe permission is reported and kept, or put back with KA_ACCESS_REPAIR=all', () => {
  const s = bootstrapped();
  const pid = s.policies.find((p) => p.name === 'QuizMan 財務').id;
  s.permissions.push({ id: 'manual', policy: pid, collection: 'ops_players', action: 'read', fields: ['*'] });
  let r = plan(s);
  assert.deepEqual(r.ops, []);
  assert.match(r.report.warnings[0], /手動加上的權限/);
  r = plan(s, { repair: 'all' });
  assert.deepEqual(
    r.ops.map((o) => [o.op, o.id]),
    [['deletePermission', 'manual']],
  );
});

test('a hand edit that lets a role change wallets, matches or purchases is put back and reported as critical', () => {
  const s = bootstrapped();
  const pid = s.policies.find((p) => p.name === 'QuizMan Owner').id;
  for (const c of ['ops_players', 'ops_matches', 'ops_purchases'])
    s.permissions.push({ id: `bad-${c}`, policy: pid, collection: c, action: 'update', fields: ['*'] });
  const loosened = s.permissions.find(
    (p) => p.policy === pid && p.collection === 'ka_questions' && p.action === 'update',
  );
  loosened.permissions = null; // would let approved questions be edited
  const { ops, report } = plan(s);
  assert.equal(report.critical.length, 4);
  assert.deepEqual(ops.map((o) => o.op).sort(), [
    'deletePermission',
    'deletePermission',
    'deletePermission',
    'updatePermission',
  ]);
  apply(s, ops);
  assert.deepEqual(plan(s).ops, []);
  assert.equal(can(s, 'Owner', 'update', 'ops_purchases', { payload: { payload: {} } }), false);
});

test('admin access switched on for a managed policy is switched off again', () => {
  const s = bootstrapped();
  s.policies.find((p) => p.name === 'QuizMan 內容編輯').admin_access = true;
  const { ops, report } = plan(s);
  assert.deepEqual(ops, [{ op: 'updatePolicy', name: 'QuizMan 內容編輯', patch: { admin_access: false } }]);
  assert.match(report.critical[0], /管理員權限/);
});

test('risks outside the managed policies are reported, never changed', () => {
  const s = bootstrapped();
  s.permissions.push({ id: 'pub', policy: 'p-public', collection: 'ops_purchases', action: 'update', fields: ['*'] });
  const editor = s.roles.find((r) => r.name === 'ContentEditor').id;
  s.access.push({ id: 'x', role: editor, user: null, policy: 'p-admin' });
  const { ops, report } = plan(s);
  assert.deepEqual(ops, []);
  assert.equal(report.critical.length, 2);
  assert.match(report.critical.join('\n'), /管理員政策/);
  assert.match(report.critical.join('\n'), /非自動管理/);
});

test('a version that was changed after it was applied stops every later version', () => {
  const s = bootstrapped();
  const edited = structuredClone(migrations);
  edited[0].title = `${edited[0].title} (edited)`;
  const next = {
    version: '9999',
    title: 'later',
    policies: [{ ...structuredClone(migrations[0].policies.find((p) => p.name === 'QuizMan 財務')), permissions: [] }],
  };
  const { ops, report } = plan(s, { migrations: [...edited, next] });
  assert.deepEqual(ops, []);
  assert.match(report.critical[0], /套用後被修改過/);
  assert.deepEqual(report.versions, []);
});

test('a new version applies only its own change, keeps hand edits elsewhere, and is recorded once', () => {
  const s = bootstrapped();
  const pid = s.policies.find((p) => p.name === 'QuizMan 客服').id;
  s.permissions.push({ id: 'manual', policy: pid, collection: 'ka_topics', action: 'read', fields: ['*'] });
  const fin = structuredClone(migrations[0].policies.find((p) => p.name === 'QuizMan 財務'));
  fin.permissions.push({ collection: 'ana_reports', action: 'read' });
  const next = { version: '9001', title: 'finance reads reports', policies: [fin] }; // after every repo version
  const { ops, report } = plan(s, { migrations: [...migrations, next] });
  assert.deepEqual(
    ops.map((o) => [o.op, o.policy ?? o.version, o.key]),
    [
      ['createPermission', 'QuizMan 財務', 'ana_reports|read'],
      ['recordVersion', '9001', undefined],
    ],
  );
  assert.deepEqual(report.versions, ['9001']);
  assert.match(report.warnings.join('\n'), /客服.*ka_topics\|read 是手動加上的權限/);
  apply(s, ops);
  const again = plan(s, { migrations: [...migrations, next] });
  assert.deepEqual(again.ops, []);
  assert.equal(s.migrations.filter((m) => m.version === '9001').length, 1);
});

test('a new version numbered below one already applied is refused', () => {
  const s = bootstrapped();
  // numbers well above the real ledger, so new real migrations never collide with this test
  s.migrations.push({ version: '9109', checksum: checksum({ version: '9109', title: 'x' }) });
  const { ops, report } = plan(s, {
    migrations: [...migrations, { version: '9109', title: 'x' }, { version: '9108', title: 'late' }],
  });
  assert.deepEqual(ops, []);
  assert.match(report.critical.join('\n'), /版本號只能遞增/);
});

test('bookmarks are added once and a person’s own bookmarks are left alone', () => {
  const s = bootstrapped();
  s.presets.push({ id: 'mine', role: null, user: 'u-zj', collection: 'ka_questions', bookmark: '我的' });
  assert.deepEqual(plan(s).ops, []);
  assert.ok(s.presets.find((p) => p.id === 'mine'));
});

// ------------------------------------------------------------------------------------------------ allowed and refused

const s = bootstrapped();
const Q = (status) => ({ status });
const P = (status) => ({ question: Q(status) });
const O = (status) => ({ variant: { question: Q(status) } });
const yes = (...a) => assert.equal(can(s, ...a), true, JSON.stringify(a.slice(0, 3)));
const no = (...a) => assert.equal(can(s, ...a), false, JSON.stringify(a.slice(0, 3)));

test('nobody below Administrator can change player wallets, matches, purchases, reports or analytics rows', () => {
  for (const role of ROLES)
    for (const c of [
      'ops_players',
      'ops_matches',
      'ops_purchases',
      'ops_reports',
      'ana_topic_stats',
      'ana_topic_trend',
      'ana_question_stats',
      'ka_cms_migrations',
      'ka_cms_access_reports',
    ])
      for (const action of ['create', 'update', 'delete']) no(role, action, c, { payload: { payload: {} } });
});

test('nobody below Administrator can edit an approved or retired question, or add to one', () => {
  for (const role of ROLES)
    for (const status of ['approved', 'retired']) {
      no(role, 'update', 'ka_questions', { item: Q(status), payload: { explanation: 'x' } });
      no(role, 'update', 'ka_questions', { item: Q(status), payload: { status: 'draft' } });
      no(role, 'delete', 'ka_questions', { item: Q(status) });
      no(role, 'update', 'ka_prompts', { item: P(status), payload: { text: 'x' } });
      no(role, 'update', 'ka_variants', { item: P(status), payload: { difficulty: 'HARD' } });
      no(role, 'update', 'ka_options', { item: O(status), payload: { correct: true } });
      no(role, 'delete', 'ka_options', { item: O(status) });
    }
  const person = { user: 'u-1', admin: false };
  assert.match(questionLockProblem('approved', person), /新版本的草稿/);
  assert.match(questionLockProblem('retired', person), /已下架/);
  assert.equal(questionLockProblem('draft', person), null);
  assert.equal(questionLockProblem('in_review', person), null);
  assert.equal(questionLockProblem('approved', { user: 'u-zj', admin: true }), null);
  assert.equal(questionLockProblem('approved', null), null); // the hook's own system writes
});

test('nobody below Administrator can change a published release or its stamps', () => {
  for (const role of ROLES)
    for (const status of ['approved', 'published', 'failed']) {
      no(role, 'update', 'ka_releases', { item: { status }, payload: { notes: 'x' } });
      no(role, 'delete', 'ka_releases', { item: { status, user_created: 'u-1' } });
    }
  for (const role of ['Owner', 'ContentReviewer', 'GameOps'])
    for (const f of ['manifest_hash', 'publish_result', 'release_id', 'seq'])
      no(role, 'update', 'ka_releases', { item: { status: 'draft' }, payload: { [f]: 'x' } });
});

test('approvals, admin requests, decisions, reports and imports are append-only', () => {
  for (const role of ROLES)
    for (const c of [
      'ka_release_approvals',
      'ops_admin_requests',
      'ops_admin_decisions',
      'ana_reports',
      'ka_question_imports',
    ]) {
      no(role, 'update', c, { item: {}, payload: { comment: 'x' } });
      no(role, 'delete', c, { item: {} });
    }
});

test('nobody can give themselves a role, change their email or staff link, or touch access control', () => {
  for (const role of ROLES) {
    for (const f of ['role', 'email', 'status', 'ka_staff_id', 'policies'])
      no(role, 'update', 'directus_users', { item: { id: 'u-1' }, payload: { [f]: 'x' } });
    no(role, 'update', 'directus_users', { item: { id: 'u-2' }, payload: { first_name: 'x' } });
    // staff edit their own name and password; the API-only research identity edits nothing, not even itself
    (STAFF_ROLES.includes(role) ? yes : no)(role, 'update', 'directus_users', {
      item: { id: 'u-1' },
      payload: { first_name: 'Z', password: 'x' },
    });
    no(role, 'create', 'directus_users', { payload: { email: 'x' } });
    for (const c of [
      'directus_roles',
      'directus_policies',
      'directus_permissions',
      'directus_access',
      'directus_settings',
    ])
      for (const action of ['create', 'update', 'delete']) no(role, action, c, { payload: { name: 'x' } });
    no(role, 'create', 'directus_shares', { payload: { collection: 'ops_players' } });
  }
});

test('ContentEditor: drafts only, no approval, no answers in analytics', () => {
  yes('ContentEditor', 'create', 'ka_questions', { payload: { explanation: 'x', status: 'draft', origin: 'HUMAN' } });
  yes('ContentEditor', 'update', 'ka_questions', { item: Q('draft'), payload: { status: 'in_review' } });
  yes('ContentEditor', 'create', 'ka_options', { payload: { text: 'x', correct: true } });
  yes('ContentEditor', 'update', 'ka_options', { item: O('in_review'), payload: { text: 'y' } });
  yes('ContentEditor', 'create', 'ka_question_imports', { payload: { title: 't', csv: 'a,b' } });
  yes('ContentEditor', 'read', 'ana_question_stats', { fields: ['accuracy', 'option_counts'] });
  no('ContentEditor', 'read', 'ana_question_stats', { fields: ['correct_option'] });
  no('ContentEditor', 'create', 'ka_questions', { payload: { status: 'approved' } });
  no('ContentEditor', 'update', 'ka_questions', { item: Q('in_review'), payload: { status: 'approved' } });
  no('ContentEditor', 'update', 'ka_questions', { item: Q('draft'), payload: { verified_at: 'now' } });
  no('ContentEditor', 'update', 'ka_questions', { item: Q('draft'), payload: { reviewer: 'me' } });
  no('ContentEditor', 'update', 'ka_topics', { item: { status: 'draft' }, payload: { status: 'approved' } });
  no('ContentEditor', 'update', 'ka_media', { item: { status: 'pending' }, payload: { status: 'approved' } });
  no('ContentEditor', 'update', 'ka_config', { item: { group: 'room' }, payload: { overrides: {} } });
  no('ContentEditor', 'create', 'ka_releases', { payload: { notes: 'x', status: 'draft' } });
  no('ContentEditor', 'create', 'ka_release_approvals', { payload: { release: 'r' } });
  no('ContentEditor', 'read', 'ops_players');
  no('ContentEditor', 'create', 'ops_admin_requests', { payload: { action: 'ban' } });
});

test('ContentReviewer: approves what is in review, builds and approves releases, cannot write content', () => {
  yes('ContentReviewer', 'update', 'ka_questions', {
    item: Q('in_review'),
    payload: { status: 'approved', verified_at: 'now', reviewer: 'R' },
  });
  yes('ContentReviewer', 'update', 'ka_questions', { item: Q('in_review'), payload: { status: 'draft' } });
  yes('ContentReviewer', 'update', 'ka_media', { item: { status: 'pending' }, payload: { status: 'approved' } });
  yes('ContentReviewer', 'update', 'ka_topics', { item: { status: 'draft' }, payload: { status: 'approved' } });
  yes('ContentReviewer', 'create', 'ka_releases', { payload: { notes: 'x', status: 'draft' } });
  yes('ContentReviewer', 'update', 'ka_releases', { item: { status: 'in_review' }, payload: { status: 'approved' } });
  yes('ContentReviewer', 'create', 'ka_release_approvals', { payload: { release: 'r', comment: 'ok' } });
  no('ContentReviewer', 'update', 'ka_questions', { item: Q('draft'), payload: { explanation: 'x' } });
  no('ContentReviewer', 'update', 'ka_questions', { item: Q('in_review'), payload: { explanation: 'x' } });
  no('ContentReviewer', 'create', 'ka_questions', { payload: { explanation: 'x' } });
  no('ContentReviewer', 'update', 'ka_options', { item: O('in_review'), payload: { correct: true } });
  no('ContentReviewer', 'create', 'ka_release_approvals', { payload: { release: 'r', user_created: 'someone' } });
  no('ContentReviewer', 'update', 'ka_config', { item: { group: 'room' }, payload: { overrides: {} } });
  no('ContentReviewer', 'read', 'ops_purchases');
});

test('GameOps: normal config groups only, mail drafts, admin requests and decisions', () => {
  yes('GameOps', 'update', 'ka_config', { item: { group: 'room' }, payload: { overrides: {}, change_reason: 'x' } });
  for (const g of HIGH_RISK_GROUPS)
    no('GameOps', 'update', 'ka_config', { item: { group: g }, payload: { overrides: {} } });
  no('GameOps', 'update', 'ka_config', { item: { group: 'room' }, payload: { group: 'pvp' } });
  no('GameOps', 'create', 'ka_config', { payload: { group: 'ui', overrides: {} } });
  yes('GameOps', 'create', 'ka_mail_campaigns', { payload: { title: 't', coins: 100, audience: 'USER_LIST' } });
  yes('GameOps', 'update', 'ka_mail_campaigns', { item: { api_status: 'DRAFT' }, payload: { title: 'u' } });
  yes('GameOps', 'update', 'ka_mail_campaigns', { item: { api_status: null }, payload: { title: 'u' } });
  no('GameOps', 'update', 'ka_mail_campaigns', { item: { api_status: 'PUBLISHED' }, payload: { title: 'u' } });
  no('GameOps', 'update', 'ka_mail_campaigns', { item: { api_status: 'DRAFT' }, payload: { api_status: 'PUBLISHED' } });
  no('GameOps', 'delete', 'ka_mail_campaigns', { item: { api_status: 'DRAFT' } });
  yes('GameOps', 'create', 'ops_admin_requests', {
    payload: { action: 'ban', target_id: 'p', params: {}, reason: 'cheat' },
  });
  yes('GameOps', 'create', 'ops_admin_decisions', { payload: { api_request_id: 'r', decision: 'APPROVE' } });
  yes('GameOps', 'read', 'ops_purchases');
  no('GameOps', 'create', 'ka_release_approvals', { payload: { release: 'r' } });
  no('GameOps', 'update', 'ka_questions', { item: Q('draft'), payload: { explanation: 'x' } });
  // redemption campaigns: drafts only, no api_* fields, never deleted; activation is an admin request
  yes('GameOps', 'create', 'ka_redeem_campaigns', { payload: { code_type: 'PUBLIC', title: 't', public_code: 'X' } });
  yes('GameOps', 'update', 'ka_redeem_campaigns', { item: { api_status: 'DRAFT' }, payload: { coins: 10 } });
  no('GameOps', 'update', 'ka_redeem_campaigns', { item: { api_status: 'ACTIVE' }, payload: { coins: 10 } });
  no('GameOps', 'update', 'ka_redeem_campaigns', { item: { api_status: 'DRAFT' }, payload: { api_status: 'ACTIVE' } });
  no('GameOps', 'update', 'ka_redeem_campaigns', {
    item: { api_status: 'DRAFT' },
    payload: { code_type: 'GENERATED' },
  });
  no('GameOps', 'delete', 'ka_redeem_campaigns', { item: { api_status: 'DRAFT' } });
  yes('GameOps', 'create', 'ops_admin_requests', {
    payload: { action: 'redeem_activate', target_id: 'c', reason: 'x' },
  });
});

test('Support: players and reports read-only, small requests and mail drafts only', () => {
  yes('Support', 'read', 'ops_players');
  yes('Support', 'read', 'ops_reports');
  for (const action of [
    'nickname_reset',
    'entry_refund',
    'credit_compensation',
    'coin_compensation',
    'mail_publish',
    'mail_cancel',
    'redeem_pause',
    'redeem_cancel',
  ])
    yes('Support', 'create', 'ops_admin_requests', { payload: { action, target_id: 't', params: {}, reason: 'x' } });
  for (const action of [
    'ban',
    'unban',
    'set_flag',
    'disable_topic_tier',
    'analytics_exclude',
    'redeem_activate',
    'redeem_resume',
  ])
    no('Support', 'create', 'ops_admin_requests', { payload: { action, target_id: 't', params: {}, reason: 'x' } });
  no('Support', 'create', 'ops_admin_decisions', { payload: { api_request_id: 'r', decision: 'APPROVE' } });
  yes('Support', 'create', 'ka_mail_campaigns', { payload: { title: 't' } });
  yes('Support', 'read', 'ka_redeem_campaigns');
  no('Support', 'create', 'ka_redeem_campaigns', { payload: { title: 't' } });
  no('Support', 'read', 'ops_purchases');
  no('Support', 'read', 'ana_topic_stats');
  no('Support', 'update', 'ka_config', { item: { group: 'ui' }, payload: { overrides: {} } });
});

test('Finance: read-only purchases and store items, nothing else', () => {
  yes('Finance', 'read', 'ops_purchases');
  yes('Finance', 'read', 'ka_store_skus');
  no('Finance', 'read', 'ops_players');
  no('Finance', 'read', 'ana_topic_stats');
  no('Finance', 'update', 'ka_store_skus', { item: {}, payload: { gems: 1 } });
  no('Finance', 'create', 'ops_admin_requests', { payload: { action: 'coin_compensation' } });
  no('Finance', 'create', 'ka_mail_campaigns', { payload: { title: 't' } });
});

test('Owner: runs everything a general role may, including high-risk config, and still cannot break the locks', () => {
  for (const g of HIGH_RISK_GROUPS)
    yes('Owner', 'update', 'ka_config', { item: { group: g }, payload: { overrides: {}, change_reason: 'x' } });
  yes('Owner', 'create', 'ka_questions', { payload: { status: 'approved', explanation: 'x' } });
  yes('Owner', 'update', 'ka_questions', { item: Q('in_review'), payload: { status: 'approved' } });
  yes('Owner', 'create', 'ka_releases', { payload: { notes: 'n', status: 'draft' } });
  yes('Owner', 'create', 'ka_release_approvals', { payload: { release: 'r' } });
  yes('Owner', 'create', 'ops_admin_requests', {
    payload: { action: 'set_flag', target_id: 'x', params: {}, reason: 'r' },
  });
  yes('Owner', 'create', 'ops_admin_decisions', { payload: { api_request_id: 'r', decision: 'REJECT' } });
  yes('Owner', 'read', 'ka_cms_access_reports');
  yes('Owner', 'delete', 'ka_releases', { item: { status: 'draft', user_created: 'u-1' } });
  no('Owner', 'delete', 'ka_releases', { item: { status: 'draft', user_created: 'u-2' } });
  no('Owner', 'delete', 'ka_topics', { item: { status: 'approved' } });
  no('Owner', 'delete', 'ka_config', { item: { group: 'pvp' } });
  no('Owner', 'update', 'ka_questions', { item: Q('approved'), payload: { explanation: 'x' } });
});

test('the evaluator agrees with the rule checker on the filters it uses', () => {
  assert.deepEqual([...allowedValues({ status: { _in: ['draft', 'in_review'] } }, ['status'])], ['draft', 'in_review']);
  assert.equal(allowedValues({ status: { _nin: ['x'] } }, ['status']), null);
  assert.deepEqual(
    [...allowedValues({ _and: [{ status: { _in: ['draft', 'x'] } }, { status: { _eq: 'draft' } }] }, ['status'])],
    ['draft'],
  );
  assert.equal(allowedValues({ _or: [{ status: { _eq: 'draft' } }, { id: { _eq: 1 } }] }, ['status']), null);
  assert.equal(permissionProblems('QuizMan 遊戲營運', { collection: 'ka_config', action: 'update' }).length, 1);
  assert.equal(
    permissionProblems('QuizMan Owner', { collection: 'ka_config', action: 'update', fields: ['overrides'] }).length,
    0,
  );
});

test('the hook runner looks ids up by name and never writes a user', async () => {
  const calls = [];
  const table = (Name, rows) =>
    class {
      readByQuery({ filter }) {
        const want = filter?.name?._eq;
        return rows.filter((r) => !want || r.name === want);
      }
      createOne(b) {
        calls.push([Name, 'create', b]);
        return 'new';
      }
      updateOne(id, b) {
        calls.push([Name, 'update', id, b]);
      }
      deleteOne(id) {
        calls.push([Name, 'delete', id]);
      }
    };
  const services = {
    PoliciesService: table('policies', [{ id: 'pol-1', name: 'QuizMan Owner' }]),
    RolesService: table('roles', [{ id: 'role-1', name: 'Owner' }]),
    AccessService: table('access', []),
    PermissionsService: table('permissions', []),
    PresetsService: table('presets', []),
  };
  const items = async (c) => new (table(c, []))();
  const run = accessRunner(services, async () => ({}), items);
  await run({ op: 'attach', role: 'Owner', policy: 'QuizMan Owner' });
  await run({
    op: 'createPermission',
    policy: 'QuizMan Owner',
    key: 'x|read',
    body: { collection: 'x', action: 'read' },
  });
  await run({ op: 'createPreset', role: 'Owner', body: { role: 'Owner', collection: 'x', bookmark: 'b' } });
  await run({ op: 'recordVersion', version: '0001', checksum: 'c', title: 't' });
  assert.deepEqual(calls, [
    ['access', 'create', { role: 'role-1', policy: 'pol-1' }],
    ['permissions', 'create', { collection: 'x', action: 'read', policy: 'pol-1' }],
    ['presets', 'create', { collection: 'x', bookmark: 'b', role: 'role-1', user: null }],
    ['ka_cms_migrations', 'create', { version: '0001', checksum: 'c', title: 't' }],
  ]);
  await assert.rejects(run({ op: 'createUser' }), /unknown access step/);
});

// ---------------------------------------------------------------- single owner (0002)
const codes = (policy, perm) => permissionProblems(policy, perm).map((x) => x.code);

test('fields the server writes back cannot be granted to anyone', () => {
  assert.ok(
    codes('QuizMan Owner', {
      collection: 'ka_release_approvals',
      action: 'create',
      fields: ['release', 'kind'],
    }).includes('hook_stamp'),
  );
  assert.ok(
    codes('QuizMan Owner', { collection: 'ka_release_approvals', action: 'create', fields: ['*'] }).includes(
      'hook_stamp',
    ),
  );
  assert.ok(
    codes('QuizMan Owner', {
      collection: 'ops_admin_requests',
      action: 'create',
      fields: ['action', 'api_confirm_phrase'],
    }).includes('hook_stamp'),
  );
  assert.ok(
    codes('QuizMan Owner', {
      collection: 'ops_owner_confirmations',
      action: 'create',
      fields: ['decision', 'reauth_at'],
    }).includes('hook_stamp'),
  );
  assert.ok(
    codes('QuizMan Owner', { collection: 'ka_releases', action: 'create', fields: ['notes', 'review_hash'] }).includes(
      'release_stamp',
    ),
  );
  assert.ok(
    codes('QuizMan Owner', {
      collection: 'ka_releases',
      action: 'create',
      fields: ['notes', 'confirm_phrase'],
    }).includes('release_stamp'),
  );
  assert.deepEqual(
    codes('QuizMan Owner', {
      collection: 'ka_release_approvals',
      action: 'create',
      fields: ['release', 'comment', 'confirm_phrase', 'otp'],
    }),
    [],
  );
});

test('only the Owner policy may confirm alone or roll back, and those rows are a record', () => {
  for (const c of ['ops_owner_confirmations', 'ka_release_rollbacks']) {
    assert.ok(codes('QuizMan 營運', { collection: c, action: 'create', fields: ['reason'] }).includes('owner_only'));
    assert.ok(!codes('QuizMan Owner', { collection: c, action: 'create', fields: ['reason'] }).includes('owner_only'));
    for (const action of ['update', 'delete'])
      assert.ok(codes('QuizMan Owner', { collection: c, action, fields: ['reason'] }).includes('append_only'));
  }
});

test('0002 gives the Owner the confirmation forms, requires two-factor sign-in, and keeps every 0001 rule', () => {
  const owner = desired.policies.get('QuizMan Owner');
  assert.equal(owner.enforce_tfa, true);
  const has = (collection, action) => owner.permissions.some((p) => p.collection === collection && p.action === action);
  assert.ok(has('ops_owner_confirmations', 'create') && has('ka_release_rollbacks', 'create'));
  for (const p of desired.policies.values()) {
    assert.deepEqual(policyProblems(p), [], p.name);
    if (p.name !== 'QuizMan Owner') {
      assert.ok(
        !p.permissions.some((x) => x.collection === 'ops_owner_confirmations' && x.action === 'create'),
        p.name,
      );
      assert.ok(!p.permissions.some((x) => x.collection === 'ka_release_rollbacks' && x.action === 'create'), p.name);
    }
  }
  // the Owner's 0001 rights are all still there (0002 is a full copy plus the new forms)
  const first = foldMigrations(migrations.filter((m) => m.version === '0001')).policies.get('QuizMan Owner');
  const key = (p) => `${p.collection}|${p.action}`;
  const now = new Set(owner.permissions.map(key));
  for (const p of first.permissions) assert.ok(now.has(key(p)), key(p));
});

test('access 0004 adds only the two Live Ops read permissions to a CMS at 0003', () => {
  const prior = migrations.filter((migration) => migration.version <= '0003');
  const throughLiveOps = migrations.filter((migration) => migration.version <= '0004');
  const state = freshDirectus();
  apply(state, plan(state, { migrations: prior }).ops);
  const before = structuredClone(state.permissions);
  const next = plan(state, { migrations: throughLiveOps });
  assert.deepEqual(next.report.versions, ['0004']);
  assert.deepEqual(
    next.ops.filter((op) => op.op !== 'recordVersion').map((op) => [op.op, op.policy, op.key]),
    [
      ['createPermission', 'QuizMan Owner', 'ana_liveops|read'],
      ['createPermission', 'QuizMan 遊戲營運', 'ana_liveops|read'],
    ],
  );
  apply(state, next.ops);
  assert.deepEqual(state.permissions.slice(0, before.length), before);
  assert.deepEqual(plan(state, { migrations: throughLiveOps }).ops, []);
});

test('access 0005 adds only the redemption campaign permissions and two Support request actions to a CMS at 0004', () => {
  const prior = migrations.filter((migration) => migration.version <= '0004');
  const throughRedeem = migrations.filter((migration) => migration.version <= '0005');
  const state = freshDirectus();
  apply(state, plan(state, { migrations: prior }).ops);
  const next = plan(state, { migrations: throughRedeem });
  assert.deepEqual(next.report.versions, ['0005']);
  assert.deepEqual(
    next.ops
      .filter((op) => op.op !== 'recordVersion')
      .map((op) => [op.op, op.policy, op.key])
      .sort(),
    [
      ['createPermission', 'QuizMan Owner', 'ka_redeem_campaigns|create'],
      ['createPermission', 'QuizMan Owner', 'ka_redeem_campaigns|read'],
      ['createPermission', 'QuizMan Owner', 'ka_redeem_campaigns|update'],
      ['createPermission', 'QuizMan 客服', 'ka_redeem_campaigns|read'],
      ['createPermission', 'QuizMan 遊戲營運', 'ka_redeem_campaigns|create'],
      ['createPermission', 'QuizMan 遊戲營運', 'ka_redeem_campaigns|read'],
      ['createPermission', 'QuizMan 遊戲營運', 'ka_redeem_campaigns|update'],
      ['updatePermission', 'QuizMan 客服', 'ops_admin_requests|create'],
    ].sort(),
  );
  apply(state, next.ops);
  assert.deepEqual(plan(state, { migrations: throughRedeem }).ops, []);
});

test('access 0011 adds the cosmetic asset collections and narrows shop item fields on a CMS at 0010', () => {
  const prior = migrations.filter((migration) => migration.version <= '0010');
  const through = migrations.filter((migration) => migration.version <= '0011');
  const state = freshDirectus();
  apply(state, plan(state, { migrations: prior }).ops);
  const next = plan(state, { migrations: through });
  assert.deepEqual(next.report.versions, ['0011']);
  const ops = next.ops.filter((op) => op.op !== 'recordVersion').map((op) => [op.op, op.policy, op.key]);
  // only the new collections and the shop item field lists change; nothing is deleted
  for (const [op, , key] of ops) {
    assert.notEqual(op, 'deletePermission');
    assert.match(key, /^(ka_cosmetic_assets|ana_cosmetic_usage|ka_shop_items)\|/);
  }
  const keys = ops.map(([, policy, key]) => `${policy} ${key}`);
  for (const k of [
    'QuizMan Owner ka_cosmetic_assets|create',
    'QuizMan Owner ka_cosmetic_assets|update',
    'QuizMan Owner ka_cosmetic_assets|delete',
    'QuizMan Owner ana_cosmetic_usage|read',
    'QuizMan 遊戲營運 ka_cosmetic_assets|read',
    'QuizMan 客服 ka_cosmetic_assets|read',
    'QuizMan 內容編輯 ka_cosmetic_assets|create',
    'QuizMan 內容審核 ka_cosmetic_assets|read',
  ])
    assert.ok(keys.includes(k), k);
  assert.ok(!keys.some((k) => k.startsWith('QuizMan 財務 ')));
  apply(state, next.ops);
  assert.deepEqual(plan(state, { migrations: through }).ops, []);

  const folded = [...foldMigrations(through).policies.values()];
  const perms = (policy, key) =>
    folded.find((p) => p.name === policy).permissions.filter((p) => `${p.collection}|${p.action}` === key);
  // the Owner approves; the content editor only works on drafts and never sets the status
  const [ownerUpdate] = perms('QuizMan Owner', 'ka_cosmetic_assets|update');
  assert.ok(ownerUpdate.fields.includes('status'));
  const [editorUpdate] = perms('QuizMan 內容編輯', 'ka_cosmetic_assets|update');
  assert.ok(!editorUpdate.fields.includes('status'));
  // no policy may write the fields the job runner and the hook stamp
  for (const p of folded)
    for (const perm of p.permissions.filter(
      (x) => x.collection === 'ka_cosmetic_assets' && ['create', 'update'].includes(x.action),
    ))
      for (const f of ['version', 'job_status', 'job_id', 'files', 'size_report', 'job_requested_by', 'lease_owner'])
        assert.ok(
          !(perm.fields ?? []).includes(f) && !(perm.fields ?? []).includes('*'),
          `${p.name} ${perm.action} ${f}`,
        );
  // approved and retired versions are never deleted
  for (const p of folded)
    for (const perm of p.permissions.filter((x) => x.collection === 'ka_cosmetic_assets' && x.action === 'delete'))
      assert.deepEqual(perm.permissions, { status: { _in: ['draft'] } });
});

test('the research AI identity is API-only and can only create AI drafts', () => {
  assert.deepEqual(API_ONLY_ROLES, ['ResearchAI']);
  const role = desired.roles.get('ResearchAI');
  assert.deepEqual(role.policies, ['QuizMan 研究 AI 草稿']);
  const p = desired.policies.get('QuizMan 研究 AI 草稿');
  assert.equal(p.app_access, false);
  assert.equal(p.admin_access, false);
  const keys = p.permissions.map((x) => `${x.collection}:${x.action}`).sort();
  assert.deepEqual(keys, [
    'ka_options:create',
    'ka_prompts:create',
    'ka_question_imports:create',
    'ka_question_imports:read',
    'ka_questions:create',
    'ka_variants:create',
  ]);
  const perm = (c, a) => p.permissions.find((x) => x.collection === c && x.action === a);
  const q = perm('ka_questions', 'create');
  assert.ok(!q.fields.includes('reviewer') && !q.fields.includes('verified_at'));
  assert.deepEqual(q.validation, { _and: [{ status: { _eq: 'draft' } }, { origin: { _eq: 'AI_DRAFT' } }] });
  assert.deepEqual(perm('ka_variants', 'create').validation, { ranked_eligible: { _eq: false } });
  assert.deepEqual(perm('ka_prompts', 'create').validation, { type: { _eq: 'TEXT' } });
  assert.deepEqual(perm('ka_question_imports', 'read').permissions, { user_created: { _eq: '$CURRENT_USER' } });
  assert.deepEqual(policyProblems(p), []);
});
