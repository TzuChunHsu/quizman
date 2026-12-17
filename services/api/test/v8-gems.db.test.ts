/**
 * V8 汪鑽 (gem) grants against real PostgreSQL (migration 0053), on the single-owner path the Owner runs by default:
 * - gem_compensation to one player: limits, roles, TOTP confirmation, one ledger row, replay-safe;
 * - gems in official mail: claimed once, bounded by the campaign's gem budget, never on a notice, frozen after publish;
 * - gems in redemption campaigns: bounded by their own budget, recorded on the append-only redemption row;
 * - clawback of a mistaken gem grant: only the unspent gems of that grant, never debt.
 * Every amount is synthetic test data in a throwaway database; no real reward is issued.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { debit } from '../src/services/wallet';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

const KEY_V1 = 'c3'.repeat(32);
const ANDROID = { 'X-Client-Platform': 'android' };
let h: Harness;
const owner = uid();
const support = uid();

beforeAll(async () => {
  h = await setup('v8_gems', {
    start: Date.now(),
    overrides: { operatingMode: 'SINGLE_OWNER', redemptionKeys: { active: 1, keys: { 1: KEY_V1 } } },
  });
  await publishSynthetic(h, { releaseId: 'r-v8-gems-1', seq: 1, config: { flags: { customRedeem: true } } } as never);
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${support}, 'SUPPORT')`;
}, 120_000);
afterAll(async () => h?.close());

const reauth = () => ({ method: 'TOTP', at: new Date(h.clock.t).toISOString() });
const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'v8 gem test', params: {}, idempotencyKey: idemKey('adm'), requestedBy: owner, ...b },
    SECRETS.publishSigning,
  );
const ownerCall = (requestId: string, b: Record<string, unknown>) =>
  signedCall(h, 'POST', `/internal/admin/actions/${requestId}/owner`, b, SECRETS.publishSigning);

/** Request an action as the Owner and confirm it with a fresh code when the single-owner path asks for that. */
async function run(b: Record<string, unknown>) {
  h.clock.t = Math.max(h.clock.t, Date.now());
  const r = await act(b);
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  const d = r.body.data as { requestId: string; status: string; result: any };
  if (d.status === 'EXECUTED') return d;
  expect(d.status).toBe('AWAITING_CONFIRMATION');
  const c = await ownerCall(d.requestId, {
    owner,
    decision: 'CONFIRM',
    phrase: d.result.confirmPhrase,
    reauth: reauth(),
  });
  expect(c.body.data?.status, JSON.stringify(c.body.error)).toBe('EXECUTED');
  return { ...d, status: 'EXECUTED', result: c.body.data.result, preview: d.result.preview };
}

async function player() {
  const id = uid();
  const tok = await token(h, id, { expInS: 30 * 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { id, tok };
}
const reason = (r: { body: { error: { details: unknown } | null } }) =>
  (r.body.error?.details as { reason?: string } | undefined)?.reason;
const gems = async (userId: string) =>
  Number(
    (await h.admin`SELECT balance FROM economy.wallets WHERE user_id = ${userId} AND currency = 'gems'`)[0]?.balance ??
      0,
  );
const gemRows = async (userId: string) =>
  (
    await h.admin<{ source_type: string; delta: string }[]>`
    SELECT source_type, delta::text FROM economy.ledger WHERE user_id = ${userId} AND currency = 'gems' ORDER BY id`
  ).map((r) => ({ source: r.source_type, delta: Number(r.delta) }));

describe('gem compensation (admin)', () => {
  it('grants once through the ledger after the Owner confirms, and replays without paying twice', async () => {
    const p = await player();
    const key = idemKey('gem');
    const r = await run({ action: 'gem_compensation', targetId: p.id, params: { amount: 40 }, idempotencyKey: key });
    expect(r.result).toMatchObject({ gemsAfter: 40 });
    expect(await gems(p.id)).toBe(40);
    // the same request again returns the stored outcome
    const again = await act({
      action: 'gem_compensation',
      targetId: p.id,
      params: { amount: 40 },
      idempotencyKey: key,
    });
    expect(again.status).toBeLessThan(300);
    expect(await gems(p.id)).toBe(40);
    expect(await gemRows(p.id)).toEqual([{ source: 'COMPENSATION', delta: 40 }]);
    const [audit] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ops.audit_log WHERE (action || detail::text) LIKE '%gem_compensation%'`;
    expect(audit!.n).toBeGreaterThanOrEqual(1);
  });

  it('refuses amounts over the hard limit and staff without the role', async () => {
    const p = await player();
    expect((await act({ action: 'gem_compensation', targetId: p.id, params: { amount: 1001 } })).status).toBe(400);
    expect((await act({ action: 'gem_compensation', targetId: p.id, params: { amount: 0 } })).status).toBe(400);
    expect(
      (await act({ action: 'gem_compensation', targetId: p.id, params: { amount: 10 }, requestedBy: support })).body
        .error?.code,
    ).toBe('FORBIDDEN');
    expect(await gems(p.id)).toBe(0);
  });

  it('claws back only the unspent gems of that grant, never into debt', async () => {
    const p = await player();
    const comp = await run({ action: 'gem_compensation', targetId: p.id, params: { amount: 50 } });
    await h.api.begin((tx) =>
      debit(tx as never, p.id, 'gems', 20, {
        sourceType: 'TEST_SPEND',
        sourceId: randomUUID(),
        transactionGroup: randomUUID(),
      }),
    );
    h.clock.t += 61 * 60_000; // past the clawback cooldown
    const cb = await act({ action: 'grant_clawback', targetId: comp.requestId, reauth: reauth() });
    expect(cb.status, JSON.stringify(cb.body.error)).toBe(201);
    expect(cb.body.data.result.preview.params).toMatchObject({
      grantAction: 'gem_compensation',
      gemsGranted: 50,
      gemsRecovered: 30,
      gemsKept: 20,
    });
    expect(await gems(p.id)).toBe(30); // the preview changed nothing
    const done = await ownerCall(cb.body.data.requestId, {
      owner,
      decision: 'CONFIRM',
      phrase: cb.body.data.result.confirmPhrase,
      reauth: reauth(),
    });
    expect(done.body.data?.status, JSON.stringify(done.body.error)).toBe('EXECUTED');
    expect(await gems(p.id)).toBe(0);
    const [w] = await h.admin<
      { debt: string }[]
    >`SELECT debt::text FROM economy.wallets WHERE user_id = ${p.id} AND currency = 'gems'`;
    expect(Number(w!.debt)).toBe(0);
    const [item] = await h.admin`
      SELECT gems_granted, gems_recovered FROM economy.clawback_items WHERE clawback_request_id = ${cb.body.data.requestId}`;
    expect(item).toMatchObject({ gems_granted: 50, gems_recovered: 30 });
  });
});

describe('gems in official mail', () => {
  const draft = (b: Record<string, unknown>) =>
    signedCall(h, 'POST', '/internal/mail/drafts', { editedBy: owner, ...b }, SECRETS.publishSigning);

  it('refuses gems on a notice and a gem budget smaller than one player', async () => {
    const base = { kind: 'EVENT_REWARD', title: '汪鑽禮物', body: '送你', audience: 'ALL_REGISTERED' };
    expect((await draft({ ...base, campaignId: randomUUID(), kind: 'NOTICE', gems: 5 })).status).toBe(400);
    expect((await draft({ ...base, campaignId: randomUUID(), gems: 10, budgetGems: 5 })).status).toBe(400);
    expect((await draft({ ...base, campaignId: randomUUID(), gems: 501 })).status).toBe(400);
  });

  it('pays each player once, stops at the gem budget and freezes the reward after publishing', async () => {
    const a = await player();
    const b = await player();
    const campaignId = randomUUID();
    h.clock.t = Math.max(h.clock.t, Date.now());
    const d = await draft({
      campaignId,
      kind: 'EVENT_REWARD',
      title: '汪鑽禮物',
      body: '送你',
      audience: 'USER_LIST',
      recipients: [a.id, b.id],
      gems: 15,
      budgetGems: 15,
    });
    expect(d.status, JSON.stringify(d.body.error)).toBe(200);
    const pub = await run({ action: 'mail_publish', targetId: campaignId });
    expect(pub.status).toBe('EXECUTED');

    const list = (await call(h, 'GET', '/v1/me/mail', { token: a.tok })).body.data.items as {
      mailId: string;
      attachments: { gems?: number };
    }[];
    expect(list.find((m) => m.mailId === campaignId)?.attachments.gems).toBe(15);

    const key = idemKey('claim');
    const c1 = await call(h, 'POST', `/v1/me/mail/${campaignId}/claim`, { token: a.tok, idem: key });
    expect(c1.status, JSON.stringify(c1.body.error)).toBe(200);
    expect(c1.body.data.gems).toBe(15);
    const c2 = await call(h, 'POST', `/v1/me/mail/${campaignId}/claim`, { token: a.tok, idem: idemKey('claim') });
    expect(c2.status).toBeLessThan(500);
    expect(await gems(a.id)).toBe(15);
    expect(await gemRows(a.id)).toHaveLength(1);
    // the budget covered exactly one player
    const cb = await call(h, 'POST', `/v1/me/mail/${campaignId}/claim`, { token: b.tok, idem: idemKey('claim') });
    expect(cb.body.error?.code).toBe('INVALID_STATE');
    expect(await gems(b.id)).toBe(0);
    const [spend] =
      await h.admin`SELECT gems_paid::int FROM game.mail_campaign_spend WHERE campaign_id = ${campaignId}`;
    expect(spend).toMatchObject({ gems_paid: 15 });

    // the history shows the gems the player received
    const hist = (await call(h, 'GET', '/v1/me/mail/history', { token: a.tok })).body.data.items as {
      mailId: string;
      gems?: number;
    }[];
    expect(hist.find((m) => m.mailId === campaignId)?.gems).toBe(15);

    // after publishing the database refuses any change to the reward, budget or cohort
    await expect(
      h.admin`UPDATE game.mail_campaigns SET gems = 100 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
    await expect(
      h.admin`UPDATE game.mail_campaigns SET budget_gems = 100 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
    await expect(
      h.admin`UPDATE game.mail_campaigns SET cohort_min_level = 5 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
    await expect(
      h.admin`UPDATE game.mail_campaigns SET budget_coins = 999 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
  });

  it('the database itself refuses gems on a notice', async () => {
    await expect(
      h.admin`INSERT INTO game.mail_campaigns (campaign_id, kind, title, body, audience, gems, created_by)
              VALUES (${randomUUID()}, 'NOTICE', 't', 'b', 'NOTICE_ALL', 5, ${owner})`,
    ).rejects.toThrow();
  });
});

describe('gems in redemption codes', () => {
  const draft = (b: Record<string, unknown>) =>
    signedCall(h, 'POST', '/internal/redeem/drafts', { editedBy: owner, ...b }, SECRETS.publishSigning);
  const redeem = (tok: string, code: string) => (
    (h.clock.t = Math.max(h.clock.t, Date.now())),
    call(h, 'POST', '/v1/me/redeem', { token: tok, idem: idemKey('rd'), body: { code }, headers: ANDROID })
  );
  const base = {
    codeType: 'PUBLIC',
    purpose: 'EVENT',
    title: '汪鑽兌換',
    description: '測試',
    coins: 0,
    credits: 0,
    startsAt: null,
    endsAt: null,
    totalLimit: null,
    perPlayerLimit: 1,
    newPlayerMaxAgeDays: null,
    minAccountAgeHours: 0,
    budgetCoins: 0,
    budgetCredits: 0,
  };

  it('refuses activation when the gem budget does not cover one redemption', async () => {
    const campaignId = randomUUID();
    // the draft itself refuses a gem reward without a budget that covers one redemption
    const d = await draft({ ...base, campaignId, gems: 10, budgetGems: 0, publicCode: 'GEMSHORT1' });
    expect(d.status).toBe(400);
    expect((await draft({ ...base, campaignId, gems: 10, budgetGems: 9, publicCode: 'GEMSHORT1' })).status).toBe(400);
  });

  it('pays gems once per player, stops at the gem budget and records them on the redemption', async () => {
    const campaignId = randomUUID();
    const d = await draft({ ...base, campaignId, gems: 5, budgetGems: 5, publicCode: 'GEMCODE01' });
    expect(d.status, JSON.stringify(d.body.error)).toBe(200);
    const r = await run({ action: 'redeem_activate', targetId: campaignId });
    expect(r.status).toBe('EXECUTED');

    const a = await player();
    const b = await player();
    const ra = await redeem(a.tok, 'GEMCODE01');
    expect(ra.status, JSON.stringify(ra.body.error)).toBe(200);
    expect(ra.body.data.gems).toBe(5);
    expect(await gems(a.id)).toBe(5);
    expect(reason(await redeem(a.tok, 'GEMCODE01'))).toBe('ALREADY_REDEEMED');
    expect(reason(await redeem(b.tok, 'GEMCODE01'))).toBe('EXHAUSTED');
    expect(await gems(b.id)).toBe(0);
    const [row] = await h.admin`SELECT gems FROM economy.redemptions WHERE campaign_id = ${campaignId}`;
    expect(row).toMatchObject({ gems: 5 });
    const [c] = await h.admin`SELECT gems_issued::int FROM economy.redeem_campaigns WHERE campaign_id = ${campaignId}`;
    expect(c).toMatchObject({ gems_issued: 5 });
    const hist = (await call(h, 'GET', '/v1/me/redeem/history', { token: a.tok, headers: ANDROID })).body.data
      .items as { gems?: number }[];
    expect(hist[0]?.gems).toBe(5);
    // active campaigns are frozen: gems, items and the gem budget cannot change, and issued gems only grow
    await expect(
      h.admin`UPDATE economy.redeem_campaigns SET gems = 50 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
    await expect(
      h.admin`UPDATE economy.redeem_campaigns SET budget_gems = 500 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
    await expect(
      h.admin`UPDATE economy.redeem_campaigns SET items = '["x"]'::jsonb WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
    await expect(
      h.admin`UPDATE economy.redeem_campaigns SET gems_issued = 0 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
  });
});
