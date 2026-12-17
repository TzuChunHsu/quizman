import test from 'node:test';
import assert from 'node:assert/strict';
import { createReviewClient, exportSummary } from '../src/review-client.js';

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

test('export posts only the optional category and summarizes states into a private hand-off file', async () => {
  const calls = [];
  const api = {
    post: async (path, body) => {
      calls.push([path, body]);
      return {
        data: {
          data: {
            currentVersions: { fruits: 3 },
            candidates: [
              { candidateId: 'a', state: 'PENDING_NEXT_VERSION' },
              { candidateId: 'b', state: 'CONFLICT' },
              { candidateId: 'c', state: 'PENDING_NEXT_VERSION' },
            ],
          },
        },
      };
    },
  };
  const client = createReviewClient(api);
  const data = await client.exportReviewed(' fruits ');
  await client.exportReviewed('');
  assert.deepEqual(calls, [
    ['/quizman/moderation/candidates/export', { categoryId: 'fruits' }],
    ['/quizman/moderation/candidates/export', {}],
  ]);
  const { counts, file } = exportSummary(data, '2026-12-17T00:00:00.000Z');
  assert.deepEqual(counts, { IN_CURRENT_BANK: 0, PENDING_NEXT_VERSION: 2, CONFLICT: 1, NO_CURRENT_BANK: 0 });
  const parsed = JSON.parse(file);
  assert.equal(parsed.format, 'quizman-cs-reviewed-candidates');
  assert.equal(parsed.candidates.length, 3);
  assert.deepEqual(parsed.currentVersions, { fruits: 3 });
});
