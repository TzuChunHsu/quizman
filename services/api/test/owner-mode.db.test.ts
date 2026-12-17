/**
 * Operating modes (Owner decision 2026-12-11, docs/SINGLE_OPERATOR_APPROVALS.md): SINGLE_OWNER lets the Owner carry
 * out an action alone through a recorded self-confirmation (preview, phrase, cooldown, re-authentication, budget,
 * expiry, duplicate guard, cancel); it is never stored as an approval. MULTI_APPROVER keeps the original rules.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SOLO_LIMITS } from '../src/services/owner-mode';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const owner = uid();
const ops = uid();
const support = uid();

beforeAll(async () => {
  // profiles get created_at from the database clock, so the API clock starts at real time (mail audience cutoffs)
  h = await setup('owner_mode', { start: Date.now(), overrides: { operatingMode: 'SINGLE_OWNER' } });
  await publishSynthetic(h, { releaseId: 'r-owner-1', seq: 1 });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops}, 'OPS'), (${support}, 'SUPPORT')`;
});
afterAll(async () => h?.close());

const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'owner mode test', params: {}, idempotencyKey: idemKey('adm'), ...b },
    SECRETS.publishSigning,
  );
const ownerCall = (requestId: string, b: Record<string, unknown>) =>
  signedCall(h, 'POST', `/internal/admin/actions/${requestId}/owner`, b, SECRETS.publishSigning);
const decide = (requestId: string, approver: string) =>
  signedCall(
    h,
    'POST',
    `/internal/admin/actions/${requestId}/decisions`,
    { approver, decision: 'APPROVE' },
    SECRETS.publishSigning,
  );
const reauth = (agoMs = 0) => ({ method: 'TOTP', at: new Date(h.clock.t - agoMs).toISOString() });
const coins = async (userId: string) =>
  Number(
    (await h.admin`SELECT balance FROM economy.wallets WHERE user_id = ${userId} AND currency = 'coins'`)[0]?.balance ??
      0,
  );
async function player(o: { guest?: boolean } = {}) {
  const id = uid();
  expect((await call(h, 'GET', '/v1/me', { token: await token(h, id, { ...o, expInS: 86_400 }) })).status).toBe(200);
  return id;
}
async function request(b: Record<string, unknown>) {
  const r = await act({ requestedBy: owner, ...b });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  return r.body.data as { requestId: string; status: string; result: any };
}

describe('single owner: confirmation instead of a second approver', () => {
  it('previews, checks the phrase, runs once and records no approval', async () => {
    const p = await player();
    const before = await coins(p);
    const r = await request({ action: 'coin_compensation', targetId: p, params: { amount: 300 } });
    expect(r.status).toBe('AWAITING_CONFIRMATION');
    expect(r.result.tier).toBe('CONFIRM');
    expect(r.result.preview.player).toMatchObject({ guest: false, coins: before });
    expect(r.result.preview.budget).toMatchObject({ coinsAfter: 300, coinsLimit: SOLO_LIMITS.coinsPerDay });
    expect(r.result.preview.undo).toBeTruthy();
    expect(await coins(p)).toBe(before); // nothing happens before the confirmation

    expect((await ownerCall(r.requestId, { owner, decision: 'CONFIRM', phrase: 'WRONG1' })).body.error?.code).toBe(
      'VALIDATION_FAILED',
    );
    // only the Owner who asked may confirm; an OPS or SUPPORT id cannot
    expect(
      (await ownerCall(r.requestId, { owner: ops, decision: 'CONFIRM', phrase: r.result.confirmPhrase })).body.error
        ?.code,
    ).toBe('FORBIDDEN');
    const ok = await ownerCall(r.requestId, {
      owner,
      decision: 'CONFIRM',
      phrase: r.result.confirmPhrase.toLowerCase(),
    });
    expect(ok.body.data?.status, JSON.stringify(ok.body.error)).toBe('EXECUTED');
    expect(await coins(p)).toBe(before + 300);

    // a second confirmation cannot run it again
    expect(
      (await ownerCall(r.requestId, { owner, decision: 'CONFIRM', phrase: r.result.confirmPhrase })).body.error?.code,
    ).toBe('INVALID_STATE');
    expect(await coins(p)).toBe(before + 300);

    // no fake second approver: nothing in action_approvals; the confirmation and the audit trail say what happened
    expect(await h.admin`SELECT 1 FROM ops.action_approvals WHERE request_id = ${r.requestId}`).toHaveLength(0);
    const [c] = await h.admin`SELECT decision, owner FROM ops.owner_confirmations WHERE request_id = ${r.requestId}`;
    expect(c).toMatchObject({ decision: 'CONFIRM', owner });
    const audit = (
      await h.admin<
        { action: string }[]
      >`SELECT action FROM ops.audit_log WHERE request_id = ${r.requestId} ORDER BY id`
    ).map((a) => a.action);
    expect(audit).toEqual([
      'request:coin_compensation',
      'owner_confirm:coin_compensation',
      'execute:coin_compensation',
    ]);
  });

  it('refuses a duplicate of an open or just-finished action, and replays the same key', async () => {
    const p = await player();
    const key = idemKey('dup');
    const r = await request({ action: 'coin_compensation', targetId: p, params: { amount: 50 }, idempotencyKey: key });
    expect(
      (
        await act({
          requestedBy: owner,
          action: 'coin_compensation',
          targetId: p,
          params: { amount: 50 },
          idempotencyKey: key,
        })
      ).body.data.replayed,
    ).toBe(true);
    const dup = await act({ requestedBy: owner, action: 'coin_compensation', targetId: p, params: { amount: 50 } });
    expect(dup.body.error?.code).toBe('CONFLICT');
    await ownerCall(r.requestId, { owner, decision: 'CONFIRM', phrase: r.result.confirmPhrase });
    const again = await act({ requestedBy: owner, action: 'coin_compensation', targetId: p, params: { amount: 50 } });
    expect(again.body.error?.code).toBe('CONFLICT'); // just done
    h.clock.t += (SOLO_LIMITS.duplicateWindowMinutes + 1) * 60_000;
    const later = await request({ action: 'coin_compensation', targetId: p, params: { amount: 50 } });
    expect(later.status).toBe('AWAITING_CONFIRMATION');
    await ownerCall(later.requestId, { owner, decision: 'CANCEL' });
  });

  it('protects value: fresh re-authentication, no waiting period (V7 §3), then runs', async () => {
    const p = await player();
    const r = await request({ action: 'coin_compensation', targetId: p, params: { amount: 1_000 } });
    expect(r.result.tier).toBe('PROTECTED');
    expect(SOLO_LIMITS.protectedCooldownMinutes).toBe(0);
    const phrase = r.result.confirmPhrase;
    expect((await ownerCall(r.requestId, { owner, decision: 'CONFIRM', phrase })).body.error?.code).toBe('FORBIDDEN');
    expect(
      (await ownerCall(r.requestId, { owner, decision: 'CONFIRM', phrase, reauth: reauth(10 * 60_000) })).body.error
        ?.code,
    ).toBe('FORBIDDEN'); // re-authentication too old
    const ok = await ownerCall(r.requestId, { owner, decision: 'CONFIRM', phrase, reauth: reauth() });
    expect(ok.body.data?.status, JSON.stringify(ok.body.error)).toBe('EXECUTED');
    const [c] = await h.admin`SELECT reauth_method FROM ops.owner_confirmations WHERE request_id = ${r.requestId}`;
    expect(c!.reauth_method).toBe('TOTP');
  });

  it('keeps a rolling budget; over it, the request waits for another approver', async () => {
    h.clock.t += 25 * 3_600_000; // a fresh 24-hour window
    const a = await request({ action: 'coin_compensation', targetId: await player(), params: { amount: 5_000 } });
    const b = await request({ action: 'coin_compensation', targetId: await player(), params: { amount: 5_000 } });
    expect([a.status, b.status]).toEqual(['AWAITING_CONFIRMATION', 'AWAITING_CONFIRMATION']);
    const over = await request({ action: 'coin_compensation', targetId: await player(), params: { amount: 1 } });
    expect(over.status).toBe('PENDING');
    expect(over.result.soloUnavailable).toMatch(/10000/);
    // a second person can still approve it; the Owner cannot approve their own request
    expect((await decide(over.requestId, owner)).body.error?.code).toBe('FORBIDDEN');
    expect((await decide(over.requestId, ops)).body.data.status).toBe('EXECUTED');
    // cancelled requests leave the budget
    for (const x of [a, b])
      expect((await ownerCall(x.requestId, { owner, decision: 'CANCEL' })).body.data.status).toBe('CANCELLED');
    expect(
      (await ownerCall(a.requestId, { owner, decision: 'CONFIRM', phrase: a.result.confirmPhrase })).body.error?.code,
    ).toBe('INVALID_STATE');
    const after = await request({ action: 'coin_compensation', targetId: await player(), params: { amount: 400 } });
    expect(after.status).toBe('AWAITING_CONFIRMATION');
    await ownerCall(after.requestId, { owner, decision: 'CANCEL' });
  });

  it('expires an unconfirmed request after 24 hours', async () => {
    const r = await request({ action: 'ban', targetId: await player(), params: { days: 1 } });
    expect(r.result.tier).toBe('CONFIRM');
    h.clock.t += (SOLO_LIMITS.confirmWindowHours + 1) * 3_600_000;
    const x = await ownerCall(r.requestId, { owner, decision: 'CONFIRM', phrase: r.result.confirmPhrase });
    expect(x.body.data.status).toBe('EXPIRED');
    const [row] = await h.admin`SELECT status FROM ops.admin_action_requests WHERE request_id = ${r.requestId}`;
    expect(row!.status).toBe('EXPIRED');
  });

  it('gives no single-owner path to other roles', async () => {
    const p = await player();
    const r = await act({ requestedBy: ops, action: 'ban', targetId: p, params: { days: 1 } });
    expect(r.body.data.status).toBe('PENDING');
    expect(
      (await ownerCall(r.body.data.requestId, { owner: ops, decision: 'CONFIRM', phrase: 'X' })).body.error?.code,
    ).toBe('FORBIDDEN');
    // the Owner is a real second person for someone else's request
    expect((await decide(r.body.data.requestId, owner)).body.data.status).toBe('EXECUTED');
    const s = await act({ requestedBy: support, action: 'coin_compensation', targetId: p, params: { amount: 100 } });
    expect(s.body.data.status).toBe('PENDING');
  });

  it('lets the Owner publish a notice alone and limits reward mail to every player', async () => {
    const draft = (b: Record<string, unknown>) =>
      signedCall(h, 'POST', '/internal/mail/drafts', { editedBy: owner, ...b }, SECRETS.publishSigning);
    h.clock.t = Math.max(h.clock.t, Date.now());
    await player();
    const notice = randomUUID();
    expect(
      (await draft({ campaignId: notice, kind: 'NOTICE', title: '公告', body: '今晚維修', audience: 'NOTICE_ALL' }))
        .status,
    ).toBe(200);
    const n = await request({ action: 'mail_publish', targetId: notice });
    expect(n.result.tier).toBe('CONFIRM');
    expect(n.result.preview.mail).toMatchObject({ kind: 'NOTICE', title: '公告' });
    expect(
      (await ownerCall(n.requestId, { owner, decision: 'CONFIRM', phrase: n.result.confirmPhrase })).body.data.status,
    ).toBe('EXECUTED');

    const reward = (coinsEach: number) => {
      const id = randomUUID();
      return draft({
        campaignId: id,
        kind: 'EVENT_REWARD',
        title: '活動獎勵',
        body: '感謝參加',
        audience: 'ALL_PLAYERS',
        coins: coinsEach,
      }).then(() => id);
    };
    const big = await request({
      action: 'mail_publish',
      targetId: await reward(SOLO_LIMITS.broadcastCoinsPerPlayer + 1),
    });
    expect(big.status).toBe('PENDING');
    expect(big.result.soloUnavailable).toBeTruthy();
    const first = await request({ action: 'mail_publish', targetId: await reward(200) });
    expect(first.result.tier).toBe('PROTECTED');
    expect(first.result.preview.mail.playersNow).toBeGreaterThan(0);
    const second = await request({ action: 'mail_publish', targetId: await reward(100) });
    expect(second.status).toBe('PENDING'); // one broadcast reward a day
    h.clock.t += SOLO_LIMITS.protectedCooldownMinutes * 60_000;
    const sent = await ownerCall(first.requestId, {
      owner,
      decision: 'CONFIRM',
      phrase: first.result.confirmPhrase,
      reauth: reauth(),
    });
    expect(sent.body.data?.status, JSON.stringify(sent.body.error)).toBe('EXECUTED');
    // undo: mail_cancel needs no approval
    const undo = await act({ requestedBy: owner, action: 'mail_cancel', targetId: first.result.preview.target });
    expect(undo.body.data.status).toBe('EXECUTED');
  });

  it('keeps confirmations append-only for the API role', async () => {
    await expect(h.api`UPDATE ops.owner_confirmations SET decision = 'CANCEL'`).rejects.toThrow();
    await expect(h.api`DELETE FROM ops.owner_confirmations`).rejects.toThrow();
  });

  it('tells the CMS the mode and the staff role', async () => {
    const m = await signedCall(h, 'GET', `/internal/admin/mode?staffId=${owner}`, undefined, SECRETS.publishSigning);
    expect(m.body.data).toEqual({
      mode: 'SINGLE_OWNER',
      role: 'OWNER',
      source: 'DEPLOY',
      changedAt: null,
      changedBy: null,
    });
    const x = await signedCall(h, 'GET', `/internal/admin/mode?staffId=${uid()}`, undefined, SECRETS.publishSigning);
    expect(x.body.data).toEqual({
      mode: 'SINGLE_OWNER',
      role: null,
      source: 'DEPLOY',
      changedAt: null,
      changedBy: null,
    });
  });
});

describe('multi approver: the original rules', () => {
  it('has no self-confirmation and keeps approver ≠ requester', async () => {
    h.deps.operatingMode = 'MULTI_APPROVER';
    try {
      const p = await player();
      const r = await request({ action: 'coin_compensation', targetId: p, params: { amount: 300 } });
      expect(r.status).toBe('PENDING');
      expect(r.result).toBeNull();
      expect((await ownerCall(r.requestId, { owner, decision: 'CONFIRM', phrase: 'ANYTHI' })).body.error?.code).toBe(
        'FORBIDDEN',
      );
      expect((await decide(r.requestId, owner)).body.error?.code).toBe('FORBIDDEN');
      expect((await decide(r.requestId, ops)).body.data.status).toBe('EXECUTED');
      // cancelling works in both modes
      const c = await request({ action: 'ban', targetId: p, params: { days: 1 } });
      expect((await ownerCall(c.requestId, { owner, decision: 'CANCEL' })).body.data.status).toBe('CANCELLED');
    } finally {
      h.deps.operatingMode = 'SINGLE_OWNER';
    }
  });
});
