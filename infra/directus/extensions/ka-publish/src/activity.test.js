import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityRows, ESTIMATED, EXACT, LATEST_ID } from './activity.js';

const api = {
  generatedAt: '2027-02-04T04:00:00.000Z',
  rows: [
    {
      day: '2027-02-04',
      dau: 10,
      dauGuests: 3,
      wau: 20,
      mau: 40,
      mauGuests: 9,
      dauExact: true,
      wauExact: true,
      mauExact: false,
      trackedFrom: '2027-01-10',
    },
    {
      day: '2027-02-03',
      dau: 8,
      dauGuests: 2,
      wau: 18,
      mau: 38,
      mauGuests: 8,
      dauExact: true,
      wauExact: true,
      mauExact: false,
      trackedFrom: '2027-01-10',
    },
  ],
};

test('maps each day and marks a figure whose window was not fully tracked as an estimate', () => {
  const rows = activityRows(api, 'S');
  const day = rows.find((r) => r.id === '2027-02-04');
  assert.deepEqual(
    [day.dau_registered, day.mau_registered, day.dau_status, day.wau_status, day.mau_status],
    [7, 31, EXACT, EXACT, ESTIMATED],
  );
  assert.equal(day.synced_at, 'S');
});

test('adds a LATEST copy of the newest day for the metric panels', () => {
  const rows = activityRows(api, 'S');
  const latest = rows.find((r) => r.id === LATEST_ID);
  assert.equal(latest.day, '2027-02-04');
  assert.equal(rows.length, 3);
});

test('anything other than an explicit true is never shown as exact', () => {
  const [row] = activityRows({ rows: [{ ...api.rows[0], dauExact: undefined, mauExact: 'true' }] }, 'S');
  assert.equal(row.dau_status, ESTIMATED);
  assert.equal(row.mau_status, ESTIMATED);
});

test('no rows (migration not applied yet) gives no rows and no LATEST', () => {
  assert.deepEqual(activityRows({ rows: [] }, 'S'), []);
  assert.deepEqual(activityRows(undefined, 'S'), []);
});
