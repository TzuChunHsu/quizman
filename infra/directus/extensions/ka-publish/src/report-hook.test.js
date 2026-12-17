import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import mount from './index.js';
import { signRequest } from './manifest.js';

const env = { KA_API_URL: 'https://report-fixture.invalid', KA_PUBLISH_SIGNING_SECRET: 'fixture-signing-key' };
const topic = '00000000-0000-4000-8000-000000000001';
const oldFiles = { topics_csv: 'old-topics', trend_csv: 'old-trend', questions_csv: 'old-questions' };
const reportData = {
  rows: [
    {
      topicId: null,
      answerMode: 'ALL',
      difficulty: 'ALL',
      players: 1,
      started: 2,
      completed: 1,
      passRate: { rate: 1 },
      threeStarRate: { rate: null },
      accuracy: { rate: 0.75 },
    },
  ],
};
const csv = (body = 'players,started\n1,2\n') =>
  new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });

function fixture(t, { selected = null, respond, failUpload = false } = {}) {
  const row = {
    id: 'report-1',
    status: 'DONE',
    from_day: '2026-12-01',
    to_day: '2026-12-31',
    topic: selected,
    ...oldFiles,
    generated_at: '2026-01-01',
    summary: { players: 99 },
  };
  const actions = new Map();
  const uploads = [];
  const requests = [];
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, env.KA_API_URL);
    assert.equal(
      init.headers['X-KA-Signature'],
      signRequest(
        env.KA_PUBLISH_SIGNING_SECRET,
        'GET',
        url.pathname + url.search,
        '',
        Number(init.headers['X-KA-Timestamp']),
      ),
    );
    requests.push(url);
    return (
      (await respond?.(url)) ?? (url.searchParams.get('format') === 'csv' ? csv() : Response.json({ data: reportData }))
    );
  });
  mount(
    { action: (event, handler) => actions.set(event, handler), filter() {}, init() {}, schedule() {} },
    {
      env,
      getSchema: async () => ({}),
      logger: { warn() {} },
      services: {
        ItemsService: class {
          constructor(collection) {
            assert.equal(collection, 'ana_reports');
          }
          async readOne(key) {
            assert.equal(key, row.id);
            return structuredClone(row);
          }
          async updateOne(key, values, options) {
            assert.equal(key, row.id);
            assert.deepEqual(options, { emitEvents: false });
            writes.push(structuredClone(values));
            Object.assign(row, values);
          }
        },
        FilesService: class {
          async uploadOne(input, meta) {
            const chunks = [];
            for await (const chunk of input) chunks.push(chunk);
            uploads.push({ meta, body: Buffer.concat(chunks).toString('utf8') });
            if (failUpload && uploads.length === 2) throw new Error('storage credentials must never appear');
            return 'new-file-' + uploads.length;
          }
        },
      },
    },
  );
  return {
    row,
    uploads,
    requests,
    writes,
    run: () => actions.get('ana_reports.items.create')({ key: row.id }),
    edit: (patch) => {
      Object.assign(row, patch);
      return actions.get('ana_reports.items.update')({ keys: [row.id] });
    },
  };
}

test('a requested per-question CSV failure marks ERROR and stages no files or stale references', async (t) => {
  const f = fixture(t, {
    selected: topic,
    respond: (url) =>
      url.pathname.endsWith('/questions') ? new Response('sensitive upstream body', { status: 503 }) : undefined,
  });
  await f.run();
  assert.equal(f.row.status, 'ERROR');
  assert.match(f.row.error, /Questions CSV.*503/);
  assert.doesNotMatch(f.row.error, /sensitive/);
  assert.deepEqual(f.uploads, []);
  assert.deepEqual(
    [f.row.topics_csv, f.row.trend_csv, f.row.questions_csv, f.row.summary, f.row.generated_at],
    [null, null, null, null, null],
  );
  assert.deepEqual(
    f.writes.map((w) => w.status),
    ['PENDING', 'ERROR'],
  );
});

test('a transport rejection or successful non-CSV response cannot leave a report pending or done', async (t) => {
  for (const invalid of ['network', 'content-type']) {
    await t.test(invalid, async (t) => {
      const f = fixture(t, {
        respond: (url) => {
          if (!url.pathname.endsWith('/trend')) return undefined;
          if (invalid === 'network') throw new Error('private transport diagnostics');
          return Response.json({ error: 'not a CSV' });
        },
      });
      await f.run();
      assert.equal(f.row.status, 'ERROR');
      assert.match(f.row.error, /Trend CSV/);
      assert.doesNotMatch(f.row.error, /private/);
      assert.deepEqual(f.uploads, []);
    });
  }
});

test('a report without a selected topic exports the expected files and does not request question CSV', async (t) => {
  const f = fixture(t);
  await f.run();
  assert.equal(f.row.status, 'DONE');
  assert.equal(f.row.error, null);
  assert.equal(f.row.topics_csv, 'new-file-1');
  assert.equal(f.row.trend_csv, 'new-file-2');
  assert.equal(f.row.questions_csv, null);
  assert.equal(f.row.summary.players, 1);
  assert.equal(f.row.summary.accuracy, 75);
  assert.equal(
    f.requests.some((url) => url.pathname.endsWith('/questions')),
    false,
  );
  assert.deepEqual(
    f.uploads.map((x) => x.meta.type),
    ['text/csv', 'text/csv'],
  );
});

test('an empty valid CSV is no-data success, but a failed file upload publishes no partial references', async (t) => {
  await t.test('empty', async (t) => {
    const f = fixture(t, {
      selected: topic,
      respond: (url) => (url.pathname.endsWith('/questions') ? csv('') : undefined),
    });
    await f.run();
    assert.equal(f.row.status, 'DONE');
    assert.equal(f.row.questions_csv, null);
    assert.equal(
      f.requests.some((url) => url.pathname.endsWith('/questions')),
      true,
    );
  });
  await t.test('storage failure', async (t) => {
    const f = fixture(t, { failUpload: true });
    await f.run();
    assert.equal(f.row.status, 'ERROR');
    assert.match(f.row.error, /save.*CSV/i);
    assert.doesNotMatch(f.row.error, /credentials/);
    assert.deepEqual([f.row.topics_csv, f.row.trend_csv, f.row.questions_csv], [null, null, null]);
  });
});

test('a selected topic publishes all three CSV links together after validation and upload', async (t) => {
  const f = fixture(t, {
    selected: topic,
    respond: (url) =>
      url.searchParams.get('format') === null
        ? Response.json({ data: { rows: [{ ...reportData.rows[0], topicId: topic }] } })
        : undefined,
  });
  await f.run();
  assert.deepEqual(
    f.writes.map((w) => w.status),
    ['PENDING', 'DONE'],
  );
  assert.deepEqual(
    [f.row.topics_csv, f.row.trend_csv, f.row.questions_csv],
    ['new-file-1', 'new-file-2', 'new-file-3'],
  );
  assert.equal(f.row.summary.players, 1);
});

test('a malformed summary stops exports and records a report error', async (t) => {
  const f = fixture(t, { respond: () => Response.json({ data: { rows: [null] } }) });
  await f.run();
  assert.equal(f.row.status, 'ERROR');
  assert.match(f.row.error, /Analytics summary/);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.uploads, []);
});

for (const oldStatus of ['success', 'failure']) {
  test(`a newer edit wins even if the previous report's ${oldStatus} arrives late`, async (t) => {
    const oldStarted = Promise.withResolvers();
    const releaseOld = Promise.withResolvers();
    const f = fixture(t, {
      respond: async (url) => {
        const from = url.searchParams.get('from');
        const format = url.searchParams.get('format');
        if (format === 'csv') return csv(`from\n${from}\n`);
        if (from === '2026-12-01') {
          oldStarted.resolve();
          await releaseOld.promise;
          if (oldStatus === 'failure') return new Response(null, { status: 503 });
        }
        return Response.json({
          data: { rows: [{ ...reportData.rows[0], players: from === '2026-12-01' ? 1 : 2 }] },
        });
      },
    });
    const old = f.run();
    await oldStarted.promise;
    const superseded = f.edit({ from_day: '2026-12-03' });
    const latest = f.edit({ from_day: '2026-12-02' });
    // Let an unsequenced hook reach its write before unblocking the earlier request.
    await setImmediate();
    releaseOld.resolve();
    await Promise.all([old, superseded, latest]);
    assert.equal(f.row.status, 'DONE');
    assert.equal(f.row.summary?.players, 2);
    assert.equal(f.row.error, null);
    assert.deepEqual(
      f.uploads.map((x) => x.body),
      ['from\n2026-12-02\n', 'from\n2026-12-02\n'],
    );
    assert.deepEqual(
      f.writes.map((w) => w.status),
      ['PENDING', 'PENDING', 'DONE'],
    );
  });
}
