import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normaliseStaffId, STAFF_NOT_FOUND, unlinkedMessage } from './staff-link.js';

test('a staff link is a UUID: names and key prefixes get a message that says what belongs there', () => {
  assert.deepEqual(normaliseStaffId(' 3F2A9C1E-5B7D-4E21-9A0C-6D8E2F4B1A73 '), {
    value: '3f2a9c1e-5b7d-4e21-9a0c-6d8e2f4b1a73',
    problem: null,
  });
  for (const empty of [null, undefined, '', '   '])
    assert.deepEqual(normaliseStaffId(empty), { value: null, problem: null });
  for (const wrong of ['dots', 'muse-', 'codegistudio@gmail.com', '3f2a9c1e5b7d4e219a0c6d8e2f4b1a73']) {
    const r = normaliseStaffId(wrong);
    assert.equal(r.value, null);
    assert.match(r.problem, /員工編號格式不對/);
    assert.match(r.problem, /ops\.staff/);
  }
});

test('the messages tell the Owner where the id comes from', () => {
  assert.match(unlinkedMessage('上傳素材'), /不能上傳素材/);
  assert.match(unlinkedMessage('上傳素材'), /INSERT INTO ops\.staff/);
  assert.match(STAFF_NOT_FOUND, /找不到這個員工編號/);
});
