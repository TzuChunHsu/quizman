import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  AREAS,
  arrange,
  cellFrom,
  cellsOf,
  cellText,
  changesOf,
  choiceName,
  controlOf,
  fromShown,
  matches,
  parseList,
  parseNumber,
  same,
  toShown,
  unitOf,
  valueText,
  withCell,
} from '../../ka-settings/src/core.js';
import { createClient, messageOf } from '../../ka-settings/src/client.js';
import { leaveSettingsList } from '../../ka-settings/src/last-list.js';
import { mountSettings, planSave, saveReason, SETTINGS_ROUTE, settingsList } from './settings-board.js';

const raw = JSON.parse(readFileSync(new URL('../../../schema/config-fields.json', import.meta.url), 'utf8'));
const fields = Array.isArray(raw) ? raw : raw.fields;
const byKey = new Map(fields.map((f) => [f.key, f]));
const f = (key) => byKey.get(key);

// ---- server side

test('the page gets every setting with its saved value, and what players have now when that is known', () => {
  const saved = new Map([['auth', { providers: { email: true } }]]);
  const live = { config: { auth: { providers: { email: false } } } };
  const row = settingsList(fields, saved, live).find((r) => r.key === 'auth.providers.email');
  assert.deepEqual([row.value, row.changed, row.live, row.unpublished], [true, true, false, true]);
  const unknown = settingsList(fields, saved, null);
  assert.equal(unknown.length, fields.length);
  assert.ok(unknown.every((r) => !('live' in r) && !('unpublished' in r)));
});

test('a save keeps the other overrides of a group, and a value equal to the default is no override', () => {
  const saved = new Map([['flags', { aiQuestionsLive: true, purchases: f('flags.purchases').default }]]);
  const plan = planSave(
    [
      { key: 'auth.providers.email', value: true },
      { key: 'flags.aiQuestionsLive', value: f('flags.aiQuestionsLive').default },
    ],
    byKey,
    saved,
  );
  assert.deepEqual(plan.groups.get('auth'), { providers: { email: true } });
  assert.ok(!('aiQuestionsLive' in plan.groups.get('flags')));
  assert.ok('purchases' in plan.groups.get('flags'));
  assert.deepEqual(planSave([{ key: 'auth.providers.email', reset: true }], byKey, plan.groups).groups.get('auth'), {});
});

test('locked, unknown and wrongly typed values are refused with the name of the setting', () => {
  const locked = fields.find((x) => x.fixed);
  assert.match(planSave([{ key: locked.key, value: 1 }], byKey, new Map()).problem, new RegExp(locked.label));
  assert.ok(planSave([{ key: 'nope.nope', value: 1 }], byKey, new Map()).problem);
  assert.ok(planSave([{ key: 'auth.providers.email', value: 'yes' }], byKey, new Map()).problem);
  assert.ok(planSave([], byKey, new Map()).problem);
});

test('the change history names what was changed', () => {
  assert.equal(
    saveReason(' 開 Email ', ['auth.providers.email'], byKey),
    `設定總覽：開 Email（${f('auth.providers.email').label}）`,
  );
});

/** The routes on a fake CMS: `rows` is ka_config, `calls` what was written. */
function mounted({ rows = [], check = { ok: true, data: { ok: true } }, deny = false } = {}) {
  const routes = {};
  const calls = [];
  const app = { get: (p, h) => (routes[`GET ${p}`] = h), post: (p, h) => (routes[`POST ${p}`] = h) };
  class ItemsService {
    constructor(collection, ctx) {
      this.who = ctx.accountability?.user ?? 'system';
      this.knex = ctx.knex;
    }
    async readByQuery() {
      if (deny) throw Object.assign(new Error('no'), { status: 403 });
      return rows;
    }
    async createOne(row) {
      calls.push(['create', this.who, row.group]);
    }
    async updateOne(group, patch, opts) {
      if (deny) throw Object.assign(new Error('no'), { status: 403 });
      // guard.js checks the role in the save event, so a save without events would let any role change anything
      assert.notEqual(opts?.emitEvents, false);
      assert.ok(checkedConfig.has(this.knex));
      calls.push(['update', this.who, group, patch.overrides]);
    }
  }
  const trx = () => ({ select: () => ({ orderBy: () => ({ forUpdate: async () => rows }) }) });
  const sent = [];
  const checkedConfig = new WeakSet();
  mountSettings(app, {
    checkedConfig,
    ItemsService,
    getSchema: async () => ({}),
    database: { transaction: (fn) => fn(trx) },
    configFields: async () => byKey,
    signedFetch: async (method, path, body) => {
      sent.push([method, path, body]);
      return path === '/internal/config-live' ? { ok: true, data: { releaseId: 'r1', config: {} } } : check;
    },
    logger: { warn() {}, error() {} },
  });
  const call = async (method, body, user = 'u1') => {
    const res = {
      code: 200,
      status(c) {
        this.code = c;
        return this;
      },
      json(b) {
        this.body = b;
      },
    };
    await routes[`${method} ${SETTINGS_ROUTE}`]({ body, accountability: user ? { user } : null }, res);
    return res;
  };
  return { call, calls, sent };
}

test('a save checks the whole config once and writes as the signed-in user', async () => {
  const cms = mounted({ rows: [{ group: 'flags', overrides: { aiQuestionsLive: true } }] });
  const res = await cms.call('POST', { changes: [{ key: 'auth.providers.email', value: true }] });
  assert.equal(res.code, 200);
  assert.deepEqual(cms.calls, [
    ['create', 'system', 'auth'],
    ['update', 'u1', 'auth', { providers: { email: true } }],
  ]);
  assert.deepEqual(cms.sent, [
    [
      'POST',
      '/internal/config-check',
      { config: { flags: { aiQuestionsLive: true }, auth: { providers: { email: true } } } },
    ],
  ]);
});

test('nobody signed in, no permission, and a config the game refuses write nothing', async () => {
  const change = { changes: [{ key: 'auth.providers.email', value: true }] };
  assert.equal((await mounted().call('GET', undefined, null)).code, 401);
  assert.equal((await mounted({ deny: true }).call('GET')).code, 403);
  assert.equal((await mounted({ deny: true }).call('POST', change)).code, 403);
  const refused = mounted({ check: { ok: true, data: { ok: false, errors: [{ path: 'auth', message: '壞掉' }] } } });
  const res = await refused.call('POST', change);
  assert.equal(res.code, 400);
  assert.match(res.body.errors[0].message, /壞掉/);
  assert.deepEqual(refused.calls, []);
});

// ---- page side

test('every setting is on the page, in exactly one of the groups, under a Chinese name', () => {
  const areas = arrange(fields);
  const rows = (a) => a.blocks.flatMap((b) => b.parts.flatMap((p) => p.rows));
  const own = areas.filter((a) => a.id !== 'common').flatMap(rows);
  assert.equal(own.length, fields.length);
  assert.equal(new Set(own.map((x) => x.key)).size, fields.length);
  assert.ok(rows(areas[0]).some((x) => x.key === 'auth.providers.email'));
  for (const k of AREAS[0].keys) assert.ok(k.endsWith('.') || byKey.has(k), k);
  for (const b of areas.flatMap((a) => a.blocks)) if (b.name) assert.match(b.name, /[㐀-鿿]/);
});

test('every setting has a control that shows its default and reads it back unchanged', () => {
  for (const x of fields) {
    const how = controlOf(x);
    assert.ok(valueText(x, x.default).length, x.key);
    if (how === 'number' && x.default !== null) {
      const r = parseNumber(x, String(toShown(x, x.default)));
      assert.ok(same(r.value, x.default), `${x.key}: ${JSON.stringify(r)} for ${x.default}`);
    }
    if (['numbers', 'words', 'lines'].includes(how)) {
      const text = (x.default ?? []).map((v) => toShown(x, v)).join('\n');
      assert.deepEqual(parseList(x, how === 'numbers' ? text.replaceAll('\n', ', ') : text).value, x.default, x.key);
    }
    if (x.kind === 'enum') for (const c of x.choices) assert.ok(choiceName(x, c).length, x.key);
  }
});

test('times are typed in readable units and saved in milliseconds', () => {
  const ms = fields.filter((x) => x.kind === 'integer' && /Ms$/.test(x.key) && unitOf(x) === '秒')[0];
  assert.equal(fromShown(ms, 1.5), 1500);
  assert.equal(toShown(ms, 1500), 1.5);
});

test('a table cell keeps the kind of value it holds, also in nested columns', () => {
  const stages = f('classic.stages');
  assert.equal(controlOf(stages), 'rows');
  const row = stages.default[0];
  const cells = cellsOf(row);
  assert.equal(cellText('timeMs.TEXT_ENTRY', cells['timeMs.TEXT_ENTRY']), 25);
  const changed = withCell(row, 'timeMs.TEXT_ENTRY', cellFrom('timeMs.TEXT_ENTRY', '12.5', 25000));
  assert.deepEqual(changed, { ...row, timeMs: { ...row.timeMs, TEXT_ENTRY: 12500 } });
  assert.equal(cellFrom('quota.EASY', '', 4), undefined);
  assert.deepEqual(cellFrom('itemIds', 'a、 b,', []), ['a', 'b']);
  for (const x of fields.filter((y) => controlOf(y) === 'rows'))
    for (const r of x.default)
      for (const [c, v] of Object.entries(cellsOf(r)))
        assert.deepEqual(cellFrom(c, cellText(c, v), v), v, `${x.key} ${c}`);
});

test('numbers out of range and text that is no number are refused while typing', () => {
  const n = fields.find(
    (x) => x.kind === 'integer' && x.min === 1 && x.max !== undefined && !/Ms/.test(x.key) && !x.fixed,
  );
  assert.ok(parseNumber(n, '0').problem);
  assert.ok(parseNumber(n, 'abc').problem);
  assert.ok(parseNumber(n, '1.5').problem);
  assert.ok(parseNumber(n, '').problem);
  assert.equal(parseNumber(n, String(n.max)).value, n.max);
});

test('search finds a setting by name, explanation or key', () => {
  const hit = (q) => fields.filter((x) => matches(x, q)).map((x) => x.key);
  assert.ok(hit('email').includes('auth.providers.email'));
  assert.ok(hit('登入 google').includes('auth.providers.google'));
  assert.ok(hit('flags.purch').includes('flags.purchases'));
  assert.deepEqual(hit('完全沒有這種東西'), []);
});

test('only what was edited is sent', () => {
  assert.deepEqual(changesOf({ 'auth.providers.email': true }), [{ key: 'auth.providers.email', value: true }]);
});

/** The Data Studio client on a release that moves one step on each read. */
function studio(steps) {
  const calls = [];
  let i = 0;
  return {
    calls,
    get: async (url) => {
      calls.push(['get', url]);
      const s = steps[Math.min(i++, steps.length - 1)];
      if (s instanceof Error) throw s;
      return { data: { data: s } };
    },
    post: async (url, body) => {
      calls.push(['post', url, body]);
      return { data: { data: { id: 'x1', ...body } } };
    },
    patch: async (url, body) => calls.push(['patch', url, body]),
  };
}
const quick = async () => {};

test('publishing waits for the number, asks for the review and returns the code to type', async () => {
  const api = studio([
    { status: 'draft' },
    { status: 'draft', release_id: 'qm-1' },
    { status: 'in_review' },
    new Error('offline'),
    { status: 'in_review', confirm_phrase: 'AB12CD', review_text: '改了 1 項' },
  ]);
  const r = await createClient(api, quick).review('n');
  assert.equal(r.ok, true);
  assert.equal(r.release.confirm_phrase, 'AB12CD');
  assert.deepEqual(
    api.calls.filter((c) => c[0] !== 'get'),
    [
      ['post', '/items/ka_releases', { status: 'draft', activate: true, notes: 'n' }],
      ['patch', '/items/ka_releases/x1', { status: 'in_review' }],
    ],
  );
});

test('a review sent back to draft is reported with its reason, and leaving the page stops asking', async () => {
  const back = studio([
    { status: 'draft', release_id: 'qm-1' },
    { status: 'draft', release_id: 'qm-1', review_text: '缺圖' },
  ]);
  assert.deepEqual(
    await createClient(back, quick)
      .review('n')
      .then((r) => [r.ok, r.release.review_text]),
    [false, '缺圖'],
  );
  assert.equal(
    await createClient(studio([{ status: 'approved' }]), quick).finished('x1', { alive: () => false }),
    null,
  );
});

test('the typed code is sent as typed (upper case), with the one-time password only when there is one', async () => {
  const api = studio([]);
  await createClient(api).confirm('x1', ' ab12cd ', '');
  await createClient(api).confirm('x1', 'AB12CD', '123456');
  assert.deepEqual(
    api.calls.map((c) => c[2]),
    [
      { release: 'x1', confirm_phrase: 'AB12CD' },
      { release: 'x1', confirm_phrase: 'AB12CD', otp: '123456' },
    ],
  );
  assert.equal(messageOf({ response: { data: { errors: [{ message: '錯' }] } } }), '錯');
});

test('內容管理 never gets stuck on the list that leads to the settings page', () => {
  const after = (last, lists) => {
    let kept = last;
    leaveSettingsList(lists, { getItem: () => kept, setItem: (_, v) => (kept = v) });
    return kept;
  };
  assert.equal(after('ka_config_fields'), 'ka_questions');
  assert.equal(after('ka_config_fields', ['ka_config_fields', 'ka_topics', 'ka_questions']), 'ka_questions');
  // somebody who may not see the questions gets the first list they do see
  assert.equal(after('ka_config_fields', ['ka_config_fields', 'ops_players']), 'ops_players');
  for (const other of ['ka_mail_campaigns', null]) assert.equal(after(other), other);
  leaveSettingsList(undefined, undefined); // no storage: no error
});
