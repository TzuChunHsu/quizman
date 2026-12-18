/**
 * Custom redemption codes (ADR 0027, migration 0048) against real PostgreSQL, through the real signed CMS routes,
 * the admin request/approval path and the authenticated player route:
 * - drafts and code batches store keyed digests only; raw codes never reach a table, the audit log or the
 *   idempotency store;
 * - activation runs what the server read, needs someone other than the requester, and refuses an edited draft;
 * - every gate (flag, keys, platform, guest, sign-in) and every rejection (invalid, not started, ended, paused,
 *   cancelled, exhausted, already redeemed, not eligible, disabled batch) plus the failure lockout;
 * - 100 and 1,000 concurrent redemptions: zero over-issuance and zero duplicate grants; a lost response replays;
 *   a pause that commits first wins; the database itself refuses over-issuance and edits after activation.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearConfigCache } from '../src/services/config-provider';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, type Harness } from './helpers';

const KEY_V1 = 'a1'.repeat(32);
const KEY_V2 = 'b2'.repeat(32);
let h: Harness;
const owner = randomUUID();
const ops1 = randomUUID();
const ops2 = randomUUID();
const support = randomUUID();
const ANDROID = { 'X-Client-Platform': 'android' };

beforeAll(async () => {
  h = await setup('redemption', {
    start: Date.now(),
    overrides: { redemptionKeys: { active: 2, keys: { 1: KEY_V1, 2: KEY_V2 } } },
  });
  // iOS off in the first release, so the gate test sees it denied; the last describe turns it on
  await publishSynthetic(h, {
    releaseId: 'r-redeem-1',
    seq: 1,
    config: { flags: { customRedeem: true, customRedeemIos: false } },
  });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops1}, 'OPS'), (${ops2}, 'OPS'), (${support}, 'SUPPORT')`;
}, 120_000);
afterAll(async () => h?.close());

const draft = (b: Record<string, unknown>) =>
  signedCall(h, 'POST', '/internal/redeem/drafts', { editedBy: ops1, ...b }, SECRETS.publishSigning);
const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'redeem test', params: {}, idempotencyKey: idemKey('adm'), ...b },
    SECRETS.publishSigning,
  );
const decide = (requestId: string, approver: string) =>
  signedCall(
    h,
    'POST',
    `/internal/admin/actions/${requestId}/decisions`,
    { approver, decision: 'APPROVE' },
    SECRETS.publishSigning,
  );
const batch = (campaignId: string, count: number, requestedBy = ops1) =>
  signedCall(
    h,
    'POST',
    `/internal/redeem/campaigns/${campaignId}/codes`,
    { count, requestedBy },
    SECRETS.publishSigning,
  );
const stats = async (campaignId: string) =>
  (await signedCall(h, 'GET', `/internal/redeem/campaigns/${campaignId}`, undefined, SECRETS.publishSigning)).body.data;

async function player(o: { guest?: boolean } = {}) {
  const id = randomUUID();
  const tok = await token(h, id, { ...o, expInS: 86_400 });
  const me = await call(h, 'GET', '/v1/me', { token: tok });
  expect(me.status, JSON.stringify(me.body.error)).toBe(200);
  return { id, tok };
}
async function players(n: number) {
  const out: { id: string; tok: string }[] = [];
  for (let i = 0; i < n; i += 50)
    out.push(...(await Promise.all(Array.from({ length: Math.min(50, n - i) }, () => player()))));
  return out;
}

const redeem = (tok: string, code: string, key = idemKey('rd'), headers: Record<string, string> = ANDROID) => (
  (h.clock.t = Math.max(h.clock.t, Date.now())),
  call(h, 'POST', '/v1/me/redeem', { token: tok, idem: key, body: { code }, headers })
);

/** Draft (+ optional code batch) + activation through approvals. Returns the campaign id (and raw codes). */
async function campaign(b: Record<string, unknown>, generate = 0) {
  const campaignId = randomUUID();
  const d = await draft({ campaignId, ...b });
  expect(d.status, JSON.stringify(d.body.error)).toBe(200);
  let codes: string[] = [];
  if (generate) {
    const g = await batch(campaignId, generate);
    expect(g.status, JSON.stringify(g.body.error)).toBe(200);
    codes = g.body.data.codes;
  }
  const r = await act({ action: 'redeem_activate', targetId: campaignId, requestedBy: ops1 });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  let status = r.body.data.status;
  for (const a of [ops2, owner]) {
    if (status === 'EXECUTED') break;
    status = (await decide(r.body.data.requestId, a)).body.data.status;
  }
  expect(status).toBe('EXECUTED');
  return { campaignId, codes };
}

const coins = async (userId: string) =>
  Number(
    (await h.admin`SELECT balance FROM economy.wallets WHERE user_id = ${userId} AND currency = 'coins'`)[0]?.balance ??
      0,
  );
const reason = (r: { body: { error: { details: unknown } | null } }) =>
  (r.body.error?.details as { reason?: string } | undefined)?.reason;

/** Every text the database holds that a raw code could leak into. */
async function leaks(raw: string) {
  const normal = raw.replace(/[ -]/g, '').toUpperCase();
  const [hit] = await h.admin<{ n: number }[]>`
    SELECT (
      (SELECT count(*) FROM ops.audit_log WHERE detail::text ILIKE ${'%' + normal + '%'}) +
      (SELECT count(*) FROM ops.idempotency_keys WHERE coalesce(response::text, '') ILIKE ${'%' + normal + '%'}
         OR payload_hash ILIKE ${'%' + normal + '%'}) +
      (SELECT count(*) FROM ops.admin_action_requests WHERE params::text ILIKE ${'%' + normal + '%'}
         OR coalesce(result::text, '') ILIKE ${'%' + normal + '%'}) +
      (SELECT count(*) FROM economy.redeem_codes WHERE digest ILIKE ${'%' + normal + '%'}) +
      (SELECT count(*) FROM economy.redemptions WHERE credit_result::text ILIKE ${'%' + normal + '%'})
    )::int AS n`;
  return hit!.n;
}

describe('CMS drafts, code batches and activation', () => {
  it('stores only keyed digests; the public code is never echoed, logged or kept', async () => {
    const campaignId = randomUUID();
    const raw = 'quiz-man-2027';
    const d = await draft({
      campaignId,
      codeType: 'PUBLIC',
      purpose: 'EVENT',
      title: '新年禮',
      coins: 100,
      budgetCoins: 10_000,
      publicCode: raw,
    });
    expect(d.status, JSON.stringify(d.body.error)).toBe(200);
    expect(JSON.stringify(d.body)).not.toMatch(/QUIZMAN2027/i);
    const [row] = await h.admin<{ key_version: number; digest: string }[]>`
      SELECT key_version, digest FROM economy.redeem_codes WHERE campaign_id = ${campaignId}`;
    expect(row!.key_version).toBe(2);
    expect(row!.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await leaks(raw)).toBe(0);
    // the same code text cannot belong to a second campaign
    const dup = await draft({
      campaignId: randomUUID(),
      codeType: 'PUBLIC',
      purpose: 'EVENT',
      title: 'x',
      coins: 1,
      budgetCoins: 1,
      publicCode: 'QUIZMAN 2027',
    });
    expect(dup.body.error?.code).toBe('CONFLICT');
  });

  it('refuses unsigned calls, non-staff editors, gems, zero rewards and budgets that cannot pay one redemption', async () => {
    const base = {
      campaignId: randomUUID(),
      codeType: 'PUBLIC',
      purpose: 'EVENT',
      title: 't',
      coins: 10,
      budgetCoins: 10,
    };
    const unsigned = await h.app.request('/internal/redeem/drafts', {
      method: 'POST',
      body: JSON.stringify({ ...base, editedBy: ops1 }),
    });
    expect(unsigned.status).toBe(401);
    expect((await draft({ ...base, editedBy: randomUUID() })).body.error?.code).toBe('FORBIDDEN');
    expect((await draft({ ...base, gems: 10 })).status).toBe(400);
    expect((await draft({ ...base, coins: 0 })).status).toBe(400);
    expect((await draft({ ...base, budgetCoins: 5 })).status).toBe(400);
    expect((await draft({ ...base, purpose: 'NEW_PLAYER' })).status).toBe(400);
    expect((await draft({ ...base, codeType: 'GENERATED', perPlayerLimit: 2 })).status).toBe(400);
    expect((await draft({ ...base, coins: 5001, budgetCoins: 6000 })).status).toBe(400);
  });

  it('activation runs what the server read, needs another person and refuses a draft edited after the request', async () => {
    const campaignId = randomUUID();
    const b = {
      campaignId,
      codeType: 'PUBLIC',
      purpose: 'COMMUNITY',
      title: '社群禮',
      coins: 50,
      budgetCoins: 500,
      publicCode: 'COMMUNITY01',
    };
    expect((await draft(b)).status).toBe(200);
    const r = await act({ action: 'redeem_activate', targetId: campaignId, requestedBy: ops1, params: { coins: 1 } });
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('PENDING');
    const [req] = await h.admin<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ops.admin_action_requests WHERE request_id = ${r.body.data.requestId}`;
    expect(req!.params).toMatchObject({ coins: 50, budgetCoins: 500, codeCount: 1, codeType: 'PUBLIC' });
    // the requester cannot approve their own request
    expect((await decide(r.body.data.requestId, ops1)).body.error?.code).toBe('FORBIDDEN');
    expect((await draft({ ...b, coins: 60, budgetCoins: 600 })).status).toBe(200);
    const late = await decide(r.body.data.requestId, ops2);
    expect(late.body.error?.code).toBe('CONFLICT');
    const [c] = await h.admin<
      { status: string }[]
    >`SELECT status FROM economy.redeem_campaigns WHERE campaign_id = ${campaignId}`;
    expect(c!.status).toBe('DRAFT');
    // SUPPORT cannot start a campaign, and a campaign without a code cannot be activated
    expect(
      (await act({ action: 'redeem_activate', targetId: campaignId, requestedBy: support })).body.error?.code,
    ).toBe('FORBIDDEN');
    const empty = randomUUID();
    await draft({
      campaignId: empty,
      codeType: 'GENERATED',
      purpose: 'PARTNER',
      title: 'p',
      coins: 10,
      budgetCoins: 100,
    });
    expect((await act({ action: 'redeem_activate', targetId: empty, requestedBy: ops1 })).body.error?.code).toBe(
      'INVALID_STATE',
    );
  });

  it('generated batches: single-use codes returned once, only OPS/OWNER, only while a draft, digests only', async () => {
    const campaignId = randomUUID();
    await draft({ campaignId, codeType: 'GENERATED', purpose: 'PARTNER', title: '合作', coins: 20, budgetCoins: 2000 });
    expect((await batch(campaignId, 5, support)).body.error?.code).toBe('FORBIDDEN');
    const g = await batch(campaignId, 25);
    expect(g.headers.get('Cache-Control')).toBe('no-store');
    const codes: string[] = g.body.data.codes;
    expect(codes).toHaveLength(25);
    expect(new Set(codes).size).toBe(25);
    for (const code of codes.slice(0, 5)) expect(await leaks(code)).toBe(0);
    const [n] = await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM economy.redeem_codes WHERE campaign_id = ${campaignId} AND single_use`;
    expect(n!.n).toBe(25);
    const [audit] = await h.admin<{ detail: Record<string, unknown> }[]>`
      SELECT detail FROM ops.audit_log WHERE action = 'redeem:codes_generated' AND target = ${campaignId}`;
    expect(audit!.detail).toMatchObject({ count: 25 });

    // a batch whose download was lost is listed by id (never by code) and can be disabled before activation
    const listed = (await stats(campaignId)) as { batches: { batchId: string; codes: number; disabled: number }[] };
    expect(listed.batches).toEqual([
      expect.objectContaining({ batchId: g.body.data.batchId, codes: 25, used: 0, disabled: 0 }),
    ]);
    expect(JSON.stringify(listed)).not.toContain(codes[0]);
    const off = await signedCall(
      h,
      'POST',
      `/internal/redeem/campaigns/${campaignId}/batches/${g.body.data.batchId}/disable`,
      { requestedBy: ops1 },
      SECRETS.publishSigning,
    );
    expect(off.body.data).toMatchObject({ disabled: 25 });
    expect(((await stats(campaignId)) as typeof listed).batches[0]).toMatchObject({ disabled: 25 });
  });
});

describe('player gates', () => {
  it('flag, keys, platform, guest and sign-in all deny before a code is looked at', async () => {
    const { codes } = await campaign(
      { codeType: 'GENERATED', purpose: 'EVENT', title: '閘門', coins: 10, budgetCoins: 100 },
      1,
    );
    const p = await player();
    expect(
      (await call(h, 'POST', '/v1/me/redeem', { idem: idemKey(), body: { code: codes[0] }, headers: ANDROID })).status,
    ).toBe(401);
    expect((await redeem(p.tok, codes[0]!, idemKey(), { 'X-Client-Platform': 'ios' })).body.error?.code).toBe(
      'FEATURE_UNAVAILABLE',
    );
    expect((await redeem(p.tok, codes[0]!, idemKey(), {})).body.error?.code).toBe('FEATURE_UNAVAILABLE');
    const g = await player({ guest: true });
    expect((await redeem(g.tok, codes[0]!)).body.error?.code).toBe('GUEST_NOT_ALLOWED');
    // the redemption route needs an Idempotency-Key
    expect(
      (await call(h, 'POST', '/v1/me/redeem', { token: p.tok, body: { code: codes[0] }, headers: ANDROID })).status,
    ).toBe(400);
    // no keys configured: unavailable whatever the flag says
    const keys = h.deps.redemptionKeys;
    h.deps.redemptionKeys = null;
    expect((await redeem(p.tok, codes[0]!)).body.error?.code).toBe('FEATURE_UNAVAILABLE');
    h.deps.redemptionKeys = keys;
    // the kill switch (disable-only runtime flag) closes it at once
    await h.admin`INSERT INTO ops.runtime_flags (flag, enabled, reason, set_by, expires_at)
                  VALUES ('customRedeem', false, 'test', 'test', ${new Date(Date.now() + 3_600_000)})`;
    clearConfigCache();
    expect((await redeem(p.tok, codes[0]!)).body.error?.code).toBe('MODE_DISABLED');
    await h.admin`DELETE FROM ops.runtime_flags WHERE flag = 'customRedeem'`;
    clearConfigCache();
    expect((await redeem(p.tok, codes[0]!)).status).toBe(200);
  });
});

describe('redeeming', () => {
  it('pays once from the approved campaign; replays, second keys and old key versions never pay twice', async () => {
    const campaignId = randomUUID();
    // a code stored under key version 1 keeps working after the rotation to version 2
    await draft({
      campaignId,
      codeType: 'PUBLIC',
      purpose: 'EVENT',
      title: '週年慶',
      coins: 300,
      credits: 2,
      budgetCoins: 30_000,
      budgetCredits: 200,
    });
    const { digestRedemptionCode } = await import('../src/services/redemption-code');
    const d1 = await digestRedemptionCode(KEY_V1, 1, 'ANNIV2027X');
    await h.admin`INSERT INTO economy.redeem_codes (key_version, digest, campaign_id, batch_id, single_use) VALUES (1, ${d1}, ${campaignId}, ${randomUUID()}, false)`;
    await h.admin`UPDATE economy.redeem_campaigns SET code_count = 1 WHERE campaign_id = ${campaignId}`;
    const r = await act({ action: 'redeem_activate', targetId: campaignId, requestedBy: ops1 });
    expect((await decide(r.body.data.requestId, ops2)).body.data.status).toBe('EXECUTED');

    const p = await player();
    const start = await coins(p.id);
    const key = idemKey('pay');
    const ok = await redeem(p.tok, 'anniv-2027-x', key);
    expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
    expect(ok.body.data).toMatchObject({ title: '週年慶', coins: 300 });
    expect(ok.body.data.credits.toFree + ok.body.data.credits.toReserve + ok.body.data.credits.pending).toBe(2);
    // response lost: the same key replays the stored answer and pays nothing more
    const replay = await redeem(p.tok, 'ANNIV2027X', key);
    expect(replay.headers.get('Idempotent-Replayed')).toBe('true');
    expect(replay.body.data.redemptionId).toBe(ok.body.data.redemptionId);
    // a new key (the app restarted and the player typed it again) is a duplicate, not a second grant
    const again = await redeem(p.tok, 'ANNIV2027X');
    expect(again.body.error?.code).toBe('ALREADY_OWNED');
    expect(reason(again)).toBe('ALREADY_REDEEMED');
    expect(await coins(p.id)).toBe(start + 300);
    const ledger =
      await h.admin`SELECT delta, source_id FROM economy.ledger WHERE user_id = ${p.id} AND source_type = 'REDEEM'`;
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.source_id).toBe(ok.body.data.redemptionId);
    const credits =
      await h.admin`SELECT 1 FROM economy.play_credit_ledger WHERE user_id = ${p.id} AND source_type = 'REDEEM'`;
    expect(credits.length).toBeGreaterThan(0);
    const hist = await call(h, 'GET', '/v1/me/redeem/history', { token: p.tok, headers: ANDROID });
    expect(hist.body.data.items).toEqual([expect.objectContaining({ title: '週年慶', coins: 300, credits: 2 })]);
    expect(await leaks('ANNIV2027X')).toBe(0);
    expect(await stats(campaignId)).toMatchObject({ redeemed: 1, players: 1, coinsIssued: 300, coinsLeft: 29_700 });
  });

  it('rejects invalid, not started, ended, paused, cancelled, exhausted, ineligible and disabled codes', async () => {
    // a fresh player per check: five rejections lock a player out (tested below)
    const fresh = async () => (await player()).tok;
    const p = { tok: '' };
    p.tok = await fresh();
    const bad = await redeem(p.tok, 'NOSUCHCODE99');
    expect([bad.body.error?.code, reason(bad)]).toEqual(['NOT_FOUND', 'INVALID']);
    expect(reason(await redeem(p.tok, '!!'))).toBe('INVALID');

    const now = Date.now();
    const later = await campaign(
      {
        codeType: 'GENERATED',
        purpose: 'EVENT',
        title: '未開始',
        coins: 5,
        budgetCoins: 50,
        startsAt: new Date(now + 86_400_000).toISOString(),
      },
      1,
    );
    expect(reason(await redeem(await fresh(), later.codes[0]!))).toBe('NOT_STARTED');

    const ending = await campaign(
      {
        codeType: 'GENERATED',
        purpose: 'EVENT',
        title: '已結束',
        coins: 5,
        budgetCoins: 50,
        endsAt: new Date(now + 60_000).toISOString(),
      },
      1,
    );
    h.clock.advance(120_000);
    const ended = await redeem(await fresh(), ending.codes[0]!);
    expect([ended.body.error?.code, reason(ended)]).toEqual(['EXPIRED', 'ENDED']);
    h.clock.t = Date.now();

    const paused = await campaign(
      { codeType: 'GENERATED', purpose: 'EVENT', title: '暫停', coins: 5, budgetCoins: 50 },
      2,
    );
    expect(
      (await act({ action: 'redeem_pause', targetId: paused.campaignId, requestedBy: support })).body.data.status,
    ).toBe('EXECUTED');
    p.tok = await fresh();
    expect(reason(await redeem(p.tok, paused.codes[0]!))).toBe('PAUSED');
    // resuming needs a second person
    const res = await act({ action: 'redeem_resume', targetId: paused.campaignId, requestedBy: ops1 });
    expect(res.body.data.status).toBe('PENDING');
    expect((await decide(res.body.data.requestId, ops2)).body.data.status).toBe('EXECUTED');
    expect((await redeem(p.tok, paused.codes[0]!)).status).toBe(200);
    expect(
      (await act({ action: 'redeem_cancel', targetId: paused.campaignId, requestedBy: support })).body.data.status,
    ).toBe('EXECUTED');
    const q = await player();
    expect(reason(await redeem(q.tok, paused.codes[1]!))).toBe('ENDED');
    // a cancelled campaign never runs again
    expect((await act({ action: 'redeem_resume', targetId: paused.campaignId, requestedBy: ops1 })).status).toBe(201);

    const single = await campaign(
      { codeType: 'GENERATED', purpose: 'PARTNER', title: '單次', coins: 5, budgetCoins: 50 },
      1,
    );
    expect((await redeem(q.tok, single.codes[0]!)).status).toBe(200);
    const taken = await redeem(await fresh(), single.codes[0]!);
    expect([taken.body.error?.code, reason(taken)]).toEqual(['INVALID_STATE', 'EXHAUSTED']);

    const newbie = await campaign(
      {
        codeType: 'GENERATED',
        purpose: 'NEW_PLAYER',
        title: '新手',
        coins: 5,
        budgetCoins: 50,
        newPlayerMaxAgeDays: 7,
      },
      1,
    );
    await h.admin`UPDATE game.profiles SET created_at = now() - interval '30 days' WHERE user_id = ${q.id}`;
    const old = await redeem(q.tok, newbie.codes[0]!);
    expect([old.body.error?.code, reason(old)]).toEqual(['FORBIDDEN', 'NOT_ELIGIBLE']);

    const leaked = randomUUID();
    await draft({
      campaignId: leaked,
      codeType: 'GENERATED',
      purpose: 'PARTNER',
      title: '外洩',
      coins: 5,
      budgetCoins: 50,
    });
    const g = await batch(leaked, 2);
    const off = await signedCall(
      h,
      'POST',
      `/internal/redeem/campaigns/${leaked}/batches/${g.body.data.batchId}/disable`,
      { requestedBy: support },
      SECRETS.publishSigning,
    );
    expect(off.body.data.disabled).toBe(2);
    const r = await act({ action: 'redeem_activate', targetId: leaked, requestedBy: ops1 });
    await decide(r.body.data.requestId, ops2);
    const w = await player();
    expect(reason(await redeem(w.tok, g.body.data.codes[0]))).toBe('INVALID');
  });

  it('locks a player out after five rejected codes in the window', async () => {
    const p = await player();
    for (let i = 0; i < 5; i++) expect(reason(await redeem(p.tok, `WRONGCODE${i}X`))).toBe('INVALID');
    const locked = await redeem(p.tok, 'WRONGCODE9X');
    expect(locked.body.error?.code).toBe('RATE_LIMITED');
  });

  it('a deleted account cannot redeem and keeps its redemption records', async () => {
    const { codes } = await campaign(
      { codeType: 'GENERATED', purpose: 'EVENT', title: '刪除', coins: 5, budgetCoins: 50 },
      2,
    );
    const p = await player();
    expect((await redeem(p.tok, codes[0]!)).status).toBe(200);
    await h.admin`UPDATE game.profiles SET deleted_at = now() WHERE user_id = ${p.id}`;
    expect((await redeem(p.tok, codes[1]!)).status).toBe(401);
    const rows = await h.admin`SELECT 1 FROM economy.redemptions WHERE user_id = ${p.id}`;
    expect(rows).toHaveLength(1);
  });
});

describe('concurrency and integrity', () => {
  it('100 concurrent players on a 40-use code: exactly 40 grants, no duplicates, budget respected', async () => {
    const { campaignId } = await campaign({
      codeType: 'PUBLIC',
      purpose: 'COMMUNITY',
      title: '限量',
      coins: 25,
      budgetCoins: 1000,
      totalLimit: 40,
      publicCode: 'LIMITED40X',
    });
    const ps = await players(100);
    const res = await Promise.all(ps.map((p) => redeem(p.tok, 'LIMITED40X')));
    const ok = res.filter((r) => r.status === 200);
    expect(ok).toHaveLength(40);
    expect(res.filter((r) => r.status !== 200).every((r) => reason(r) === 'EXHAUSTED')).toBe(true);
    const [sum] = await h.admin<{ n: number; total: number; users: number }[]>`
      SELECT count(*)::int AS n, coalesce(sum(l.delta), 0)::int AS total, count(DISTINCT l.user_id)::int AS users
      FROM economy.ledger l JOIN economy.redemptions r ON r.redemption_id::text = l.source_id
      WHERE l.source_type = 'REDEEM' AND r.campaign_id = ${campaignId}`;
    expect(sum).toEqual({ n: 40, total: 1000, users: 40 });
    expect(await stats(campaignId)).toMatchObject({ redeemed: 40, coinsIssued: 1000, coinsLeft: 0 });
  }, 120_000);

  it('1,000 concurrent redemptions: 200 single-use codes each raced by five players, then a 600-use public code', async () => {
    const gen = await campaign(
      { codeType: 'GENERATED', purpose: 'PARTNER', title: '千人', coins: 10, budgetCoins: 2000 },
      200,
    );
    const ps = await players(1000);
    const res = await Promise.all(ps.map((p, i) => redeem(p.tok, gen.codes[i % 200]!)));
    expect(res.filter((r) => r.status === 200)).toHaveLength(200);
    expect(res.every((r) => r.status === 200 || ['EXHAUSTED', 'ALREADY_REDEEMED'].includes(reason(r) ?? ''))).toBe(
      true,
    );
    const [g] = await h.admin<{ uses: number; codes: number; over: number }[]>`
      SELECT count(*)::int AS uses, count(DISTINCT code_digest)::int AS codes,
             (SELECT count(*)::int FROM economy.redeem_codes WHERE campaign_id = ${gen.campaignId} AND used_count > 1) AS over
      FROM economy.redemptions WHERE campaign_id = ${gen.campaignId}`;
    expect(g).toEqual({ uses: 200, codes: 200, over: 0 });

    const pub = await campaign({
      codeType: 'PUBLIC',
      purpose: 'EVENT',
      title: '六百',
      coins: 3,
      budgetCoins: 1800,
      totalLimit: 600,
      publicCode: 'SIXHUNDRED',
    });
    const res2 = await Promise.all(ps.map((p) => redeem(p.tok, 'SIXHUNDRED')));
    expect(res2.filter((r) => r.status === 200)).toHaveLength(600);
    const [dups] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM (SELECT user_id FROM economy.redemptions WHERE campaign_id = ${pub.campaignId}
                                      GROUP BY user_id HAVING count(*) > 1) d`;
    expect(dups!.n).toBe(0);
    expect(await stats(pub.campaignId)).toMatchObject({ redeemed: 600, coinsIssued: 1800, players: 600 });
  }, 300_000);

  it('a pause that commits first wins every redemption waiting on the campaign', async () => {
    const { campaignId } = await campaign({
      codeType: 'PUBLIC',
      purpose: 'EVENT',
      title: '搶暫停',
      coins: 1,
      budgetCoins: 100,
      publicCode: 'PAUSEWINS1',
    });
    const ps = await players(20);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const locker = h.admin.begin(async (tx) => {
      await tx`SELECT 1 FROM economy.redeem_campaigns WHERE campaign_id = ${campaignId} FOR UPDATE`;
      await held;
      await tx`UPDATE economy.redeem_campaigns SET status = 'PAUSED', paused_at = now() WHERE campaign_id = ${campaignId}`;
    });
    const pending = Promise.all(ps.map((p) => redeem(p.tok, 'PAUSEWINS1')));
    await new Promise((r) => setTimeout(r, 500));
    release();
    await locker;
    const res = await pending;
    expect(res.every((r) => reason(r) === 'PAUSED')).toBe(true);
    expect(await stats(campaignId)).toMatchObject({ redeemed: 0 });
  });

  it('the database refuses over-issuance, edits after activation and changes to redemption records', async () => {
    const { campaignId } = await campaign({
      codeType: 'PUBLIC',
      purpose: 'EVENT',
      title: '守門',
      coins: 1,
      budgetCoins: 2,
      totalLimit: 2,
      publicCode: 'DBGUARD01',
    });
    await expect(
      h.api`UPDATE economy.redeem_campaigns SET redeemed_count = 3 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
    await expect(
      h.api`UPDATE economy.redeem_campaigns SET coins_issued = 3 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow();
    await expect(
      h.api`UPDATE economy.redeem_campaigns SET coins = 99 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow(/can only be paused/);
    const p = await player();
    expect((await redeem(p.tok, 'DBGUARD01')).status).toBe(200);
    await expect(h.api`UPDATE economy.redemptions SET coins = 99 WHERE campaign_id = ${campaignId}`).rejects.toThrow();
    await expect(h.api`DELETE FROM economy.redemptions WHERE campaign_id = ${campaignId}`).rejects.toThrow();
    // players never read these tables directly
    await expect(
      h.admin.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        await tx`SELECT 1 FROM economy.redeem_codes LIMIT 1`;
      }),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('iOS (flags.customRedeemIos, Owner decision 2026-12-18)', () => {
  it('serves iOS clients once the release turns customRedeemIos on, and still refuses unknown platforms', async () => {
    const { codes } = await campaign(
      { codeType: 'GENERATED', purpose: 'EVENT', title: 'iOS 開放', coins: 7, budgetCoins: 70 },
      2,
    );
    const p = await player();
    const IOS = { 'X-Client-Platform': 'ios' };
    expect((await redeem(p.tok, codes[0]!, idemKey(), IOS)).body.error?.code).toBe('FEATURE_UNAVAILABLE');
    await publishSynthetic(
      h,
      { releaseId: 'r-redeem-ios', seq: 2, config: { flags: { customRedeem: true, customRedeemIos: true } } },
      'r-redeem-1',
    );
    const start = await coins(p.id);
    const ok = await redeem(p.tok, codes[0]!, idemKey(), IOS);
    expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
    expect(await coins(p.id)).toBe(start + 7);
    expect((await redeem(p.tok, codes[1]!, idemKey(), { 'X-Client-Platform': 'web' })).body.error?.code).toBe(
      'FEATURE_UNAVAILABLE',
    );
  });
});
