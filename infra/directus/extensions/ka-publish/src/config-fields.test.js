import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  fieldRows,
  fillRow,
  inactiveChanges,
  planFieldSave,
  rangeText,
  setOverride,
  storedPayload,
  valueFromPayload,
} from './config-fields.js';

const file = JSON.parse(readFileSync(new URL('../../../schema/config-fields.json', import.meta.url), 'utf8'));
const byKey = new Map(file.fields.map((f) => [f.key, f]));
const pick = (pred) => file.fields.find(pred);
const int = pick((f) => f.kind === 'integer' && f.min !== undefined && f.max !== undefined && !f.fixed && !f.inactive);
const bool = pick((f) => f.kind === 'boolean' && !f.inactive);
const json = pick((f) => f.kind === 'json' && !f.fixed && !f.inactive);
const fixed = byKey.get('credits.entryCost.RANKED');

test('the generated file has one row per key with readable ranges', () => {
  const rows = fieldRows(file);
  assert.equal(rows.length, file.fields.length);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
  assert.match(rangeText(int), /^整數 \d+～\d+$/);
  assert.equal(rows.find((r) => r.key === fixed.key).kind, 'fixed');
  for (const r of rows) assert.ok(!('value_integer' in r), 'metadata rows never carry a value');
});

test('the shop and top-up switches carry plain help for the operator, and only they say what they are', () => {
  const rows = new Map(fieldRows(file).map((r) => [r.key, r]));
  const shop = rows.get('flags.purchases');
  const topUps = rows.get('shop.iap.enabled');
  assert.match(shop.help_text, /商城總開關/);
  assert.match(topUps.help_text, /真錢儲值開關/);
  assert.match(topUps.help_text, /造型館/);
  assert.equal(topUps.kind, 'boolean');
  // money switches are owner-only with two approvals
  for (const r of [shop, topUps]) assert.equal(r.high_risk, true);
  // a key without help gets an empty column, never a made-up text
  assert.equal(rows.get(int.key).help_text ?? null, int.help ?? null);
  // nothing in the editor lets an operator touch Apple verification material. The one exact exception is the
  // display-only switch that shows or hides the Sign in with Apple button (ADR 0035): it must stay a boolean.
  const appleButton = rows.get('auth.providers.apple');
  assert.equal(appleButton.kind, 'boolean');
  for (const k of rows.keys()) {
    if (k === 'auth.providers.apple') continue;
    assert.doesNotMatch(k, /apple|cert|anchor|privateKey|signature|selftest/i);
  }
});

test('reads fill only the typed input of the row kind, from the override or the default', () => {
  const row = { key: int.key, current_text: null, use_default: null, value_integer: 1, value_text: 'x' };
  const unset = fillRow(row, int, new Map());
  assert.deepEqual([unset.value_integer, unset.value_text, unset.use_default], [int.default, null, true]);
  assert.equal(unset.current_text, '（使用預設）');
  const groups = new Map([[int.group, setOverride({}, int.key, int.max)]]);
  const set = fillRow(row, int, groups);
  assert.deepEqual([set.value_integer, set.current_text, set.use_default], [int.max, String(int.max), false]);
  // fields the reader did not select stay absent
  assert.ok(!('value_json' in fillRow({ key: int.key }, int, groups)));
});

test('a save checks type, bounds and choices before the server does', () => {
  assert.equal(valueFromPayload(int, { value_integer: int.max }).value, int.max);
  assert.match(valueFromPayload(int, { value_integer: int.max + 1 }).problem, /不能大於/);
  assert.match(valueFromPayload(int, { value_integer: 1.5 }).problem, /整數/);
  assert.match(valueFromPayload(int, { value_text: '3' }).problem, /只能用/);
  assert.match(valueFromPayload(int, { value_integer: null }).problem, /不能空白/);
  assert.equal(valueFromPayload(bool, { value_boolean: false }).value, false);
  assert.deepEqual(valueFromPayload(json, { value_json: '[1,2]' }).value, [1, 2]);
  assert.match(valueFromPayload(json, { value_json: '[1,' }).problem, /JSON/);
  assert.match(valueFromPayload(fixed, { value_json: 5 }).problem, /固定值/);
  assert.equal(valueFromPayload(int, { use_default: true }).value, undefined);
  assert.equal(valueFromPayload(int, { change_reason: 'x' }), null);
});

test('a save plans one override per group, needs a reason and never stores values on the row', () => {
  const existing = new Map([[int.group, { keep: 1 }]]);
  assert.match(planFieldSave([int.key], { value_integer: int.min }, byKey, existing).problem, /修改原因/);
  const plan = planFieldSave([int.key], { value_integer: int.min, change_reason: ' 測試 ' }, byKey, existing);
  assert.equal(plan.reason, '測試');
  const path = int.key.split('.').slice(1);
  let o = plan.groups.get(int.group);
  assert.equal(o.keep, 1);
  for (const p of path) o = o[p];
  assert.equal(o, int.min);
  const back = planFieldSave(
    [int.key],
    { use_default: true, change_reason: 'r' },
    byKey,
    new Map([[int.group, plan.groups.get(int.group)]]),
  );
  assert.deepEqual(back.groups.get(int.group), { keep: 1 });
  // a reason alone changes no value
  assert.equal(planFieldSave([int.key], { change_reason: 'r' }, byKey, existing).groups.size, 0);
  assert.deepEqual(storedPayload({ value_integer: 3, use_default: false, change_reason: 'r' }), { change_reason: 'r' });
});

test('a key the game does not read yet is shown locked with its issue, never offered as a control', () => {
  const inactive = file.fields.filter((f) => f.inactive);
  assert.ok(inactive.length > 0);
  for (const f of inactive) {
    const row = fieldRows({ fields: [f] })[0];
    assert.equal(row.kind, 'fixed');
    assert.match(row.range_text, new RegExp(f.inactive));
    const v = valueFromPayload(f, { [`value_${f.kind === 'enum' ? 'choice' : f.kind}`]: f.default });
    assert.match(v.problem, /沒有接上遊戲/);
  }
  // every editable key is one the game reads
  const editable = file.fields.filter((f) => !f.fixed && !f.inactive);
  assert.ok(editable.every((f) => !inactive.some((x) => x.key === f.key)));
});

test('a raw override save may not change a key the game does not read, but may keep one already stored', () => {
  const key = file.fields.find((f) => f.inactive).key;
  const [group, ...rest] = key.split('.');
  const set = (v) => setOverride({}, key, v);
  const other = file.fields.find((f) => f.group === group && !f.inactive && !f.fixed);
  assert.match(inactiveChanges(byKey, group, {}, set(1))[0], new RegExp(key));
  assert.deepEqual(inactiveChanges(byKey, group, set(1), set(1)), []);
  assert.deepEqual(inactiveChanges(byKey, group, {}, setOverride({}, other.key, other.default)), []);
  assert.ok(rest.length > 0);
});

test('the owner can switch to LevelPlay or pause new views without replacing placement limits', () => {
  const key = 'shop.ads.provider';
  const rows = new Map(fieldRows(file).map((r) => [r.key, r]));
  assert.equal(rows.get(key).high_risk, true);
  assert.match(rows.get(key).range_text, /levelplay/);
  assert.match(rows.get('flags.rewardedAds').help_text, /待領獎勵/);
  assert.equal(rows.has('shop.clubPass.adFreeTicketsPerDay'), false);
  assert.equal(rows.get('shop.clubPass.dailyGems').default_text, '30');
  assert.equal(rows.get('shop.clubPass.dailyCoins').default_text, '100');
  assert.equal(rows.get('shop.clubPass.sparksCapBonus').default_text, '5');
  const placements = { shopFreeCoins: { perDay: 2 } };
  const existing = new Map([['shop', { ads: { placements, provider: 'admob' } }]]);
  const update = (value_choice) =>
    planFieldSave([key], { value_choice, change_reason: 'Release check' }, byKey, existing);
  for (const provider of ['levelplay', 'none']) {
    const plan = update(provider);
    assert.deepEqual(plan.groups.get('shop').ads, { placements, provider });
    existing.set('shop', plan.groups.get('shop'));
  }
  assert.ok(update('unsupported').problem);
});
