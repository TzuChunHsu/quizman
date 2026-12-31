import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playerOutcomeText, playerReportRow } from './player-reports.js';

const report = {
  reportId: 'r1',
  targetId: 'p1',
  targetType: 'NICKNAME',
  reason: 'OFFENSIVE',
  note: null,
  status: 'OPEN',
  reportedAt: '2026-12-30T00:00:00Z',
  targetName: '壞名字',
  targetGuest: true,
  targetLevel: 3,
  bannedUntil: null,
  reporterName: '阿柯',
  reports: 4,
  reporters: 3,
};

test('a new row keeps the reported name; a refresh only moves the current one', () => {
  const row = playerReportRow(report, true);
  assert.equal(row.reason, 'NICKNAME');
  assert.equal(row.reported_name, '壞名字');
  assert.equal(row.current_name, '壞名字（訪客）・3 級');
  assert.equal(row.total_reports, '共 4 筆，來自 3 位玩家');
  assert.equal('reported_name' in playerReportRow({ ...report, targetName: '玩家AB12C' }, false), false);
});

test('a banned or deleted player is named as such', () => {
  assert.match(playerReportRow({ ...report, bannedUntil: '2999-01-01T00:00:00Z' }, false).current_name, /停權中/);
  assert.equal(playerReportRow({ ...report, targetName: null }, true).reported_name, '（帳號已刪除）');
});

test('the outcome says what was done', () => {
  assert.match(playerOutcomeText({ ok: true, data: { outcome: 'RESET_NAME', nickname: '玩家AB12C' } }), /玩家AB12C/);
  assert.match(playerOutcomeText({ ok: false, status: 503 }), /沒有處理：503/);
});
