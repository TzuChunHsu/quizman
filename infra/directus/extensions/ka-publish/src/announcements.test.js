import assert from 'node:assert/strict';
import { test } from 'node:test';
import { announcementProblems, audienceSummary } from './announcements.js';
import { announcementEntry } from './manifest.js';

test('a V1 row has no problems and keeps its V1 manifest entry', () => {
  const row = { id: 'a', title: 't', body: 'b', status: 'approved', category: 'NOTICE', audience: 'ALL', priority: 0 };
  assert.deepEqual(announcementProblems(row), []);
  assert.deepEqual(announcementEntry(() => undefined)(row), { announcementId: 'a', title: 't', body: 'b' });
});

test('V2 fields reach the manifest, with the picture only when it is approved media', () => {
  const entry = announcementEntry((id) => (id === 'm1' ? 'mv-1' : undefined));
  const row = {
    id: 'a',
    title: 't',
    body: 'b',
    category: 'EVENT',
    priority: 20,
    pinned: true,
    urgent: true,
    ends_at: '2027-01-01T00:00:00Z',
    audience: 'GUESTS',
    platforms: ['ios'],
    min_app_version: '1.2.0',
    max_app_version: '1.3.9',
    action_screen: 'TOPICS',
    image: 'm1',
  };
  assert.deepEqual(entry(row), {
    announcementId: 'a',
    title: 't',
    body: 'b',
    endsAt: '2027-01-01T00:00:00.000Z',
    category: 'EVENT',
    priority: 20,
    pinned: true,
    urgent: true,
    audience: 'GUESTS',
    platforms: ['ios'],
    minAppVersion: '1.2.0',
    maxAppVersion: '1.3.9',
    actionScreen: 'TOPICS',
    mediaVersionId: 'mv-1',
  });
  assert.equal(entry({ ...row, image: 'unapproved' }).mediaVersionId, undefined);
});

test('refuses what the release would refuse, in zh-TW', () => {
  const p = (extra) => announcementProblems({ title: 't', body: 'b', ...extra });
  assert.match(p({ urgent: true }).join(), /緊急公告必須設定結束時間/);
  assert.match(p({ link_url: 'https://x.test', action_screen: 'SHOP' }).join(), /只能選一個/);
  assert.match(p({ link_url: 'http://x.test' }).join(), /https/);
  assert.match(p({ min_app_version: '1.4' }).join(), /格式/);
  assert.match(p({ min_app_version: '2.0.0', max_app_version: '1.10.0' }).join(), /不能高於/);
  assert.deepEqual(p({ min_app_version: '1.9.0', max_app_version: '1.10.0' }), []);
  assert.match(p({ platforms: ['web'] }).join(), /平台/);
  assert.match(p({ action_screen: 'PURCHASE' }).join(), /允許清單/);
  assert.match(p({ priority: 101 }).join(), /0–100/);
  assert.match(p({ starts_at: '2027-01-02', ends_at: '2027-01-01' }).join(), /晚於/);
});

test('summarises who will see a notice', () => {
  assert.equal(audienceSummary({}), '所有玩家（含訪客）・所有平台・所有版本');
  assert.equal(
    audienceSummary({ audience: 'REGISTERED', platforms: ['ios'], max_app_version: '1.3.9' }),
    '已綁定帳號的玩家・iOS・App 1.3.9 以下',
  );
});
