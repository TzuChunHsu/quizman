// Local end-to-end check of the one-question release path (plan T01-07):
//   Directus content (approved) → release approved in Directus → ka-publish hook → signed POST /internal/releases/publish
//   → API validates + activates (CAS on expected_active) → public /v1/config serves the new release.
// Negative cases: no approval, self-approval by the creator, replay of the same release.
//
// Prereqs (local only): infra/dev + infra/directus stacks up, collections bootstrapped, API dev server on :8787 with
// PUBLISH_SIGNING_SECRET equal to the CMS's KA_PUBLISH_SIGNING_SECRET, and a release already active (seed:dev).
// Set DIRECTUS_ADMIN_PASSWORD and KA_PUBLISH_SIGNING_SECRET for the local fixture.
import { randomUUID } from 'node:crypto';
import { signRequest } from '../extensions/ka-publish/src/manifest.js';

const CMS = process.env.DIRECTUS_URL ?? 'http://127.0.0.1:8055';
const API = process.env.KA_API_URL ?? 'http://127.0.0.1:8787';
for (const target of [CMS, API]) {
  const { hostname } = new URL(target);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error('Publish check requires loopback URLs');
}
const ADMIN = {
  email: process.env.DIRECTUS_ADMIN_EMAIL ?? 'admin@example.com',
  password: process.env.DIRECTUS_ADMIN_PASSWORD,
};
if (!ADMIN.password) {
  console.error('Set DIRECTUS_ADMIN_PASSWORD (local admin).');
  process.exit(1);
}

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
};

async function login(email, password) {
  const r = await fetch(`${CMS}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`login ${email}: ${JSON.stringify(j)}`);
  return j.data.access_token;
}
function client(token) {
  return async (method, path, body) => {
    const r = await fetch(`${CMS}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    const j = text ? JSON.parse(text) : {};
    if (!r.ok) throw new Error(`${method} ${path} ${r.status}: ${text.slice(0, 300)}`);
    return j.data;
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitStatus(cms, id) {
  for (let i = 0; i < 40; i++) {
    const rel = await cms('GET', `/items/ka_releases/${id}`);
    if (rel.status !== 'approved') return rel;
    await sleep(250);
  }
  throw new Error('hook did not process the release');
}
const activeRelease = async () => (await (await fetch(`${API}/v1/config`)).json()).data;
const restoreSecret = process.env.KA_PUBLISH_SIGNING_SECRET;
if (!restoreSecret) throw new Error('Set KA_PUBLISH_SIGNING_SECRET to restore the active release');
const before = await activeRelease();
if (!before.releaseId?.startsWith('dev-synthetic-'))
  throw new Error('Activate the synthetic release before this check');

async function signedApi(method, path, input) {
  const timestamp = Date.now();
  const body = input ? JSON.stringify(input) : '';
  return fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-KA-Timestamp': String(timestamp),
      'X-KA-Signature': signRequest(restoreSecret, method, path, body, timestamp),
    },
    body: input ? body : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
}

async function restoreRelease(releaseId, expectedActive) {
  const response = await signedApi('POST', '/internal/releases/activate', {
    releaseId,
    expectedActive,
    actor: 'local-publish-check',
    reason: 'Restore local fixture',
  });
  check('prior playable release restored', response.ok && (await activeRelease()).releaseId === releaseId);
}

const admin = client(await login(ADMIN.email, ADMIN.password));

// a second staff user (local only) who is allowed to approve
const adminRole = (await admin('GET', '/roles?filter[name][_eq]=Administrator'))[0];
// one fixed account, reused across runs (unlicensed Directus instances have a small seat limit)
const reviewerEmail = 'e2e-reviewer@example.com';
const reviewerPassword = randomUUID();
const found = await admin('GET', `/users?filter[email][_eq]=${encodeURIComponent(reviewerEmail)}`);
if (found.length) await admin('PATCH', `/users/${found[0].id}`, { password: reviewerPassword });
else
  await admin('POST', '/users', {
    email: reviewerEmail,
    password: reviewerPassword,
    role: adminRole.id,
    first_name: 'E2E',
    last_name: 'Reviewer',
  });
const reviewer = client(await login(reviewerEmail, reviewerPassword));

// one approved question
const T = randomUUID(),
  Q = randomUUID(),
  P = randomUUID(),
  V = randomUUID();
await admin('POST', '/items/ka_topics', {
  id: T,
  slug: `e2e-${Date.now()}`,
  name: 'E2E 主題',
  category: 'geography',
  answer_modes: ['MULTIPLE_CHOICE'],
  status: 'approved',
});
await admin('POST', '/items/ka_questions', {
  id: Q,
  version: 1,
  fact_family_id: Q,
  category: 'geography',
  locale: 'zh-TW',
  region: 'TW',
  explanation: 'E2E 測試題（非正式內容）',
  source_text: 'e2e',
  license: 'internal-test',
  verified_at: new Date().toISOString(),
  reviewer: 'e2e',
  topics: [T],
  // drafted first: the CMS refuses a new question saved straight as approved, and checks the structure on approval
  status: 'draft',
});
await admin('POST', '/items/ka_prompts', { id: P, question: Q, type: 'TEXT', text: 'E2E：台灣最高峰？' });
await admin('POST', '/items/ka_variants', {
  id: V,
  question: Q,
  prompt: P,
  answer_mode: 'MULTIPLE_CHOICE',
  difficulty: 'EASY',
  ranked_eligible: false,
});
for (const [k, text, correct] of [
  ['a', '玉山', true],
  ['b', '雪山', false],
  ['c', '合歡山', false],
  ['d', '阿里山', false],
])
  await admin('POST', '/items/ka_options', { id: randomUUID(), variant: V, option_key: k, text, correct });
await admin('PATCH', `/items/ka_questions/${Q}`, { status: 'approved' });

const [latestCms] = await admin('GET', '/items/ka_releases?fields=seq&sort=-seq&limit=1');
const catalog = await signedApi('GET', '/internal/releases');
if (!catalog.ok) throw new Error(`Failed to read local release catalog (HTTP ${catalog.status})`);
const latestGame = (await catalog.json()).data.releases[0];
const seq = Math.max(Number(latestCms?.seq ?? 0), Number(latestGame?.seq ?? 0)) + 1;
if (seq > 2147483647) throw new Error('Local release sequence exceeds Directus integer range');
const releaseId = `cms-e2e-${Date.now()}`;
const expectedActive = before.releaseId ?? null;
const relId = randomUUID();
await admin('POST', '/items/ka_releases', {
  id: relId,
  release_id: releaseId,
  seq,
  activate: true,
  expected_active: expectedActive,
  status: 'draft',
});

try {
  // 1) no approvals → refused by the hook, nothing sent
  await admin('PATCH', `/items/ka_releases/${relId}`, { status: 'approved' });
  let rel = await waitStatus(admin, relId);
  check('release without approvals is refused', rel.status === 'failed', JSON.stringify(rel.publish_result));

  // 2) creator approving their own release does not count
  await admin('POST', '/items/ka_release_approvals', { release: relId, comment: 'self' });
  await admin('PATCH', `/items/ka_releases/${relId}`, { status: 'draft' });
  await admin('PATCH', `/items/ka_releases/${relId}`, { status: 'approved' });
  rel = await waitStatus(admin, relId);
  check('self-approval by the creator is ignored', rel.status === 'failed', JSON.stringify(rel.publish_result));

  // 3) independent reviewer approval → published and activated
  await reviewer('POST', '/items/ka_release_approvals', { release: relId, comment: 'looks good' });
  await admin('PATCH', `/items/ka_releases/${relId}`, { status: 'draft' });
  await admin('PATCH', `/items/ka_releases/${relId}`, { status: 'approved' });
  rel = await waitStatus(admin, relId);
  check(
    'approved release is published by the API',
    rel.status === 'published',
    JSON.stringify(rel.publish_result).slice(0, 200),
  );
  const after = await activeRelease();
  const afterId = after.releaseId;
  check('public config now serves the new release', afterId === releaseId, `active=${afterId}`);

  // 4) replay: approving the same release again is idempotent (same manifest hash, no new version)
  const firstHash = rel.manifest_hash;
  await admin('PATCH', `/items/ka_releases/${relId}`, { status: 'draft' });
  await admin('PATCH', `/items/ka_releases/${relId}`, { status: 'approved' });
  rel = await waitStatus(admin, relId);
  check(
    're-publishing the same release is a replay',
    rel.status === 'published' && rel.publish_result?.replayed === true && rel.manifest_hash === firstHash,
    JSON.stringify(rel.publish_result).slice(0, 120),
  );
} finally {
  if ((await activeRelease()).releaseId === releaseId) {
    await restoreRelease(expectedActive, releaseId);
  }
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
