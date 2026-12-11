/**
 * Large official rewards under a time lock, and clawback of a mistaken grant (Owner decisions 2026-12-11,
 * migration 0026, docs/SINGLE_OPERATOR_APPROVALS.md §大額發放 and §錯誤獎勵回收).
 *
 * Large payout: TOTP when proposed and when confirmed, 24-hour cooldown, one in any 7 days, the audience counted at a
 * fixed cutoff and that count as the payout's hard cap, cancellable until confirmed, outside the daily budget.
 * Clawback: TOTP, a cooldown in both modes, a dry-run preview, only the unspent free value of that one grant, no
 * negative balance and no debt, a pending entitlement withdrawn, an unclaimed mail closed, one clawback per grant,
 * a notice in each affected player's official mailbox.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credit, debit } from '../src/services/wallet';
import { LARGE_GRANT, SOLO_LIMITS } from '../src/services/owner-mode';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const owner = uid();
const ops = uid();
const ops2 = uid();
const HOUR = 3_600_000;

beforeAll(async () => {
  h = await setup('large_grant_clawback', { start: Date.now(), overrides: { operatingMode: 'SINGLE_OWNER' } });
  await publishSynthetic(h, { releaseId: 'r-lgc-1', seq: 1 });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops}, 'OPS'), (${ops2}, 'OPS')`;
});
afterAll(async () => h?.close());

const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'large grant / clawback test', params: {}, idempotencyKey: idemKey('adm'), ...b },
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
const draft = (b: Record<string, unknown>) =>
  signedCall(h, 'POST', '/internal/mail/drafts', { editedBy: owner, ...b }, SECRETS.publishSigning);
const reauth = () => ({ method: 'TOTP', at: new Date(h.clock.t).toISOString() });
const coins = async (userId: string) =>
  Number(
    (await h.admin`SELECT balance FROM economy.wallets WHERE user_id = ${userId} AND currency = 'coins'`)[0]?.balance ??
      0,
  );
const claim = (tok: string, id: string) =>
  call(h, 'POST', `/v1/me/mail/${id}/claim`, { token: tok, idem: idemKey('claim') });
const mailbox = async (tok: string) =>
  (await call(h, 'GET', '/v1/me/mail', { token: tok })).body.data.items as { mailId: string; title: string }[];

async function player() {
  const id = uid();
  const tok = await token(h, id, { expInS: 30 * 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { id, tok };
}
async function request(b: Record<string, unknown>) {
  const r = await act({ requestedBy: owner, ...b });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  return r.body.data as { requestId: string; status: string; result: any };
}
async function confirm(r: { requestId: string; result: any }, withReauth = true) {
  return ownerCall(r.requestId, {
    owner,
    decision: 'CONFIRM',
    phrase: r.result.confirmPhrase,
    ...(withReauth ? { reauth: reauth() } : {}),
  });
}
async function rewardDraft(b: Record<string, unknown>) {
  const id = randomUUID();
  h.clock.t = Math.max(h.clock.t, Date.now()); // audience cutoffs must not fall before profiles made so far
  const d = await draft({ campaignId: id, kind: 'EVENT_REWARD', title: '活動獎勵', body: '感謝參加', ...b });
  expect(d.status, JSON.stringify(d.body.error)).toBe(200);
  return id;
}

describe('large official reward (time lock)', () => {
  it('previews the exact audience and totals, waits 24 hours, needs TOTP twice and pays at most the previewed count', async () => {
    // three players × 4000 coins is over the 10000-coin daily single-owner budget
    const a = await player();
    const b = await player();
    const c = await player();
    const id = await rewardDraft({ audience: 'USER_LIST', recipients: [a.id, b.id, c.id], coins: 4000, credits: 10 });

    // without a code it is not offered: an ordinary request for another approver, and why
    const plain = await request({ action: 'mail_publish', targetId: id });
    expect(plain.status).toBe('PENDING');
    expect(plain.result.soloUnavailable).toMatch(/TOTP/);
    await ownerCall(plain.requestId, { owner, decision: 'CANCEL' });

    const r = await request({ action: 'mail_publish', targetId: id, reauth: reauth() });
    expect(r.status).toBe('AWAITING_CONFIRMATION');
    expect(r.result.tier).toBe('TIMELOCK');
    expect(r.result.preview.largeGrant).toMatchObject({
      audience: 'USER_LIST',
      players: 3,
      perPlayer: { coins: 4000, credits: 10 },
      total: { coins: 12000, credits: 30 },
      caps: { totalCoins: LARGE_GRANT.totalCoins, totalCredits: LARGE_GRANT.totalCredits },
    });
    expect(r.result.preview.largeGrant.samplePlayers).toHaveLength(3);
    expect(Date.parse(r.result.notBefore) - h.clock.t).toBe(LARGE_GRANT.cooldownHours * HOUR);
    expect(Date.parse(r.result.confirmBy) - Date.parse(r.result.notBefore)).toBe(LARGE_GRANT.confirmWindowHours * HOUR);

    // nothing before the cooldown ends, and nothing without a fresh code
    expect((await confirm(r)).body.error?.code).toBe('INVALID_STATE');
    h.clock.t += LARGE_GRANT.cooldownHours * HOUR;
    expect((await confirm(r, false)).body.error?.code).toBe('FORBIDDEN');
    // the per-request cap the preview showed is enforced at claim time: make it one to see it hold
    await h.admin`UPDATE ops.admin_action_requests SET params = jsonb_set(params, '{maxClaims}', '1') WHERE request_id = ${r.requestId}`;
    const ok = await confirm(r);
    expect(ok.body.data?.status, JSON.stringify(ok.body.error)).toBe('EXECUTED');
    const before = await coins(a.id);
    expect((await claim(a.tok, id)).status).toBe(200);
    expect(await coins(a.id)).toBe(before + 4000);
    expect((await claim(b.tok, id)).body.error?.code).toBe('INVALID_STATE');

    // the large payout does not use the daily single-owner budget
    const small = await request({ action: 'coin_compensation', targetId: a.id, params: { amount: 400 } });
    expect(small.status).toBe('AWAITING_CONFIRMATION');
    expect(small.result.preview.budget.coinsAfter).toBe(400);
    await ownerCall(small.requestId, { owner, decision: 'CANCEL' });

    // one large payout in any 7 days
    const again = await rewardDraft({ audience: 'USER_LIST', recipients: [a.id, b.id, c.id], coins: 4000 });
    const second = await request({ action: 'mail_publish', targetId: again, reauth: reauth() });
    expect(second.status).toBe('PENDING');
    expect(second.result.soloUnavailable).toMatch(/7 天/);
    await ownerCall(second.requestId, { owner, decision: 'CANCEL' });
    h.clock.t += LARGE_GRANT.everyDays * 24 * HOUR + HOUR;
  });

  it('can be cancelled before confirmation, and refuses amounts over the per-player caps', async () => {
    const a = await player();
    const start = await coins(a.id);
    const id = await rewardDraft({ audience: 'ALL_PLAYERS', coins: 1500 });
    const r = await request({ action: 'mail_publish', targetId: id, reauth: reauth() });
    expect(r.result.tier).toBe('TIMELOCK');
    expect(r.result.preview.largeGrant.players).toBeGreaterThanOrEqual(1);
    expect(r.result.preview.largeGrant.cutoff).toBeTruthy();
    expect((await ownerCall(r.requestId, { owner, decision: 'CANCEL' })).body.data.status).toBe('CANCELLED');
    h.clock.t += LARGE_GRANT.cooldownHours * HOUR;
    expect((await confirm(r)).body.error?.code).toBe('INVALID_STATE');
    expect(await coins(a.id)).toBe(start); // nothing was sent
    // the mail's own hard limit is the per-player cap: a draft over it is refused before any request
    const over = await draft({
      campaignId: randomUUID(),
      kind: 'EVENT_REWARD',
      title: '太多',
      body: '超過上限',
      audience: 'ALL_PLAYERS',
      coins: LARGE_GRANT.perPlayerCoins + 1,
    });
    expect(over.status).toBe(400);
  });
});

describe('clawback of a mistaken grant', () => {
  it('takes back only the unspent coins of that grant, never more than the balance, never debt', async () => {
    const p = await player();
    const comp = await request({ action: 'coin_compensation', targetId: p.id, params: { amount: 300 } });
    expect((await confirm(comp)).body.data.status).toBe('EXECUTED');
    const start = await coins(p.id);
    // the player spends 100, then earns 50 elsewhere: the 100 counts against the grant, the 50 is theirs
    await h.api.begin((tx) =>
      debit(tx as never, p.id, 'coins', 100, {
        sourceType: 'TEST_SPEND',
        sourceId: randomUUID(),
        transactionGroup: randomUUID(),
      }),
    );
    await h.api.begin((tx) =>
      credit(tx as never, p.id, 'coins', 50, {
        sourceType: 'TEST_EARN',
        sourceId: randomUUID(),
        transactionGroup: randomUUID(),
      }),
    );

    // TOTP is required when the clawback is proposed
    const noCode = await act({ requestedBy: owner, action: 'grant_clawback', targetId: comp.requestId });
    expect(noCode.body.error?.code).toBe('FORBIDDEN');
    const r = await request({ action: 'grant_clawback', targetId: comp.requestId, reauth: reauth() });
    expect(r.status).toBe('AWAITING_CONFIRMATION');
    expect(r.result.tier).toBe('PROTECTED');
    expect(r.result.preview.params).toMatchObject({
      grantAction: 'coin_compensation',
      players: 1,
      coinsGranted: 300,
      coinsRecovered: 200,
      coinsKept: 100,
    });
    expect(await coins(p.id)).toBe(start - 50); // the preview changed nothing
    // a second clawback of the same grant cannot even be proposed while this one is open
    expect(
      (await act({ requestedBy: owner, action: 'grant_clawback', targetId: comp.requestId, reauth: reauth() })).body
        .error?.code,
    ).toBe('CONFLICT');

    expect((await confirm(r)).body.error?.code).toBe('INVALID_STATE'); // cooldown
    h.clock.t += SOLO_LIMITS.clawbackCooldownMinutes * 60_000;
    expect((await confirm(r, false)).body.error?.code).toBe('FORBIDDEN'); // TOTP again at confirmation
    const done = await confirm(r);
    expect(done.body.data?.status, JSON.stringify(done.body.error)).toBe('EXECUTED');
    expect(done.body.data.result).toMatchObject({ coinsRecovered: 200, coinsKept: 100 });
    expect(await coins(p.id)).toBe(start - 50 - 200);
    const [w] = await h.admin<
      { debt: string }[]
    >`SELECT debt::text FROM economy.wallets WHERE user_id = ${p.id} AND currency = 'coins'`;
    expect(Number(w!.debt)).toBe(0);
    const [item] =
      await h.admin`SELECT coins_granted, coins_recovered FROM economy.clawback_items WHERE clawback_request_id = ${r.requestId}`;
    expect(item).toMatchObject({ coins_granted: 300, coins_recovered: 200 });

    // the player is told in the official mailbox
    expect((await mailbox(p.tok)).map((m) => m.title)).toContain('獎勵回收通知');
    // never twice
    expect(
      (await act({ requestedBy: owner, action: 'grant_clawback', targetId: comp.requestId, reauth: reauth() })).body
        .error?.code,
    ).toBe('CONFLICT');
  });

  it('takes nothing when the whole grant was spent, and refuses targets that are not grants', async () => {
    const p = await player();
    const comp = await request({ action: 'coin_compensation', targetId: p.id, params: { amount: 200 } });
    expect((await confirm(comp)).body.data.status).toBe('EXECUTED');
    const all = await coins(p.id);
    await h.api.begin((tx) =>
      debit(tx as never, p.id, 'coins', all, {
        sourceType: 'TEST_SPEND',
        sourceId: randomUUID(),
        transactionGroup: randomUUID(),
      }),
    );
    const r = await request({ action: 'grant_clawback', targetId: comp.requestId, reauth: reauth() });
    expect(r.result.preview.params).toMatchObject({ coinsRecovered: 0, coinsKept: 200 });
    h.clock.t += SOLO_LIMITS.clawbackCooldownMinutes * 60_000;
    expect((await confirm(r)).body.data.status).toBe('EXECUTED');
    expect(await coins(p.id)).toBe(0);

    const ban = await request({ action: 'ban', targetId: p.id, params: { days: 1 } });
    expect(
      (await act({ requestedBy: owner, action: 'grant_clawback', targetId: ban.requestId, reauth: reauth() })).body
        .error?.code,
    ).toBe('VALIDATION_FAILED');
    await ownerCall(ban.requestId, { owner, decision: 'CANCEL' });
  });

  it('withdraws play credits still waiting and takes back the unspent ones of that grant only', async () => {
    const p = await player();
    const comp = await request({ action: 'credit_compensation', targetId: p.id, params: { amount: 20 } });
    expect((await confirm(comp)).body.data.status).toBe('EXECUTED');
    const [pend] = await h.admin<{ amount: number }[]>`
      SELECT amount FROM economy.pending_entitlements WHERE source_type = 'COMPENSATION' AND source_id = ${comp.requestId}`;
    const r = await request({ action: 'grant_clawback', targetId: comp.requestId, reauth: reauth() });
    expect(r.result.preview.params).toMatchObject({ creditsGranted: 20, creditsKept: 0 });
    h.clock.t += SOLO_LIMITS.clawbackCooldownMinutes * 60_000;
    const done = await confirm(r);
    expect(done.body.data?.status, JSON.stringify(done.body.error)).toBe('EXECUTED');
    expect(done.body.data.result.creditsWithdrawn).toBe(pend?.amount ?? 0);
    expect(done.body.data.result.creditsWithdrawn + done.body.data.result.creditsRecovered).toBe(20);
    if (pend) {
      const [v] = await h.admin<{ voided_at: Date | null; claimed_at: Date | null }[]>`
        SELECT voided_at, claimed_at FROM economy.pending_entitlements WHERE source_id = ${comp.requestId}`;
      expect(v!.voided_at).not.toBeNull();
      expect(v!.claimed_at).not.toBeNull(); // existing readers skip it
    }
    const [s] = await h.admin<{ free_balance: number; reserve_balance: number }[]>`
      SELECT free_balance, reserve_balance FROM economy.play_credit_state WHERE user_id = ${p.id}`;
    expect(s!.free_balance).toBeGreaterThanOrEqual(0);
    expect(s!.reserve_balance).toBeGreaterThanOrEqual(0);
  });

  it('with several approvers: closes an unclaimed mail, claws back claimers only, and waits out the cooldown', async () => {
    h.deps.operatingMode = 'MULTI_APPROVER';
    try {
      const a = await player();
      const b = await player();
      const id = await rewardDraft({ audience: 'USER_LIST', recipients: [a.id, b.id], coins: 200 });
      const pub = await act({ requestedBy: ops, action: 'mail_publish', targetId: id });
      expect((await decide(pub.body.data.requestId, owner)).body.data.status).toBe('EXECUTED');
      const before = await coins(a.id);
      expect((await claim(a.tok, id)).status).toBe(200);
      expect(await coins(a.id)).toBe(before + 200);

      const r = await act({
        requestedBy: ops,
        action: 'grant_clawback',
        targetId: pub.body.data.requestId,
        reauth: reauth(),
      });
      expect(r.status, JSON.stringify(r.body.error)).toBe(201);
      expect(r.body.data.status).toBe('PENDING');
      expect(r.body.data.result.preview).toMatchObject({ players: 1, coinsRecovered: 200, unclaimedClosed: true });
      expect(r.body.data.result.notBefore).toBeTruthy();
      // the mail is still live until the clawback runs
      expect((await mailbox(b.tok)).map((m) => m.mailId)).toContain(id);
      const cid = r.body.data.requestId;
      expect((await decide(cid, owner)).body.error?.code).toBe('INVALID_STATE'); // cooldown holds for approvers
      h.clock.t += SOLO_LIMITS.clawbackCooldownMinutes * 60_000;
      expect((await decide(cid, ops)).body.error?.code).toBe('FORBIDDEN'); // never the requester
      expect((await decide(cid, owner)).body.data.status).toBe('PENDING');
      const done = await decide(cid, ops2);
      expect(done.body.data?.status, JSON.stringify(done.body.error)).toBe('EXECUTED');
      expect(await coins(a.id)).toBe(before);
      expect((await claim(b.tok, id)).status).not.toBe(200); // the unclaimed attachment can no longer be claimed
      expect((await mailbox(a.tok)).map((m) => m.title)).toContain('獎勵回收通知');
      expect((await mailbox(b.tok)).map((m) => m.title)).not.toContain('獎勵回收通知');
    } finally {
      h.deps.operatingMode = 'SINGLE_OWNER';
    }
  });

  it('keeps clawback records append-only for the API role', async () => {
    await expect(h.api`UPDATE economy.clawback_items SET coins_recovered = 0`).rejects.toThrow();
    await expect(h.api`DELETE FROM ops.grant_clawbacks`).rejects.toThrow();
  });
});
