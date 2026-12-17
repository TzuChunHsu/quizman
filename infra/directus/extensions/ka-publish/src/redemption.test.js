import test from 'node:test';
import assert from 'node:assert/strict';
import {
  codesCsv,
  draftFromRow,
  mountRedemption,
  redeemReportSummary,
  refusalText,
  splitPayload,
} from './redemption.js';
import { signRequest } from './manifest.js';

const USER = '00000000-0000-4000-8000-000000000001';
const STAFF = '00000000-0000-4000-8000-000000000002';
const CAMPAIGN = '00000000-0000-4000-8000-000000000003';
const BATCH = '00000000-0000-4000-8000-000000000004';
const BASE = '/quizman/redeem/campaigns';
const env = {
  KA_API_URL: 'https://api.example.test/',
  KA_PUBLISH_SIGNING_SECRET: 'test-credential',
  PUBLIC_URL: 'https://cms.example.test',
};

test('the typed public code is taken out of the payload, with every api_* field', () => {
  const { clean, publicCode } = splitPayload({
    title: '新年',
    public_code: 'NEWYEAR2027',
    api_status: 'ACTIVE',
    api_revision: 9,
    api_stats: {},
    api_result: {},
  });
  assert.deepEqual(clean, { title: '新年' });
  assert.equal(publicCode, 'NEWYEAR2027');
  assert.equal(splitPayload({ title: 'x' }).publicCode, undefined);
});

test('the draft sent to the API maps every editor field and adds the code only when typed', () => {
  const row = {
    id: CAMPAIGN,
    code_type: 'PUBLIC',
    purpose: 'NEW_PLAYER',
    title: '新手禮',
    description: null,
    coins: '100',
    credits: null,
    starts_at: '2027-01-01T00:00:00+08:00',
    ends_at: null,
    total_limit: '',
    per_player_limit: null,
    new_player_max_age_days: 7,
    min_account_age_hours: 1,
    budget_coins: 10000,
    budget_credits: null,
  };
  assert.deepEqual(draftFromRow(row, STAFF, 'HELLO2027'), {
    campaignId: CAMPAIGN,
    codeType: 'PUBLIC',
    purpose: 'NEW_PLAYER',
    title: '新手禮',
    description: '',
    coins: 100,
    credits: 0,
    startsAt: '2026-12-31T16:00:00.000Z',
    endsAt: null,
    totalLimit: null,
    perPlayerLimit: 1,
    newPlayerMaxAgeDays: 7,
    minAccountAgeHours: 1,
    budgetCoins: 10000,
    budgetCredits: 0,
    editedBy: STAFF,
    publicCode: 'HELLO2027',
  });
  assert.equal('publicCode' in draftFromRow(row, STAFF, ''), false);
  assert.equal('publicCode' in draftFromRow(row, STAFF, undefined), false);
});

test('refusals explain the API reason without repeating anything typed', () => {
  assert.match(refusalText({ message: 'another campaign already uses this code' }), /another campaign/);
  assert.match(refusalText(undefined), /沒有存檔/);
});

test('the CSV holds only well-formed codes under a header', () => {
  assert.equal(codesCsv({ codes: ['ABCDEFGH23', 'bad code', 'XYZ23456AB'] }), 'code\r\nABCDEFGH23\r\nXYZ23456AB\r\n');
  assert.equal(codesCsv(null), 'code\r\n');
});

function mount(upstream, staff = { status: 'active', ka_staff_id: STAFF }) {
  const calls = [];
  const routes = new Map();
  mountRedemption(
    { post: (path, handler) => routes.set(path, handler) },
    {
      env,
      readStaff: async () => staff,
      now: () => 1234,
      request: async (...args) => {
        calls.push(args);
        return upstream(...args);
      },
    },
  );
  async function send(route, { body, params = {}, anonymous, origin } = {}) {
    const state = { status: 200, headers: {}, json: null, sent: null };
    const res = {
      set: (n, v) => (state.headers[n] = v),
      status: (s) => {
        state.status = s;
        return res;
      },
      json: (j) => (state.json = j),
      send: (b) => (state.sent = b),
    };
    await routes.get(route)(
      {
        accountability: anonymous ? null : { user: USER },
        get: () => origin,
        params: { campaignId: CAMPAIGN, ...params },
        body,
      },
      res,
    );
    assert.equal(state.headers['Cache-Control'], 'private, no-store');
    return state;
  }
  return { send, calls };
}

const ok = (data) => async () => new Response(JSON.stringify({ data }), { status: 200 });

test('a batch streams its codes once as a CSV download, signed with the linked staff id', async () => {
  const m = mount(ok({ campaignId: CAMPAIGN, batchId: BATCH, count: 2, codes: ['ABCDEFGH23', 'ZZZZ2345XY'] }));
  const r = await m.send(`${BASE}/:campaignId/codes`, { body: { count: 2 } });
  assert.equal(r.status, 200);
  assert.equal(r.sent, 'code\r\nABCDEFGH23\r\nZZZZ2345XY\r\n');
  assert.match(r.headers['Content-Disposition'], new RegExp(`redeem-${BATCH}\\.csv`));
  const [url, init] = m.calls[0];
  const path = `/internal/redeem/campaigns/${CAMPAIGN}/codes`;
  assert.equal(url, `https://api.example.test${path}`);
  assert.equal(init.body, JSON.stringify({ count: 2, requestedBy: STAFF }));
  assert.equal(init.headers['X-KA-Signature'], signRequest('test-credential', 'POST', path, init.body, 1234));
});

test('batches are refused before the API without sign-in, a linked staff account, the CMS origin or a sane count', async () => {
  const m = mount(ok({}));
  assert.equal((await m.send(`${BASE}/:campaignId/codes`, { body: { count: 1 }, anonymous: true })).status, 401);
  assert.equal((await m.send(`${BASE}/:campaignId/codes`, { body: { count: 0 } })).status, 400);
  assert.equal((await m.send(`${BASE}/:campaignId/codes`, { body: { count: 10_001 } })).status, 400);
  assert.equal(
    (await m.send(`${BASE}/:campaignId/codes`, { body: { count: 1 }, origin: 'https://evil.example' })).status,
    403,
  );
  assert.equal(
    (await m.send(`${BASE}/:campaignId/codes`, { body: { count: 1 }, params: { campaignId: 'x' } })).status,
    400,
  );
  assert.equal(m.calls.length, 0);
  const unlinked = mount(ok({}), { status: 'active', ka_staff_id: null });
  assert.equal((await unlinked.send(`${BASE}/:campaignId/codes`, { body: { count: 1 } })).status, 403);
  assert.equal(unlinked.calls.length, 0);
});

test('the API decides the role: its refusal is passed on and no CSV is produced', async () => {
  const m = mount(
    async () =>
      new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'OPS or OWNER only' } }), { status: 403 }),
  );
  const r = await m.send(`${BASE}/:campaignId/codes`, { body: { count: 1 } });
  assert.equal(r.status, 403);
  assert.equal(r.sent, null);
  const lost = mount(async () => {
    throw new Error('socket hang up');
  });
  const r2 = await lost.send(`${BASE}/:campaignId/codes`, { body: { count: 1 } });
  assert.equal(r2.status, 503);
  assert.match(r2.json.errors[0].message, /stats/);
});

test('disable a batch and read stats through the signed API', async () => {
  const m = mount(ok({ disabled: 3 }));
  const r = await m.send(`${BASE}/:campaignId/batches/:batchId/disable`, { params: { batchId: BATCH }, body: {} });
  assert.deepEqual(r.json, { data: { disabled: 3 } });
  assert.equal(m.calls[0][1].body, JSON.stringify({ requestedBy: STAFF }));
  assert.equal(
    (await m.send(`${BASE}/:campaignId/batches/:batchId/disable`, { params: { batchId: 'no' }, body: {} })).status,
    400,
  );
  const s = await m.send(`${BASE}/:campaignId/stats`, { body: {} });
  assert.equal(s.status, 200);
  assert.equal(m.calls.at(-1)[1].method, 'GET');
});

test('redeemReportSummary: usage, pace, budgets and a lockout warning in one line', () => {
  const line = redeemReportSummary({
    codeType: 'GENERATED',
    codes: 500,
    disabledCodes: 100,
    redeemed: 42,
    players: 40,
    totalLimit: null,
    lastHour: 7,
    coinsIssued: 2100,
    coinsLeft: 7900,
    creditsIssued: 0,
    creditsLeft: 0,
    lockedPlayers24h: 3,
  });
  assert.equal(
    line,
    '已兌換 42 次（40 人）・最近一小時 7 次・已發 2100 金幣／0 靈感・金幣預算剩 7900・代碼 500 組（停用 100）・' +
      '注意：24 小時內 3 位玩家因猜錯太多次被暫時鎖定（全部活動合計）',
  );
  assert.equal(
    redeemReportSummary({
      codeType: 'PUBLIC',
      redeemed: 0,
      players: 0,
      totalLimit: 100,
      lastHour: 0,
      lockedPlayers24h: 0,
    }),
    '已兌換 0 次（0 人）／上限 100・最近一小時 0 次',
  );
  assert.equal(redeemReportSummary(null), '');
});

test('splitPayload drops the API-written report line too', () => {
  const { clean } = splitPayload({ title: 't', api_report: 'forged', api_status: 'ACTIVE' });
  assert.deepEqual(clean, { title: 't' });
});

test('V8 gems: sent only when used, and reported with what is left of their budget', () => {
  const base = { id: CAMPAIGN, code_type: 'PUBLIC', purpose: 'EVENT', title: 't', coins: 10, budget_coins: 100 };
  const plain = draftFromRow(base, STAFF, undefined);
  assert.equal('gems' in plain, false);
  assert.equal('budgetGems' in plain, false);
  const d = draftFromRow({ ...base, gems: '5', budget_gems: '500' }, STAFF, undefined);
  assert.equal(d.gems, 5);
  assert.equal(d.budgetGems, 500);
  assert.match(redeemReportSummary({ gemsIssued: 25, gemsLeft: 475 }), /已發 25 汪鑽・汪鑽預算剩 475/);
  assert.doesNotMatch(redeemReportSummary({ gemsIssued: 0, gemsLeft: 0 }), /汪鑽/);
});
