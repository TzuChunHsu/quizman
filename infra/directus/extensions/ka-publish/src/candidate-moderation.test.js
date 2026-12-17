import test from 'node:test';
import assert from 'node:assert/strict';
import { mountCandidateModeration } from './candidate-moderation.js';
import { signRequest } from './manifest.js';

const USER = '00000000-0000-4000-8000-000000000001';
const STAFF = '00000000-0000-4000-8000-000000000002';
const CANDIDATE = '00000000-0000-4000-8000-000000000003';
const BASE = '/quizman/moderation/candidates';
const env = {
  KA_API_URL: 'https://api.example.test',
  KA_PUBLISH_SIGNING_SECRET: 'test-credential',
  PUBLIC_URL: 'https://cms.example.test',
};

function mount(upstream, staff = { status: 'active', ka_staff_id: STAFF }) {
  const calls = [];
  const accounts = [];
  const routes = new Map();
  mountCandidateModeration(
    { post: (path, handler) => routes.set(path, handler) },
    {
      env,
      readStaff: async (id) => {
        accounts.push(id);
        return staff;
      },
      now: () => 1234,
      request: async (...args) => {
        calls.push(args);
        return upstream(...args);
      },
    },
  );
  async function send(which, body, options = {}) {
    const state = { status: 200, headers: {}, json: null };
    const res = {
      set: (name, value) => (state.headers[name] = value),
      status: (status) => {
        state.status = status;
        return res;
      },
      json: (json) => (state.json = json),
    };
    const handler = routes.get(
      which === 'list' ? `${BASE}/list` : which === 'export' ? `${BASE}/export` : `${BASE}/:candidateId/review`,
    );
    await handler(
      {
        accountability: options.anonymous ? null : { user: USER },
        get: () => options.origin,
        is: () => !options.notJson,
        params: { candidateId: options.candidateId ?? CANDIDATE },
        body,
      },
      res,
    );
    assert.equal(state.headers['Cache-Control'], 'private, no-store');
    return state;
  }
  return { send, calls, accounts, routes };
}

test('anonymous, unlinked, inactive, cross-origin and forged actor requests never reach game API', async () => {
  const h = mount(() => assert.fail());
  assert.equal((await h.send('list', {}, { anonymous: true })).status, 401);
  assert.equal((await h.send('list', {}, { origin: 'https://not-cms.example.test' })).status, 403);
  assert.equal((await h.send('list', {}, { notJson: true })).status, 415);
  assert.equal((await h.send('list', { staffId: STAFF })).status, 400);
  assert.equal((await h.send('list', { limit: 201 })).status, 400);
  assert.equal((await h.send('review', { status: 'APPROVED', reviewedBy: STAFF })).status, 400);
  assert.equal((await h.send('review', { status: 'MERGED' })).status, 400);
  assert.equal((await h.send('review', { status: 'APPROVED' }, { candidateId: '../releases' })).status, 400);
  assert.deepEqual(h.accounts, []);
  assert.equal(
    (
      await mount(() => assert.fail(), {
        status: 'suspended',
        ka_staff_id: STAFF,
      }).send('list', {})
    ).status,
    403,
  );
  assert.equal((await mount(() => assert.fail(), null).send('list', {})).status, 403);
  assert.equal((await mount(() => assert.fail(), null).send('export', {})).status, 403);
  assert.equal(h.routes.size, 3);
});

test('server binds actor in signed POST for both routes, filters response and never retries a decision', async () => {
  const record = {
    candidateId: CANDIDATE,
    status: 'PENDING',
    revision: 'PENDING:0',
    displayAnswer: 'plum',
    rawPrivate: 'omitted',
  };
  let n = 0;
  const h = mount(() => {
    n++;
    if (n > 1) return Response.json({ error: { secret: 'redacted' } }, { status: 503 });
    return Response.json({ data: { candidates: [record, record] } });
  });
  const listed = await h.send('list', { limit: 1 }, { origin: env.PUBLIC_URL });
  assert.equal(listed.status, 200);
  assert.equal(listed.json.data.candidates.length, 1);
  assert.equal(listed.json.data.candidates[0].displayAnswer, 'plum');
  assert.equal(listed.json.data.candidates[0].revision, 'PENDING:0');
  assert.ok(!JSON.stringify(listed.json).includes('rawPrivate'));
  const reviewed = await h.send('review', {
    status: 'REJECTED',
    reviewReason: 'duplicate',
    expectedRevision: 'PENDING:0',
  });
  assert.equal(reviewed.status, 503);
  assert.ok(!JSON.stringify(reviewed.json).includes('redacted'));
  assert.deepEqual(h.accounts, [USER, USER]);
  assert.equal(h.calls.length, 2);
  for (const [url, request] of h.calls) {
    assert.equal(request.method, 'POST');
    assert.equal(JSON.parse(request.body).staffId, STAFF);
    assert.equal(request.redirect, 'error');
    assert.equal(
      request.headers['X-KA-Signature'],
      signRequest(env.KA_PUBLISH_SIGNING_SECRET, 'POST', new URL(url).pathname, request.body, 1234),
    );
  }
  assert.match(h.calls[0][0], /\/candidates\/list$/);
  assert.match(h.calls[1][0], /\/review$/);
  const denied = await mount(() => new Response(null, { status: 403 })).send('list', {});
  assert.equal(denied.status, 403);
});

test('export hands off reviewed answers without reviewer identities and rejects malformed rows', async () => {
  const upstreamRows = [
    {
      candidateId: CANDIDATE,
      categoryId: 'fruits',
      status: 'APPROVED',
      displayAnswer: '芭樂',
      canonicalAnswerId: null,
      reviewedBy: STAFF,
      reviewedAt: '2026-12-17T00:00:00.000Z',
      distinctMatchCount: 6,
      distinctAccountCount: 12,
      state: 'PENDING_NEXT_VERSION',
      detail: null,
    },
  ];
  const ok = mount(
    async () =>
      new Response(
        JSON.stringify({ data: { candidates: upstreamRows, currentVersions: { fruits: 3, 'Bad Id': 2 } } }),
        {
          status: 200,
        },
      ),
  );
  const res = await ok.send('export', { categoryId: 'fruits' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.data.currentVersions, { fruits: 3 });
  assert.equal(res.json.data.candidates.length, 1);
  assert.equal('reviewedBy' in res.json.data.candidates[0], false);
  assert.equal(res.json.data.candidates[0].state, 'PENDING_NEXT_VERSION');
  const [url, init] = ok.calls[0];
  assert.equal(url, 'https://api.example.test/internal/admin/survival/candidates/export');
  assert.deepEqual(JSON.parse(init.body), { categoryId: 'fruits', staffId: STAFF });
  assert.equal(
    init.headers['X-KA-Signature'],
    signRequest(env.KA_PUBLISH_SIGNING_SECRET, 'POST', '/internal/admin/survival/candidates/export', init.body, 1234),
  );

  assert.equal((await ok.send('export', { categoryId: 'fruits', status: 'APPROVED' })).status, 400);
  assert.equal((await ok.send('export', { categoryId: '' })).status, 400);

  const bad = mount(
    async () =>
      new Response(
        JSON.stringify({ data: { candidates: [{ ...upstreamRows[0], state: 'PUBLISHED' }], currentVersions: {} } }),
        { status: 200 },
      ),
  );
  assert.equal((await bad.send('export', {})).status, 503);

  const notOwner = mount(async () => new Response('{}', { status: 403 }));
  assert.equal((await notOwner.send('export', {})).status, 403);
});
