import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanPushPayload,
  minuteOf,
  pushRefusalText,
  pushRowStamp,
  pushRuleFromRow,
  pushSettingsFromRow,
  pushSettingsReport,
  pushTestText,
} from './push.js';

const row = {
  id: 'r1',
  kind: 'DAILY',
  enabled: true,
  title: '任務在等你',
  body: '今天的寶箱還沒開',
  screen: 'MISSIONS',
  send_time: '19:30:00',
  weekdays: ['5', '1'],
  idle_min: 1,
};

test('a daily row becomes the rule the API takes', () => {
  assert.deepEqual(pushRuleFromRow(row), {
    pushId: 'r1',
    kind: 'DAILY',
    enabled: true,
    title: '任務在等你',
    body: '今天的寶箱還沒開',
    screen: 'MISSIONS',
    audience: 'ALL',
    platform: null,
    idleMin: 1,
    idleMax: null,
    sendMinute: 1170,
    weekdays: [1, 5],
    daysBefore: [],
    sendAt: null,
    startsAt: null,
    endsAt: null,
    priority: 50,
  });
});

test('fields of another kind are never sent, so a changed kind leaves nothing behind', () => {
  const invite = pushRuleFromRow({ ...row, kind: 'FRIEND_INVITE', days_before: [3], idle_max: 9 });
  assert.equal(invite.sendMinute, null);
  assert.equal(invite.screen, null);
  assert.deepEqual([invite.idleMin, invite.idleMax, invite.daysBefore.length], [0, null, 0]);
  const custom = pushRuleFromRow({ ...row, kind: 'CUSTOM', send_at: '2027-01-02T04:00:00Z' });
  assert.equal(custom.sendAt, '2027-01-02T04:00:00.000Z');
  assert.equal(custom.sendMinute, null);
  assert.deepEqual(pushRuleFromRow({ ...row, kind: 'SEASON_END', days_before: '["3","1"]' }).daysBefore, [1, 3]);
});

test('settings fall back to one a day and quiet nights', () => {
  assert.deepEqual(pushSettingsFromRow({}), {
    enabled: false,
    dailyCap: 1,
    invitesCapped: true,
    quietFrom: 1320,
    quietTo: 540,
  });
  assert.equal(minuteOf('7:05'), 425);
  assert.equal(minuteOf('25:00'), null);
});

test('an editor cannot write the numbers', () => {
  assert.deepEqual(cleanPushPayload({ title: 'x', api_state: '啟用中', api_report: '送出 9' }), { title: 'x' });
});

test('a refusal says what to change', () => {
  assert.match(pushRefusalText({ details: { reason: 'QUIET_HOURS' } }), /勿擾時段/);
  assert.match(
    pushRefusalText({ details: { issues: [{ path: 'rule.body', message: 'unknown word {friend}' }] } }),
    /\{friend\}/,
  );
  assert.match(pushRefusalText({ details: { issues: [{ path: 'rule.sendMinute', message: 'x' }] } }), /每天幾點送/);
  assert.match(pushRefusalText({ code: 'FEATURE_UNAVAILABLE' }), /0073/);
  assert.match(pushRefusalText(undefined), /沒有回應/);
});

test('the read-only lines tell a switched-off row from a switched-off system', () => {
  const rule = { sent: 200, opened: 50, failed: 3, reach: 41, nextAt: '2027-01-02T11:00:00Z' };
  const on = pushRowStamp(rule, row, { enabled: true });
  assert.equal(on.api_state, '啟用中');
  assert.match(on.api_next, /19:00/);
  assert.equal(on.api_report, '送出 200・打開 50（25%）・失敗 3・目前符合條件 41 人');
  assert.equal(pushRowStamp({ ...rule, nextAt: null }, row, { enabled: false }).api_state, '總開關關閉');
  assert.equal(pushRowStamp(rule, { ...row, enabled: false }, { enabled: true }).api_next, '—');
  assert.match(
    pushSettingsReport({ totals: { players: 9, phones: 10, ios: 6, today: 0, opened: 0 } }),
    /iPhone 6 支、Android 4 支/,
  );
});

test('a test send reports what happened', () => {
  assert.match(pushTestText({ ok: true, data: { outcome: 'SENT', phones: 1 } }, 'ABCD-2345'), /1 支手機/);
  assert.match(pushTestText({ ok: true, data: { outcome: 'FAILED', error: 'InvalidCredentials' } }, 'A'), /金鑰/);
  assert.match(pushTestText({ ok: false, error: { code: 'FEATURE_UNAVAILABLE' } }, 'A'), /沒有寄出/);
});
