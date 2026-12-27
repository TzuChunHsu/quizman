import assert from 'node:assert/strict';
import test from 'node:test';
import mount from './index.js';

const env = { KA_API_URL: 'https://api.invalid', KA_PUBLISH_SIGNING_SECRET: 'fixture-signing-key' };
const release = {
  id: 'r1',
  release_id: 'qm-r1',
  seq: 4,
  status: 'in_review',
  user_created: 'owner',
  date_created: '2026-12-23T00:00:00Z',
  review_started_at: '2026-12-23T00:00:00Z',
  review_hash: 'the reviewed content',
  confirm_phrase: 'ABC123',
  solo_preview: { highRisk: true },
};

/** Answers what happened, in order, and the refusal (if any) when the Owner confirms their own release. */
async function confirm(t, body, { good = true } = {}) {
  const steps = [];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { mode: 'SINGLE_OWNER', role: 'OWNER' } }));
  const filters = new Map();
  mount(
    { action() {}, filter: (event, handler) => filters.set(event, handler), init() {}, schedule() {} },
    {
      env,
      getSchema: async () => ({ collections: {} }),
      logger: { warn() {}, info() {}, error() {} },
      services: {
        ItemsService: class {
          constructor(collection) {
            this.collection = collection;
          }
          async readOne() {
            return this.collection === 'ka_releases' ? { ...release } : { status: 'active', ka_staff_id: 'staff' };
          }
          async readByQuery() {
            if (this.collection === 'ka_questions') steps.push('content');
            return [];
          }
        },
        TFAService: class {
          async verifyOTP() {
            steps.push('code');
            return good;
          }
        },
      },
    },
  );
  const refused = await filters
    .get('ka_release_approvals.items.create')({ release: 'r1', ...body }, {}, { accountability: { user: 'owner' } })
    .then(
      () => null,
      (e) => e.message,
    );
  return { steps, refused };
}

test('a confirmation answers at once: it checks the code and does not read the bank', async (t) => {
  const r = await confirm(t, { confirm_phrase: 'ABC123', otp: '123456' });
  assert.deepEqual(r.steps, ['code']);
  // what is confirmed is the reviewed content; the publish compares it with the content it sends (owner.js)
  assert.equal(r.refused, null);
});

test('a wrong phrase does not use up the code; a wrong or missing code does not start the read', async (t) => {
  assert.deepEqual((await confirm(t, { confirm_phrase: 'NOPE', otp: '123456' })).steps, []);
  assert.deepEqual((await confirm(t, { confirm_phrase: 'ABC123', otp: '123456' }, { good: false })).steps, ['code']);
  const none = await confirm(t, { confirm_phrase: 'ABC123' });
  assert.deepEqual(none.steps, []);
  assert.match(none.refused, /驗證碼/);
});
