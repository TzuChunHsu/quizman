import test from 'node:test';
import assert from 'node:assert/strict';
import { createReviewClient } from '../src/review-client.js';

const candidate = {
  candidateId: '00000000-0000-4000-8000-000000000001',
  revision: 'NEEDS_REVIEW:0',
};
const base = '/quizman/moderation/candidates';

test('calls the authenticated Directus bridge and sends the displayed revision, not an actor or publish request', async () => {
  const calls = [];
  const client = createReviewClient({
    post: async (url, body) => {
      calls.push([url, body]);
      return { data: { data: url.endsWith('/list') ? { candidates: [candidate] } : { candidate } } };
    },
  });
  assert.deepEqual(await client.list('NEEDS_REVIEW'), [candidate]);
  assert.deepEqual(
    await client.review(candidate, { status: 'APPROVED', reviewReason: 'Reviewed', staffId: 'forged' }),
    candidate,
  );
  assert.deepEqual(calls, [
    [base + '/list', { status: 'NEEDS_REVIEW', limit: 50 }],
    [
      base + '/' + candidate.candidateId + '/review',
      { status: 'APPROVED', expectedRevision: candidate.revision, reviewReason: 'Reviewed' },
    ],
  ]);
});

test('requires a merge target and does not repeat an unconfirmed decision', async () => {
  let calls = 0;
  const client = createReviewClient({
    post: async () => {
      calls++;
      throw Object.assign(new Error('transport request failed'), { response: { status: 409 } });
    },
  });
  await assert.rejects(client.review(candidate, { status: 'MERGED', canonicalAnswerId: ' ' }), /canonical answer/i);
  assert.equal(calls, 0);
  await assert.rejects(client.review(candidate, { status: 'REJECTED' }), /refresh/i);
  assert.equal(calls, 1);
});
