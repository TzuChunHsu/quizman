// CMS roles, policies, permissions and role bookmarks from versioned migrations in infra/directus/schema/access/.
// The ka-publish hook runs this on every CMS start, after the table setup (setup.js). Owner decision 2026-12-11:
// roles and permissions are created automatically, not by hand.
//
// Rules this file keeps:
//   - Migrations are forward-only, like the database's. Each applied version is recorded in ka_cms_migrations with a
//     checksum; a recorded file that changed stops every later version and is reported, never re-applied.
//   - Only what this file manages is changed: policies whose name starts with "QuizMan " and the roles of
//     roles.json. The Administrator role and policy, users, role assignments, settings and anything created by hand
//     are never written. No user is ever created; the first administrator comes from Directus's own first start.
//   - A pending version applies exactly its own change (what it adds, alters or removes compared with the versions
//     already applied). Hand edits elsewhere are reported, not overwritten.
//   - The one exception: a managed permission that breaks a safety invariant (writes to player, match, purchase or
//     analytics projections, edits of approved questions or published releases, approval rows that can be changed,
//     self-promotion through directus_users, ...) is put back to the migration's version and reported as critical.
//     The same breach on a policy this file does not manage is reported only.
//   - KA_ACCESS_REPAIR=all also puts back every other hand edit on managed policies.
import { createHash } from 'node:crypto';

export const MANAGED_PREFIX = 'QuizMan ';
export const HIGH_RISK_GROUPS = ['pvp', 'ranked', 'rating', 'rewards', 'credits', 'shop', 'flags'];
export const OWNER_POLICY = 'QuizMan Owner';
const ACTIONS = ['create', 'read', 'update', 'delete', 'share'];
const OPEN = ['draft', 'in_review'];

// ------------------------------------------------------------------------------------------------- canonical form

/** JSON with sorted keys, so a checksum does not change with key order or whitespace. */
export function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`)
      .join(',')}}`;
  return JSON.stringify(v ?? null);
}

export const checksum = (migration) => createHash('sha256').update(stableJson(migration)).digest('hex');

const emptyObj = (o) => !o || (typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === 0);

/** One permission row in the form we compare: fields sorted (['*'] for all), empty filters as null. */
export function normPerm(p) {
  let fields = p.fields;
  if (typeof fields === 'string') fields = fields.split(',');
  fields = !fields || fields.includes('*') ? ['*'] : [...new Set(fields.map((f) => f.trim()))].sort();
  return {
    collection: p.collection,
    action: p.action,
    fields,
    permissions: emptyObj(p.permissions) ? null : p.permissions,
    validation: emptyObj(p.validation) ? null : p.validation,
    presets: emptyObj(p.presets) ? null : p.presets,
  };
}

export const permKey = (p) => `${p.collection}|${p.action}`;

/** True when Directus calls this row a custom permission rule (refused without the licence entitlement). */
export function isCustomRule(perm) {
  const p = normPerm(perm);
  return !p.fields.includes('*') || !emptyObj(p.permissions) || !emptyObj(p.validation) || !emptyObj(p.presets);
}

/** The plain form of a rule: same collection and action, nothing limited (guard.js enforces the declared rule). */
export function plainPerm(perm) {
  const p = normPerm(perm);
  return {
    collection: p.collection,
    action: p.action,
    fields: ['*'],
    permissions: null,
    validation: null,
    presets: null,
  };
}

/** The row to install for a declared rule: 'native' as written, 'hook' in plain form when it is a custom rule. */
export const installedPerm = (perm, mode) => (mode === 'hook' && isCustomRule(perm) ? plainPerm(perm) : normPerm(perm));

/** Directus refused a permission row because the licence lacks custom permission rules. */
export const isRuleRestriction = (e) =>
  e?.code === 'RESOURCE_RESTRICTED' ||
  e?.extensions?.code === 'RESOURCE_RESTRICTED' ||
  /custom_permission_rules/.test(String(e?.message ?? ''));
export const samePerm = (a, b) => stableJson(normPerm(a)) === stableJson(normPerm(b));

// ------------------------------------------------------------------------------------------------- migrations

/** Check one migration file's shape; returns problems (empty when fine). */
export function migrationProblems(m) {
  const out = [];
  if (!/^\d{4}$/.test(m?.version ?? '')) out.push('version must be four digits');
  if (!m?.title) out.push('title is required');
  for (const p of m?.policies ?? []) {
    if (!p.name?.startsWith(MANAGED_PREFIX)) out.push(`policy ${p.name}: name must start with "${MANAGED_PREFIX}"`);
    if (p.admin_access) out.push(`policy ${p.name}: admin_access is never set by a migration`);
    const keys = new Set();
    for (const perm of p.permissions ?? []) {
      if (!ACTIONS.includes(perm.action)) out.push(`policy ${p.name}: unknown action ${perm.action}`);
      const k = permKey(perm);
      if (keys.has(k)) out.push(`policy ${p.name}: ${k} appears twice`);
      keys.add(k);
    }
  }
  for (const r of m?.roles ?? []) if (/administrator/i.test(r.name)) out.push(`role ${r.name} is never managed`);
  return out;
}

/** Desired state after the given migrations, in order. A later migration's policy replaces the earlier one whole. */
export function foldMigrations(migrations) {
  const roles = new Map();
  const policies = new Map();
  const presets = new Map();
  for (const m of [...migrations].sort((a, b) => a.version.localeCompare(b.version))) {
    for (const name of m.removePolicies ?? []) policies.delete(name);
    for (const p of m.policies ?? [])
      policies.set(p.name, {
        name: p.name,
        icon: p.icon ?? 'badge',
        description: p.description ?? null,
        app_access: p.app_access === true,
        admin_access: false,
        enforce_tfa: p.enforce_tfa === true,
        permissions: (p.permissions ?? []).map(normPerm),
      });
    for (const r of m.roles ?? [])
      roles.set(r.name, {
        name: r.name,
        icon: r.icon ?? 'person',
        description: r.description ?? null,
        policies: [...(r.policies ?? [])],
      });
    for (const k of m.removePresets ?? []) presets.delete(k);
    for (const p of m.presets ?? []) presets.set(`${p.role}|${p.collection}|${p.bookmark}`, p);
  }
  return { roles, policies, presets };
}

// ------------------------------------------------------------------------------------------------- invariants

/**
 * Values a filter allows at a path such as ['question', 'status']: a Set, or null when the filter does not limit it.
 * Understands _eq, _in, _and (narrows) and _or (widens); anything else counts as not limiting.
 */
export function allowedValues(filter, path) {
  if (!filter || typeof filter !== 'object') return null;
  let result = null;
  const narrow = (s) => {
    if (s === null) return;
    result = result === null ? new Set(s) : new Set([...result].filter((v) => s.has(v)));
  };
  if (Array.isArray(filter._and)) for (const f of filter._and) narrow(allowedValues(f, path));
  if (Array.isArray(filter._or)) {
    const parts = filter._or.map((f) => allowedValues(f, path));
    if (parts.length && parts.every((s) => s !== null)) narrow(new Set(parts.flatMap((s) => [...s])));
  }
  let node = filter;
  for (const step of path) node = node && typeof node === 'object' ? node[step] : undefined;
  if (node && typeof node === 'object') {
    if ('_eq' in node) narrow(new Set([node._eq]));
    if (Array.isArray(node._in)) narrow(new Set(node._in));
  }
  return result;
}

/** Values a filter keeps out at a path (_neq, _nin), or an empty Set. */
export function excludedValues(filter, path) {
  const out = new Set();
  if (!filter || typeof filter !== 'object') return out;
  if (Array.isArray(filter._and)) for (const f of filter._and) for (const v of excludedValues(f, path)) out.add(v);
  let node = filter;
  for (const step of path) node = node && typeof node === 'object' ? node[step] : undefined;
  if (node && typeof node === 'object') {
    if ('_neq' in node) out.add(node._neq);
    if (Array.isArray(node._nin)) for (const v of node._nin) out.add(v);
  }
  return out;
}

const within = (set, allowed) => set !== null && [...set].every((v) => allowed.includes(v));
const fieldsTouch = (fields, banned) => fields.includes('*') || fields.some((f) => banned.includes(f));

// Projections of player, match, purchase and analytics data, CMS bookkeeping, and Directus's own access control:
// no non-administrator policy may create, change or delete anything here.
export const READ_ONLY = [
  'ops_players',
  'ops_matches',
  'ops_purchases',
  'ops_reports',
  'ana_liveops',
  'ana_topic_stats',
  'ana_topic_trend',
  'ana_question_stats',
  'ana_activity',
  'ana_kpi',
  'ana_economy_daily',
  // IAP-07: native purchase ledger, store notifications and Sandbox testers
  'ops_iap_transactions',
  'ops_iap_notifications',
  'ops_iap_testers',
  'ka_cms_migrations',
  'ka_cms_access_reports',
  'directus_roles',
  'directus_policies',
  'directus_permissions',
  'directus_access',
  'directus_settings',
  'directus_extensions',
  'directus_flows',
  'directus_operations',
  'directus_dashboards',
  'directus_panels',
  'directus_activity',
  'directus_revisions',
  'directus_sessions',
  'directus_shares',
];
// Rows that are a record: they can be added, never changed or removed.
export const APPEND_ONLY = [
  'ka_release_approvals',
  'ka_release_rollbacks',
  'ops_owner_confirmations',
  'ops_operating_mode_changes',
  'ops_admin_requests',
  'ops_admin_decisions',
  'ana_reports',
  'ka_question_imports',
  'ka_survival_drafts',
];
// Question rows and where each one finds its question's status.
export const QUESTION_PATHS = {
  ka_questions: ['status'],
  ka_prompts: ['question', 'status'],
  ka_variants: ['question', 'status'],
  ka_options: ['variant', 'question', 'status'],
};
const RELEASE_STAMPED = [
  'release_id',
  'seq',
  'manifest_hash',
  'publish_result',
  'result_text',
  'review_text',
  'user_created',
  'user_updated',
  'review_started_at',
  'review_hash',
  'solo_preview',
  'confirm_phrase',
  'config_snapshot',
];
// Fields only the hook or the API writes back. A role that could set them could forge a confirmation or a result.
const HOOK_STAMPED = {
  ka_release_approvals: ['kind', 'reauth_at', 'confirmed_hash', 'user_created', 'date_created'],
  ops_owner_confirmations: ['reauth_at', 'api_status', 'api_result', 'user_created', 'date_created'],
  ka_release_rollbacks: ['api_status', 'api_result', 'user_created', 'date_created'],
  ops_operating_mode_changes: ['reauth_at', 'api_status', 'api_result', 'user_created', 'date_created'],
  ops_admin_requests: [
    'api_request_id',
    'api_status',
    'api_result',
    'api_preview',
    'api_confirm_phrase',
    'api_not_before',
    'api_confirm_by',
  ],
  ops_admin_decisions: ['api_status', 'api_result'],
  // ASSET-06/07: version, rendering job, results and usage are written by the hook and the job runner only
  ka_cosmetic_assets: [
    'version',
    'job_status',
    'job_id',
    'job_attempt',
    'job_requested_by',
    'lease_owner',
    'lease_expires_at',
    'heartbeat_at',
    'next_attempt_at',
    'job_error',
    'files',
    'size_report',
    'preview',
    'process_note',
    'usage',
    // ASSET-13: the outcome of a cosmetic_revoke / cosmetic_unrevoke request
    'revoked_at',
    'revoke_storage',
  ],
  // ASSET-08: set by the hook when an item is retired
  ka_shop_items: ['retired_at'],
};
// The Owner's own confirmations and release rollbacks: no other policy may create them.
export const OWNER_ONLY = ['ops_owner_confirmations', 'ka_release_rollbacks', 'ops_operating_mode_changes'];
const USER_PROTECTED = [
  'role',
  'policies',
  'status',
  'email',
  'ka_staff_id',
  'provider',
  'external_identifier',
  'auth_data',
  'token',
  'admin_access',
];
const MAIL_STAMPED = ['api_status', 'api_revision', 'api_stats', 'api_result'];

/** Problems with one permission row of a non-administrator policy. Each problem: { code, message }. */
export function permissionProblems(policyName, perm) {
  const p = normPerm(perm);
  const out = [];
  const add = (code, message) => out.push({ code, message });
  const write = p.action === 'create' || p.action === 'update' || p.action === 'delete';
  if (write && READ_ONLY.includes(p.collection))
    add('read_only', `${p.collection} is read-only for every role (projection or access control)`);
  if ((p.action === 'update' || p.action === 'delete') && APPEND_ONLY.includes(p.collection))
    add('append_only', `${p.collection} rows are a record; they can be added, never changed or removed`);
  if (p.collection === 'ka_releases' && (p.action === 'update' || p.action === 'delete')) {
    const open = p.action === 'delete' ? ['draft'] : OPEN;
    if (!within(allowedValues(p.permissions, ['status']), open))
      add('published_release', `ka_releases ${p.action} must be limited to status ${open.join('/')}`);
    if (p.action === 'update' && fieldsTouch(p.fields, RELEASE_STAMPED))
      add('release_stamp', 'ka_releases update may not reach the fields the publish step stamps');
  }
  if (p.collection === 'ka_releases' && p.action === 'create' && fieldsTouch(p.fields, RELEASE_STAMPED))
    add('release_stamp', 'ka_releases create may not set the fields the review and publish steps stamp');
  if (HOOK_STAMPED[p.collection] && (p.action === 'create' || p.action === 'update'))
    if (fieldsTouch(p.fields, HOOK_STAMPED[p.collection]))
      add('hook_stamp', `${p.collection} ${p.action} may not reach the fields the server writes back`);
  if (OWNER_ONLY.includes(p.collection) && p.action === 'create' && policyName !== OWNER_POLICY)
    add('owner_only', `only the Owner policy may create ${p.collection}`);
  if (QUESTION_PATHS[p.collection] && (p.action === 'update' || p.action === 'delete'))
    if (!within(allowedValues(p.permissions, QUESTION_PATHS[p.collection]), OPEN))
      add(
        'approved_question',
        `${p.collection} ${p.action} must be limited to questions in ${OPEN.join('/')} (approved questions are locked)`,
      );
  if (p.collection === 'directus_users') {
    if (p.action === 'create' || p.action === 'delete')
      add('users', `directus_users ${p.action} is administrator-only`);
    if (p.action === 'update') {
      const own = p.permissions?.id?._eq === '$CURRENT_USER';
      if (!own) add('users', 'directus_users update must be limited to the signed-in user');
      if (fieldsTouch(p.fields, USER_PROTECTED))
        add('users', 'directus_users update may not reach role, policies, status, email or the staff link');
    }
  }
  if (p.collection === 'ka_mail_campaigns' && p.action === 'update') {
    if (!within(allowedValues(p.permissions, ['api_status']), ['DRAFT', 'ERROR']) && !mailFilterOk(p.permissions))
      add('mail', 'ka_mail_campaigns update must be limited to drafts (api_status empty, DRAFT or ERROR)');
    if (fieldsTouch(p.fields, MAIL_STAMPED)) add('mail', 'ka_mail_campaigns update may not reach the api_* fields');
  }
  if (p.collection === 'ka_mail_campaigns' && p.action === 'delete')
    add('mail', 'mail campaigns are never deleted (withdraw with mail_cancel)');
  // redemption campaigns follow the mail rule: drafts only, api_* stamped by the hook, never deleted
  if (p.collection === 'ka_redeem_campaigns' && p.action === 'update') {
    if (!within(allowedValues(p.permissions, ['api_status']), ['DRAFT', 'ERROR']) && !mailFilterOk(p.permissions))
      add('redeem', 'ka_redeem_campaigns update must be limited to drafts (api_status empty, DRAFT or ERROR)');
    if (fieldsTouch(p.fields, MAIL_STAMPED)) add('redeem', 'ka_redeem_campaigns update may not reach the api_* fields');
  }
  if (p.collection === 'ka_redeem_campaigns' && p.action === 'create' && fieldsTouch(p.fields, MAIL_STAMPED))
    add('redeem', 'ka_redeem_campaigns create may not set the api_* fields');
  if (p.collection === 'ka_redeem_campaigns' && p.action === 'delete')
    add('redeem', 'redemption campaigns are never deleted (end them with redeem_cancel)');
  // referral campaigns follow the same rule: drafts only, api_* stamped by the hook, never deleted
  if (p.collection === 'ka_referral_campaigns' && p.action === 'update') {
    if (!within(allowedValues(p.permissions, ['api_status']), ['DRAFT', 'ERROR']) && !mailFilterOk(p.permissions))
      add('referral', 'ka_referral_campaigns update must be limited to drafts (api_status empty, DRAFT or ERROR)');
    if (fieldsTouch(p.fields, MAIL_STAMPED))
      add('referral', 'ka_referral_campaigns update may not reach the api_* fields');
  }
  if (p.collection === 'ka_referral_campaigns' && p.action === 'create' && fieldsTouch(p.fields, MAIL_STAMPED))
    add('referral', 'ka_referral_campaigns create may not set the api_* fields');
  if (p.collection === 'ka_referral_campaigns' && p.action === 'delete')
    add('referral', 'referral campaigns are never deleted (end them with referral_end)');
  if (p.collection === 'ka_config' && p.action === 'delete') add('config', 'ka_config rows are never deleted');
  if (p.collection === 'ka_config' && (p.action === 'update' || p.action === 'create') && policyName !== OWNER_POLICY) {
    const missing = (f) => HIGH_RISK_GROUPS.filter((g) => !excludedValues(f, ['group']).has(g));
    const where = p.action === 'update' ? missing(p.permissions) : [];
    const what = missing(p.validation);
    if (where.length || what.length)
      add('high_risk_config', `only the Owner policy may change the high-risk groups (${HIGH_RISK_GROUPS.join(', ')})`);
  }
  return out;
}

// api_status is null OR in (DRAFT, ERROR): the one _or shape the mail rule uses
function mailFilterOk(f) {
  if (!Array.isArray(f?._or)) return false;
  let nullOk = false;
  let rest = new Set();
  for (const b of f._or) {
    if (b?.api_status?._null === true) nullOk = true;
    else {
      const s = allowedValues(b, ['api_status']);
      if (s === null) return false;
      rest = new Set([...rest, ...s]);
    }
  }
  return nullOk && within(rest, ['DRAFT', 'ERROR']);
}

/** Problems with a whole policy: { policy, collection, action, code, message }. */
export function policyProblems(policy) {
  if (policy.admin_access && !policy.name?.startsWith(MANAGED_PREFIX)) return [];
  const out = [];
  if (policy.admin_access)
    out.push({ policy: policy.name, code: 'admin', message: 'a QuizMan policy must never have admin access' });
  const seen = new Set();
  for (const perm of policy.permissions ?? []) {
    for (const pr of permissionProblems(policy.name, perm))
      out.push({ policy: policy.name, collection: perm.collection, action: perm.action, ...pr });
    const k = permKey(perm);
    if (seen.has(k))
      out.push({
        policy: policy.name,
        collection: perm.collection,
        action: perm.action,
        code: 'duplicate',
        message: `two permission rows for ${k}; Directus merges them, so the wider one wins`,
      });
    seen.add(k);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- plan

/**
 * Work out what to change and what to report.
 *   migrations: [{ version, title, ... }] from the repository.
 *   applied:    [{ version, checksum }] from ka_cms_migrations.
 *   current:    { roles: [{ id, name }], policies: [{ id, name, admin_access, app_access, enforce_tfa }],
 *                 access: [{ id, role, user, policy }], permissions: [{ id, policy, collection, action, fields,
 *                 permissions, validation, presets }], presets: [{ id, role, collection, bookmark }],
 *                 users: [{ id, role, status }] }
 *   repair:     'invariants' (default) or 'all'.
 *   rules:      'native' (default) installs each declared permission as written; 'hook' installs the plain form of
 *               rules Directus refuses without a licence (guard.js enforces them). A row in either form counts as in
 *               place, so switching modes never reports hand edits.
 * Returns { ops, report }. ops run in order; report has critical, warnings, info and the versions applied.
 */
export function planAccess({ migrations, applied, current, repair = 'invariants', rules = 'native' }) {
  const ops = [];
  const report = { versions: [], critical: [], warnings: [], info: [], changes: [] };
  const crit = (m) => report.critical.push(m);
  const warn = (m) => report.warnings.push(m);

  // 1. which versions may run
  const byVersion = new Map(migrations.map((m) => [m.version, m]));
  const appliedVersions = new Set(applied.map((a) => a.version));
  let blocked = false;
  for (const m of migrations) {
    const problems = migrationProblems(m);
    if (problems.length) {
      crit(`權限遷移 ${m.version ?? '?'} 格式錯誤，所有新版本暫停：${problems.join('；')}`);
      blocked = true;
    }
  }
  for (const a of applied) {
    const m = byVersion.get(a.version);
    if (!m) {
      warn(`已套用的權限遷移 ${a.version} 不在這一版程式裡（可能是降版）；新版本暫停套用`);
      blocked = true;
    } else if (a.checksum !== checksum(m)) {
      crit(`權限遷移 ${a.version} 在套用後被修改過；遷移只能往前加新版本，新版本暫停套用`);
      blocked = true;
    }
  }
  const maxApplied = [...appliedVersions].sort().at(-1) ?? '';
  const pending = migrations
    .filter((m) => !appliedVersions.has(m.version))
    .sort((a, b) => a.version.localeCompare(b.version));
  if (pending.some((m) => m.version < maxApplied)) {
    crit(`有比已套用的 ${maxApplied} 更早的新權限遷移；版本號只能遞增，新版本暫停套用`);
    blocked = true;
  }
  const before = foldMigrations(migrations.filter((m) => appliedVersions.has(m.version)));
  const target = blocked ? before : foldMigrations(migrations);
  if (!blocked) report.versions = pending.map((m) => m.version);

  // 2. policies
  const policyByName = new Map(current.policies.map((p) => [p.name, p]));
  const policyName = new Map(current.policies.map((p) => [p.id, p.name]));
  for (const [name, want] of target.policies) {
    const have = policyByName.get(name);
    const flags = { app_access: want.app_access, admin_access: false, enforce_tfa: want.enforce_tfa };
    if (!have) {
      ops.push({
        op: 'createPolicy',
        name,
        body: { name, icon: want.icon, description: want.description, ip_access: null, ...flags },
      });
      continue;
    }
    if (have.admin_access) {
      crit(`政策「${name}」被設成管理員權限，已改回一般權限`);
      ops.push({ op: 'updatePolicy', name, patch: { admin_access: false } });
    }
    const was = before.policies.get(name);
    const flagPatch = Object.fromEntries(
      ['app_access', 'enforce_tfa'].filter((k) => (have[k] ?? false) !== flags[k]).map((k) => [k, flags[k]]),
    );
    if (Object.keys(flagPatch).length) {
      const byMigration = !was || ['app_access', 'enforce_tfa'].some((k) => was[k] !== want[k]);
      if (byMigration || repair === 'all') ops.push({ op: 'updatePolicy', name, patch: flagPatch });
      else warn(`政策「${name}」的 ${Object.keys(flagPatch).join('、')} 與設定檔不同（手動修改，保留不動）`);
    }
  }
  for (const name of before.policies.keys())
    if (!target.policies.has(name) && policyByName.has(name)) ops.push({ op: 'deletePolicy', name });

  // 3. roles and which policies they carry
  const roleByName = new Map(current.roles.map((r) => [r.name, r]));
  const roleName = new Map(current.roles.map((r) => [r.id, r.name]));
  for (const [name, want] of target.roles) {
    if (!roleByName.has(name))
      ops.push({ op: 'createRole', name, body: { name, icon: want.icon, description: want.description } });
    const attached = new Set(
      current.access
        .filter((a) => a.role && roleName.get(a.role) === name)
        .map((a) => policyName.get(a.policy))
        .filter(Boolean),
    );
    for (const pol of want.policies) if (!attached.has(pol)) ops.push({ op: 'attach', role: name, policy: pol });
    const wasPolicies = before.roles.get(name)?.policies ?? [];
    for (const pol of wasPolicies)
      if (!want.policies.includes(pol) && attached.has(pol)) ops.push({ op: 'detach', role: name, policy: pol });
    for (const pol of attached) {
      if (want.policies.includes(pol) || wasPolicies.includes(pol)) continue;
      const p = policyByName.get(pol);
      if (p?.admin_access) crit(`角色「${name}」被加上管理員政策「${pol}」（手動設定，未變更；請確認是否需要）`);
      else warn(`角色「${name}」多了手動加上的政策「${pol}」（保留不動）`);
    }
  }
  for (const a of current.access) {
    const pol = policyName.get(a.policy);
    if (a.user && pol?.startsWith(MANAGED_PREFIX))
      warn(`政策「${pol}」直接指派給個別使用者 ${a.user}（不是透過角色；保留不動）`);
  }

  // 4. permissions of managed policies
  const currentPerms = new Map(); // policy name → Map key → rows
  for (const row of current.permissions) {
    const name = policyName.get(row.policy);
    if (!name) continue;
    if (!currentPerms.has(name)) currentPerms.set(name, new Map());
    const m = currentPerms.get(name);
    if (!m.has(permKey(row))) m.set(permKey(row), []);
    m.get(permKey(row)).push(row);
  }
  const index = (pol) => new Map((pol?.permissions ?? []).map((p) => [permKey(p), p]));
  const managed = new Set([...target.policies.keys(), ...before.policies.keys()]);
  // native mode after hook-mode starts (a licence was added): every custom rule sits in plain form and none natively.
  // Those rows are upgraded quietly. One plain row among native ones is a hand edit and goes through the checks below.
  let fromHook = false;
  let upgraded = 0;
  if (rules === 'native') {
    let plain = 0;
    let native = 0;
    for (const [name, pol] of before.policies) {
      for (const d of pol.permissions.filter(isCustomRule)) {
        const row = (currentPerms.get(name)?.get(permKey(d)) ?? [])[0];
        if (row && samePerm(row, d)) native += 1;
        else if (row && samePerm(row, plainPerm(d))) plain += 1;
      }
    }
    fromHook = plain > 0 && native === 0;
  }
  for (const name of managed) {
    const want = index(target.policies.get(name));
    const was = index(before.policies.get(name));
    const have = currentPerms.get(name) ?? new Map();
    const keys = new Set([...want.keys(), ...was.keys(), ...have.keys()]);
    for (const key of [...keys].sort()) {
      const d = want.get(key) ?? null;
      const prev = was.get(key) ?? null;
      const rows = have.get(key) ?? [];
      const [row, ...extra] = rows;
      for (const x of extra) {
        crit(`政策「${name}」的 ${key} 有重複的權限列，已刪除多出的一列`);
        ops.push({ op: 'deletePermission', policy: name, key, id: x.id });
      }
      const changedByMigration = stableJson(d) !== stableJson(prev);
      const body = d && installedPerm(d, rules);
      // in hook mode a row Directus kept from a licensed start is still in place; in native mode a plain row from a
      // hook-mode start is upgraded to the declared rule without a warning
      const inPlace = row && d && (samePerm(row, body) || (rules === 'hook' && samePerm(row, d)));
      const matches = row ? inPlace : !d;
      if (matches) continue;
      const label = `政策「${name}」的 ${key}`;
      const fix = () => {
        if (d && row) ops.push({ op: 'updatePermission', policy: name, key, id: row.id, body });
        else if (d) ops.push({ op: 'createPermission', policy: name, key, body });
        else ops.push({ op: 'deletePermission', policy: name, key, id: row.id });
      };
      if (changedByMigration && !blocked) {
        fix();
        continue;
      }
      if (fromHook && row && d && samePerm(row, plainPerm(d))) {
        upgraded += 1;
        fix();
        continue;
      }
      if (!row && !target.policies.has(name)) continue;
      const breach = row ? permissionProblems(name, row) : [];
      if (breach.length) {
        crit(`${label} 違反安全規則（${breach.map((b) => b.message).join('；')}），已改回設定檔的版本`);
        fix();
      } else if (repair === 'all') {
        warn(`${label} 與設定檔不同，依 KA_ACCESS_REPAIR=all 改回`);
        fix();
      } else if (!row) warn(`${label} 被手動刪除（權限比設定檔窄，保留不動）`);
      else if (!d) warn(`${label} 是手動加上的權限（比設定檔寬，保留不動；請確認是否需要）`);
      else warn(`${label} 與設定檔不同（手動修改，保留不動；請確認是否需要）`);
    }
  }

  if (upgraded) report.info.push(`${upgraded} 條權限規則改由 Directus 原生檢查（授權已包含自訂權限規則）`);
  if (rules === 'hook') {
    let n = 0;
    for (const name of target.policies.keys()) n += target.policies.get(name).permissions.filter(isCustomRule).length;
    report.info.push(`Directus 授權不含自訂權限規則：${n} 條欄位或狀態限制由 ka-publish 在每次存取時檢查`);
  }

  // 5. policies this file does not manage: report only
  for (const p of current.policies) {
    if (managed.has(p.name)) continue;
    if (p.admin_access) continue;
    const perms = current.permissions.filter((r) => r.policy === p.id);
    for (const pr of policyProblems({ ...p, permissions: perms }))
      crit(`非自動管理的政策「${p.name}」：${pr.collection ?? ''} ${pr.action ?? ''} ${pr.message}（未變更，請檢查）`);
  }
  const adminPolicies = new Set(current.policies.filter((p) => p.admin_access).map((p) => p.id));
  const adminUsers = new Set();
  for (const a of current.access) {
    if (!adminPolicies.has(a.policy)) continue;
    if (a.user) adminUsers.add(a.user);
    if (a.role) for (const u of current.users ?? []) if (u.role === a.role) adminUsers.add(u.id);
  }
  const activeAdmins = (current.users ?? []).filter((u) => adminUsers.has(u.id) && u.status === 'active');
  report.info.push(`管理員帳號：${activeAdmins.length} 個啟用中（本程式不建立、不修改任何使用者）`);
  if (activeAdmins.length > 1) warn(`有 ${activeAdmins.length} 個啟用中的管理員帳號；只保留你需要的`);

  // 6. role bookmarks (presets): add missing ones only; never change or remove anyone's own
  for (const [key, p] of target.presets) {
    const exists = (current.presets ?? []).some(
      (x) => x.bookmark === p.bookmark && x.collection === p.collection && roleName.get(x.role) === p.role && !x.user,
    );
    if (!exists && target.roles.has(p.role)) ops.push({ op: 'createPreset', key, role: p.role, body: p });
  }

  // 7. record the versions
  if (!blocked)
    for (const m of pending)
      ops.push({ op: 'recordVersion', version: m.version, checksum: checksum(m), title: m.title });

  report.changes = ops.map(describeAccessOp);
  return { ops, report };
}

export function describeAccessOp(o) {
  switch (o.op) {
    case 'createPolicy':
      return `+ 政策 ${o.name}`;
    case 'updatePolicy':
      return `~ 政策 ${o.name} ${Object.keys(o.patch).join(', ')}`;
    case 'deletePolicy':
      return `- 政策 ${o.name}`;
    case 'createRole':
      return `+ 角色 ${o.name}`;
    case 'attach':
      return `+ 角色 ${o.role} ← 政策 ${o.policy}`;
    case 'detach':
      return `- 角色 ${o.role} ← 政策 ${o.policy}`;
    case 'createPermission':
      return `+ 權限 ${o.policy} ${o.key}`;
    case 'updatePermission':
      return `~ 權限 ${o.policy} ${o.key}`;
    case 'deletePermission':
      return `- 權限 ${o.policy} ${o.key}`;
    case 'createPreset':
      return `+ 書籤 ${o.role}：${o.body.bookmark}`;
    case 'recordVersion':
      return `= 權限版本 ${o.version} ${o.title}`;
    default:
      return `? ${o.op}`;
  }
}

/** A short text report for the log and the ka_cms_access_reports row. */
export function reportText(report) {
  const lines = [
    report.versions.length ? `套用權限版本：${report.versions.join(', ')}` : '沒有新的權限版本',
    `變更 ${report.changes.length} 項、嚴重 ${report.critical.length} 項、提醒 ${report.warnings.length} 項`,
    ...report.critical.map((m) => `嚴重：${m}`),
    ...report.warnings.map((m) => `提醒：${m}`),
    ...report.info,
    ...report.changes,
  ];
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------- runners

/** Read what Directus has now (inside the hook, through services, as the system). */
export async function readAccessWithServices(services, getSchema) {
  const schema = await getSchema();
  const all = { limit: -1 };
  const [roles, policies, access, permissions, presets, users] = await Promise.all([
    new services.RolesService({ schema }).readByQuery({ ...all, fields: ['id', 'name'] }),
    new services.PoliciesService({ schema }).readByQuery({
      ...all,
      fields: ['id', 'name', 'admin_access', 'app_access', 'enforce_tfa'],
    }),
    new services.AccessService({ schema }).readByQuery({ ...all, fields: ['id', 'role', 'user', 'policy'] }),
    new services.PermissionsService({ schema }).readByQuery({
      ...all,
      fields: ['id', 'policy', 'collection', 'action', 'fields', 'permissions', 'validation', 'presets'],
    }),
    new services.PresetsService({ schema }).readByQuery({
      ...all,
      fields: ['id', 'role', 'user', 'collection', 'bookmark'],
      filter: { bookmark: { _nnull: true } },
    }),
    new services.UsersService({ schema }).readByQuery({ ...all, fields: ['id', 'role', 'status'] }),
  ]);
  return { roles, policies, access, permissions, presets, users };
}

/** Apply one step through Directus services. Ids are looked up by name each time, since earlier steps add rows. */
export function accessRunner(services, getSchema, itemsService) {
  const svc = async (Name) => new services[Name]({ schema: await getSchema() });
  const idOf = async (Name, name) => {
    const [row] = await (await svc(Name)).readByQuery({ filter: { name: { _eq: name } }, fields: ['id'], limit: 1 });
    if (!row) throw new Error(`${Name} has no row named ${name}`);
    return row.id;
  };
  return async (o) => {
    switch (o.op) {
      case 'createPolicy':
        return (await svc('PoliciesService')).createOne(o.body);
      case 'updatePolicy':
        return (await svc('PoliciesService')).updateOne(await idOf('PoliciesService', o.name), o.patch);
      case 'deletePolicy':
        return (await svc('PoliciesService')).deleteOne(await idOf('PoliciesService', o.name));
      case 'createRole':
        return (await svc('RolesService')).createOne(o.body);
      case 'attach':
        return (await svc('AccessService')).createOne({
          role: await idOf('RolesService', o.role),
          policy: await idOf('PoliciesService', o.policy),
        });
      case 'detach': {
        const role = await idOf('RolesService', o.role);
        const policy = await idOf('PoliciesService', o.policy);
        const s = await svc('AccessService');
        const rows = await s.readByQuery({
          filter: { role: { _eq: role }, policy: { _eq: policy } },
          fields: ['id'],
          limit: -1,
        });
        for (const r of rows) await s.deleteOne(r.id);
        return rows.length;
      }
      case 'createPermission':
        return (await svc('PermissionsService')).createOne({
          ...o.body,
          policy: await idOf('PoliciesService', o.policy),
        });
      case 'updatePermission':
        return (await svc('PermissionsService')).updateOne(o.id, {
          fields: o.body.fields,
          permissions: o.body.permissions,
          validation: o.body.validation,
          presets: o.body.presets,
        });
      case 'deletePermission':
        return (await svc('PermissionsService')).deleteOne(o.id);
      case 'createPreset': {
        const { role, ...rest } = o.body;
        return (await svc('PresetsService')).createOne({ ...rest, role: await idOf('RolesService', role), user: null });
      }
      case 'recordVersion':
        return (await itemsService('ka_cms_migrations')).createOne({
          version: o.version,
          checksum: o.checksum,
          title: o.title,
        });
      default:
        throw new Error(`unknown access step ${o.op}`);
    }
  };
}

// ------------------------------------------------------------------------------------------------- question lock

/**
 * A prompt, variant or option may be added only while its question is a draft or in review; an approved or retired
 * question is part of the published question bank. Directus permission filters cover changes and deletions; this
 * covers additions, which a permission filter cannot check against the parent row. Administrators are not limited.
 */
export function questionLockProblem(status, accountability) {
  if (!accountability?.user || accountability.admin) return null;
  if (status === undefined || status === null) return null;
  return OPEN.includes(status)
    ? null
    : `這一題已經是「${status}」狀態，屬於已核准或已下架的題庫，不能再加入題幹、題型或選項；請建立新版本的草稿題目`;
}

/** Migration files from a directory listing: only NNNN_*.json, in version order. */
export const migrationFiles = (names) => names.filter((n) => /^\d{4}_[\w-]+\.json$/.test(n)).sort();
