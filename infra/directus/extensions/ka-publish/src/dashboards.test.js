import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { economyRows, KPI_COLLECTION, kpiRows, STATUS_TEXT } from './dashboards.js';

const api = {
  generatedAt: '2027-03-10T04:00:00.000Z',
  kpis: [
    {
      id: 'players.registered',
      board: 'players',
      sort: 1,
      label: '已綁定帳號的玩家',
      value: 1234,
      unit: '人',
      status: 'EXACT',
      note: '',
    },
    {
      id: 'players.retention_d7',
      board: 'players',
      sort: 11,
      label: 'D7 留存',
      value: null,
      unit: '%',
      status: 'NO_DATA',
      note: '活躍統計從 2027-03-01 起才完整',
    },
    {
      id: 'gameplay.classic_completion_7d',
      board: 'gameplay',
      sort: 2,
      label: '經典模式完成率',
      value: 62.5,
      unit: '%',
      status: 'EXACT',
      note: '5 / 8 局完成',
    },
    {
      id: 'health.operating_mode',
      board: 'health',
      sort: 6,
      label: '營運模式',
      value: null,
      unit: '',
      status: 'EXACT',
      note: '單人營運',
    },
  ],
  economy: [
    {
      day: '2027-03-09',
      currency: 'gems',
      sourceType: 'MAIL_REWARD',
      sourceLabel: '信件獎勵',
      credited: 20,
      debited: 0,
      entries: 1,
    },
    {
      day: '2027-03-09',
      currency: 'coins',
      sourceType: 'NEW_SOURCE',
      sourceLabel: '',
      credited: 0,
      debited: 30,
      entries: 2,
    },
  ],
};

test('maps every figure with its board, readable value and status, and keeps missing values empty', () => {
  const rows = kpiRows(api, 'S');
  assert.equal(rows.length, 4);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(
    [by['players.registered'].display, by['players.registered'].status, by['players.registered'].board_label],
    ['1,234 人', STATUS_TEXT.EXACT, '玩家與留存'],
  );
  assert.equal(by['players.retention_d7'].value, null);
  assert.equal(by['players.retention_d7'].display, '—');
  assert.equal(by['players.retention_d7'].status, '無資料');
  assert.equal(by['gameplay.classic_completion_7d'].display, '62.5%');
  assert.equal(by['health.operating_mode'].display, '—');
  assert.ok(rows.every((r) => r.synced_at === 'S'));
});

test('refuses a board or status it does not know instead of mislabelling it', () => {
  assert.throws(() => kpiRows({ kpis: [{ ...api.kpis[0], status: 'GUESS' }] }, 'S'), /unknown status/);
  assert.throws(() => kpiRows({ kpis: [{ ...api.kpis[0], board: 'sales' }] }, 'S'), /unknown board/);
});

test('economy rows carry the net change and a stable id, and an unlabelled source shows its code', () => {
  const rows = economyRows(api, 'S');
  assert.deepEqual(
    rows.map((r) => [r.id, r.currency_label, r.source_label, r.net]),
    [
      ['2027-03-09|gems|MAIL_REWARD', '汪鑽', '信件獎勵', 20],
      ['2027-03-09|coins|NEW_SOURCE', '金幣', 'NEW_SOURCE', -30],
    ],
  );
  assert.throws(() => economyRows({ economy: [{ ...api.economy[0], currency: 'usd' }] }, 'S'), /unknown currency/);
});

test('an empty answer gives no rows', () => {
  assert.deepEqual(kpiRows({}, 'S'), []);
  assert.deepEqual(economyRows({ economy: [] }, 'S'), []);
});

// ------------------------------------------------------------------------------------------------ panel definitions
const schema = (n) => JSON.parse(readFileSync(new URL(`../../../schema/${n}`, import.meta.url), 'utf8'));

test('every dashboard panel reads a collection and fields that exist (no empty panels)', () => {
  const fields = Object.fromEntries(
    schema('collections.json').map((c) => [c.collection, new Set((c.fields ?? []).map((f) => f.field))]),
  );
  const filterFields = (f) =>
    !f || typeof f !== 'object'
      ? []
      : Object.entries(f).flatMap(([k, v]) => (k.startsWith('_') ? [].concat(v).flatMap(filterFields) : [k]));
  const problems = [];
  for (const d of schema('dashboards.json').dashboards)
    for (const p of d.panels) {
      const o = p.options ?? {};
      if (p.type === 'label') continue;
      const have = fields[o.collection];
      if (!have) {
        problems.push(`${d.name} / ${p.name}: no collection ${o.collection}`);
        continue;
      }
      const used = [
        o.field,
        o.valueField,
        o.dateField,
        o.sortField,
        o.xAxis,
        o.yAxis,
        ...filterFields(o.filter),
        ...[...(o.displayTemplate ?? '').matchAll(/{{\s*([a-z_]+)\s*}}/g)].map((m) => m[1]),
      ].filter(Boolean);
      for (const f of used) if (!have.has(f)) problems.push(`${d.name} / ${p.name}: no field ${o.collection}.${f}`);
    }
  assert.deepEqual(problems, []);
});

test('the four operator dashboards exist and every figure they pin is one the API sends', () => {
  const boards = schema('dashboards.json').dashboards;
  for (const name of Object.values({
    players: '玩家與留存',
    gameplay: '玩法與內容',
    economy: '經濟與營運活動',
    health: '系統健康',
  }))
    assert.ok(
      boards.some((b) => b.name === name),
      name,
    );
  const api = readFileSync(new URL('../../../../../services/api/src/services/dashboards.ts', import.meta.url), 'utf8');
  const pinned = boards
    .flatMap((b) => b.panels)
    .filter((p) => p.options?.collection === KPI_COLLECTION && p.type === 'metric')
    .map((p) => p.options.filter._and[0].id._eq);
  assert.ok(pinned.length >= 16);
  for (const id of pinned) {
    const literal = api.includes(`'${id}'`);
    const m = /^economy\.(coins|gems|credits)\.(credited|debited)_30d$/.exec(id);
    const templated =
      m && api.includes('`economy.${cur}.credited_30d`') && api.includes('`economy.${cur}.debited_30d`');
    const retention = /^players\.retention_d(1|7|30)$/.test(id) && api.includes('`players.retention_d${n}`');
    assert.ok(literal || templated || retention, `the API never sends ${id}`);
  }
});
