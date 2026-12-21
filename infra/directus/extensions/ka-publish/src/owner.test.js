import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changedGroups,
  contentHash,
  MODE_UNKNOWN_TEXT,
  otpReplayGuard,
  publishProblem,
  releaseSigners,
  draftNumberPatch,
  releaseConfirmProblem,
  releasePhrase,
  releasePreview,
  RELEASE_COOLDOWN_MINUTES,
} from './owner.js';

const T0 = Date.parse('2026-12-11T12:00:00Z');
const manifest = { releaseId: 'r1', questions: [1, 2, 3], topics: [1], approvedBy: ['x'], config: { a: 1 } };

test('changed groups compare with the last published snapshot; no snapshot means every present group', () => {
  assert.deepEqual(changedGroups({ topic: { a: 1 }, rewards: { b: 2 } }, null), ['rewards', 'topic']);
  assert.deepEqual(changedGroups({ topic: { a: 1 }, rewards: { b: 2 } }, { topic: { a: 1 }, rewards: { b: 2 } }), []);
  assert.deepEqual(changedGroups({ topic: { a: 1 } }, { topic: { a: 1 }, shop: { x: 1 } }), ['shop']); // removed counts
  assert.deepEqual(changedGroups({ topic: { b: 1, a: 2 } }, { topic: { a: 2, b: 1 } }), []); // key order is not a change
});

test('the content hash ignores approvals and follows every other change', () => {
  assert.equal(contentHash(manifest), contentHash({ ...manifest, approvedBy: ['y', 'z'] }));
  assert.notEqual(contentHash(manifest), contentHash({ ...manifest, questions: [1, 2] }));
});

test('the preview counts sections and marks high-risk groups with a cooldown', () => {
  const p = releasePreview(manifest, ['rewards', 'topic']);
  assert.deepEqual(p.counts, { questions: 3, topics: 1, approvedBy: 1 });
  assert.deepEqual(p.highRiskGroups, ['rewards']);
  assert.equal(p.highRisk, true);
  assert.equal(p.cooldownMinutes, RELEASE_COOLDOWN_MINUTES);
  assert.equal(releasePreview(manifest, ['topic']).highRisk, false);
});

test('art that changes for owners makes the release high-risk even with no high-risk config group', () => {
  const art = { highRisk: true, ownedArtChanges: [{ itemId: 'av-a', owners: 2 }] };
  const p = releasePreview(manifest, ['topic'], art);
  assert.equal(p.highRisk, true);
  assert.equal(p.artHighRisk, true);
  assert.deepEqual(p.highRiskGroups, []);
  assert.deepEqual(p.cosmetics, art);
  const calm = releasePreview(manifest, ['topic'], { highRisk: false });
  assert.equal(calm.highRisk, false);
  assert.equal(calm.artHighRisk, false);
  assert.equal('cosmetics' in releasePreview(manifest, ['topic']), false);
});

test('the phrase is six characters tied to the release and its content', () => {
  const a = releasePhrase('rel-1', 'h1');
  assert.match(a, /^[0-9A-F]{6}$/);
  assert.notEqual(a, releasePhrase('rel-1', 'h2'));
  assert.notEqual(a, releasePhrase('rel-2', 'h1'));
});

const reviewed = (highRisk) => ({
  status: 'in_review',
  review_hash: 'H',
  confirm_phrase: 'ABC123',
  review_started_at: new Date(T0).toISOString(),
  solo_preview: { highRisk },
});
const ok = { mode: 'SINGLE_OWNER', role: 'OWNER', phrase: 'abc123', otpVerified: false, currentHash: 'H', now: T0 };

test('an ordinary release: the Owner confirms alone with the phrase, at once', () => {
  assert.equal(releaseConfirmProblem({ ...ok, release: reviewed(false) }), null);
});

test('self-confirmation is refused outside SINGLE_OWNER, for non-Owners and before review', () => {
  assert.match(releaseConfirmProblem({ ...ok, release: reviewed(false), mode: 'MULTI_APPROVER' }), /多人審批/);
  assert.match(releaseConfirmProblem({ ...ok, release: reviewed(false), role: 'EDITOR' }), /只有 Owner/);
  assert.match(releaseConfirmProblem({ ...ok, release: { ...reviewed(false), status: 'draft' } }), /送審/);
  assert.match(releaseConfirmProblem({ ...ok, release: { ...reviewed(false), review_hash: null } }), /送審摘要/);
});

test('an edit after review or a wrong phrase blocks the confirmation', () => {
  assert.match(releaseConfirmProblem({ ...ok, release: reviewed(false), currentHash: 'H2' }), /有變更/);
  assert.match(releaseConfirmProblem({ ...ok, release: reviewed(false), phrase: 'ABC124' }), /確認碼不符/);
  assert.match(releaseConfirmProblem({ ...ok, release: reviewed(false), phrase: undefined }), /確認碼不符/);
});

test('a high-risk release has no waiting period (V7 §3) but still needs a fresh authenticator code', () => {
  const r = reviewed(true);
  assert.equal(RELEASE_COOLDOWN_MINUTES, 0);
  assert.match(releaseConfirmProblem({ ...ok, release: r }), /驗證碼/);
  assert.equal(releaseConfirmProblem({ ...ok, release: r, otpVerified: true }), null);
});

const rel = { user_created: 'owner', approvals: [] };
const base = { release: rel, cfgGroups: ['topic'], minApprovals: 1, currentHash: 'H' };

test('MULTI_APPROVER keeps the original rule; an Owner confirmation never counts as an approval', () => {
  const own = [{ kind: 'OWNER_CONFIRM', user_created: 'owner', confirmed_hash: 'H' }];
  assert.match(publishProblem({ ...base, approvals: own, mode: 'MULTI_APPROVER' }), /\b1\b/);
  assert.equal(
    publishProblem({ ...base, approvals: [{ kind: 'APPROVAL', user_created: 'ana' }], mode: 'MULTI_APPROVER' }),
    null,
  );
  // high-risk groups still need two other people in MULTI_APPROVER
  assert.match(
    publishProblem({ ...base, cfgGroups: ['rewards'], approvals: [{ user_created: 'ana' }], mode: 'MULTI_APPROVER' }),
    /\b2\b/,
  );
  // an unstamped row (kind missing) from the creator is no approval either
  assert.match(publishProblem({ ...base, approvals: [{ user_created: 'owner' }], mode: 'MULTI_APPROVER' }), /\b1\b/);
});

test("SINGLE_OWNER accepts the creator's confirmation of exactly this content", () => {
  const own = (h) => [{ kind: 'OWNER_CONFIRM', user_created: 'owner', confirmed_hash: h }];
  assert.equal(publishProblem({ ...base, approvals: own('H'), mode: 'SINGLE_OWNER' }), null);
  assert.equal(publishProblem({ ...base, cfgGroups: ['rewards'], approvals: own('H'), mode: 'SINGLE_OWNER' }), null);
  assert.match(publishProblem({ ...base, approvals: own('OLD'), mode: 'SINGLE_OWNER' }), /確認後內容有變更/);
  // someone else's OWNER_CONFIRM row is not the creator's confirmation
  assert.match(
    publishProblem({
      ...base,
      approvals: [{ kind: 'OWNER_CONFIRM', user_created: 'x', confirmed_hash: 'H' }],
      mode: 'SINGLE_OWNER',
    }),
    /\b1\b/,
  );
  // ordinary approvals still work in SINGLE_OWNER
  assert.equal(
    publishProblem({ ...base, approvals: [{ kind: 'APPROVAL', user_created: 'ana' }], mode: 'SINGLE_OWNER' }),
    null,
  );
});

test('an authenticator code is accepted once per user within the replay window', () => {
  let now = T0;
  const once = otpReplayGuard(() => now);
  assert.equal(once('u1', '123456'), true);
  assert.equal(once('u1', '123456'), false);
  assert.equal(once('u2', '123456'), true);
  now += 91_000;
  assert.equal(once('u1', '123456'), true);
});

test('V8: an unknown operating mode refuses confirmation and publishing (fail closed)', () => {
  for (const mode of ['UNKNOWN', undefined, null, 'ANYONE']) {
    assert.equal(
      releaseConfirmProblem({ release: {}, mode, role: 'OWNER', phrase: 'X', otpVerified: true, currentHash: 'h' }),
      MODE_UNKNOWN_TEXT,
    );
    assert.equal(
      publishProblem({
        release: { user_created: 'u', approvals: [] },
        approvals: [{ kind: 'OWNER_CONFIRM', user_created: 'u', confirmed_hash: 'h' }],
        cfgGroups: [],
        minApprovals: 1,
        mode,
        currentHash: 'h',
      }),
      MODE_UNKNOWN_TEXT,
    );
  }
});

test('only include a verified Owner for this content after the independent approval gate', () => {
  const own = { kind: 'OWNER_CONFIRM', user_created: 'owner', confirmed_hash: 'H' };
  assert.deepEqual(releaseSigners(rel, [own], 'SINGLE_OWNER', 'H'), ['owner']);
  assert.deepEqual(releaseSigners(rel, [own], 'MULTI_APPROVER', 'H'), []);
  assert.deepEqual(releaseSigners(rel, [own], 'SINGLE_OWNER', 'changed'), []);
  assert.deepEqual(
    releaseSigners(
      rel,
      [{ user_created: 'owner' }, { user_created: 'ana' }, { user_created: 'ana' }],
      'MULTI_APPROVER',
      'H',
    ),
    ['ana'],
  );
  assert.ok(publishProblem({ ...base, approvals: [{}], mode: 'MULTI_APPROVER' }));
});

test('only number missing draft values, preserving explicit versions and every submitted release', () => {
  const row = { id: '123', status: 'draft' };
  assert.deepEqual(draftNumberPatch(row, null), { release_id: 'qm-123', seq: 1 });
  assert.deepEqual(draftNumberPatch({ ...row, release_id: 'manual' }, '41'), { seq: 42 });
  assert.deepEqual(draftNumberPatch({ ...row, release_id: 'manual', seq: 3 }, 12), {});
  assert.deepEqual(draftNumberPatch({ ...row, status: 'in_review' }, 41), {});
  assert.throws(() => draftNumberPatch(row, 2147483647), RangeError);
});
