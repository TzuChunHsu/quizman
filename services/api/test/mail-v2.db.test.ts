/**
 * Reward mailbox V2 (takeover spec §6, migration 0050) against real PostgreSQL: COHORT targeting, total budgets under
 * concurrent claims, lost responses, repeat delivery, the CMS report and preview, the player's claim history, account
 * deletion and the publish freeze. Every reward here is synthetic test currency in a throwaway database.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const ops1 = uid();
const ops2 = uid();
const support = uid();

beforeAll(async () => {
  // profiles get created_at from the database clock, so the API clock must be real time for audience cutoffs
  h = await setup('mail_v2', { start: Date.now() });
  await publishSynthetic(h, { releaseId: 'r-mail-v2', seq: 1 });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${ops1}, 'OPS'), (${ops2}, 'OPS'), (${support}, 'SUPPORT')`;
});
afterAll(async () => h?.close());

const draft = (b: Record<string, unknown>) =>
  signedCall(h, 'POST', '/internal/mail/drafts', { editedBy: support, ...b }, SECRETS.publishSigning);
const stats = async (id: string) =>
  (await signedCall(h, 'GET', `/internal/mail/campaigns/${id}`, undefined, SECRETS.publishSigning)).body.data;
const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'mail v2 test', params: {}, idempotencyKey: idemKey('adm'), ...b },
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

async function player(o: { guest?: boolean } = {}) {
  const id = uid();
  const tok = await token(h, id, { ...o, expInS: 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { id, tok };
}

async function publish(campaignId: string) {
  h.clock.t = Math.max(h.clock.t, Date.now());
  const r = await act({ action: 'mail_publish', targetId: campaignId, requestedBy: support });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  let status = r.body.data.status;
  for (const a of [ops1, ops2]) {
    if (status === 'EXECUTED') break;
    status = (await decide(r.body.data.requestId, a)).body.data.status;
  }
  expect(status).toBe('EXECUTED');
  return r.body.data.requestId as string;
}

async function send(b: Record<string, unknown>) {
  const campaignId = randomUUID();
  const d = await draft({ campaignId, ...b });
  expect(d.status, JSON.stringify(d.body.error)).toBe(200);
  await publish(campaignId);
  return campaignId;
}

const reward = { kind: 'EVENT_REWARD', title: '活動獎勵', body: '謝謝參加' };
const ids = async (tok: string) =>
  ((await call(h, 'GET', '/v1/me/mail', { token: tok })).body.data.items as { mailId: string }[]).map((i) => i.mailId);
const claim = (tok: string, id: string, key = idemKey('claim')) =>
  call(h, 'POST', `/v1/me/mail/${id}/claim`, { token: tok, idem: key });
const mailCoins = async (userId: string) =>
  Number(
    (
      await h.admin`SELECT coalesce(sum(delta), 0)::bigint AS s FROM economy.ledger
                    WHERE user_id = ${userId} AND source_type = 'MAIL_REWARD' AND currency = 'coins'`
    )[0]!.s,
  );

describe('drafts', () => {
  it('refuses a cohort without bounds, a cohort on another audience and budgets that cannot pay one player', async () => {
    const base = { campaignId: randomUUID(), ...reward, coins: 100 };
    const code = async (b: Record<string, unknown>) => (await draft({ ...base, ...b })).body.error?.code;
    expect(await code({ audience: 'COHORT' })).toBe('VALIDATION_FAILED');
    expect(await code({ audience: 'COHORT', cohort: {} })).toBe('VALIDATION_FAILED');
    expect(
      await code({
        audience: 'COHORT',
        cohort: { joinedFrom: '2026-12-10T00:00:00Z', joinedTo: '2026-12-01T00:00:00Z' },
      }),
    ).toBe('VALIDATION_FAILED');
    expect(await code({ audience: 'ALL_REGISTERED', cohort: { minLevel: 3 } })).toBe('VALIDATION_FAILED');
    expect(await code({ audience: 'ALL_REGISTERED', budgetCoins: 50 })).toBe('VALIDATION_FAILED'); // < one player
    expect(await code({ audience: 'ALL_REGISTERED', budgetCredits: 5 })).toBe('VALIDATION_FAILED'); // no credits
    // V8 (0053) allows gems; a gem budget still has to pay one player, and gems stay under the hard limit. Before 0053
    // gems are FEATURE_UNAVAILABLE (upgrade-paths.db.test.ts).
    expect(await code({ audience: 'ALL_REGISTERED', budgetGems: 5 })).toBe('VALIDATION_FAILED'); // no gems
    expect(await code({ audience: 'ALL_REGISTERED', gems: 10, budgetGems: 5 })).toBe('VALIDATION_FAILED'); // < one player
    expect(await code({ audience: 'ALL_REGISTERED', gems: 501 })).toBe('VALIDATION_FAILED'); // over MAIL_LIMITS.gems
    const ok = await draft({ ...base, audience: 'COHORT', cohort: { minLevel: 3 }, budgetCoins: 1_000 });
    expect(ok.body.data).toMatchObject({ status: 'DRAFT', revision: 1 });
  });
});

describe('COHORT targeting', () => {
  it('reaches registered players by level and sign-up window, never guests or accounts made after publishing', async () => {
    const veteran = await player();
    const rookie = await player();
    const guest = await player({ guest: true });
    const old = await player();
    await h.admin`UPDATE game.profiles SET level = 8 WHERE user_id IN (${veteran.id}, ${guest.id}, ${old.id})`;
    await h.admin`UPDATE game.profiles SET created_at = now() - interval '400 days' WHERE user_id = ${old.id}`;
    const campaignId = randomUUID();
    expect(
      (
        await draft({
          campaignId,
          ...reward,
          coins: 50,
          audience: 'COHORT',
          cohort: { minLevel: 5, joinedFrom: new Date(Date.now() - 30 * 86_400_000).toISOString() },
        })
      ).status,
    ).toBe(200);
    // the CMS preview of the draft: who it would reach now, and the most it could pay
    h.clock.t = Math.max(h.clock.t, Date.now());
    const preview = await stats(campaignId);
    expect(preview).toMatchObject({ status: 'DRAFT', eligible: 1, projected: { coins: 50, credits: 0 } });
    const requestId = await publish(campaignId);
    const [req] = await h.admin`SELECT params FROM ops.admin_action_requests WHERE request_id = ${requestId}`;
    expect(req!.params).toMatchObject({ audience: 'COHORT', minLevel: 5, coins: 50 });

    const late = await player();
    await h.admin`UPDATE game.profiles SET level = 9 WHERE user_id = ${late.id}`;
    expect(await ids(veteran.tok)).toContain(campaignId);
    for (const p of [rookie, guest, old, late]) {
      expect(await ids(p.tok)).not.toContain(campaignId);
      expect((await claim(p.tok, campaignId)).body.error?.code).toBe('NOT_FOUND'); // not probe-able
    }
    expect((await claim(veteran.tok, campaignId)).body.data).toMatchObject({ coins: 50, alreadyClaimed: false });
    expect(await mailCoins(veteran.id)).toBe(50);
  });
});

describe('campaign budget', () => {
  it('pays exactly the budget under concurrent claims and refuses the rest without paying', async () => {
    const players = await Promise.all(Array.from({ length: 24 }, () => player()));
    const campaignId = await send({ ...reward, coins: 100, audience: 'ALL_REGISTERED', budgetCoins: 700 });
    const results = await Promise.all(players.map((p) => claim(p.tok, campaignId)));
    const paid = results.filter((r) => r.status === 200 && r.body.data.coins === 100);
    const refused = results.filter((r) => r.body.error?.code === 'INVALID_STATE');
    expect(paid).toHaveLength(7);
    expect(refused).toHaveLength(players.length - 7);
    const [ledger] = await h.admin`
      SELECT coalesce(sum(l.delta), 0)::bigint AS s, count(*)::int AS n
      FROM economy.ledger l WHERE l.source_type = 'MAIL_REWARD' AND l.source_id LIKE ${campaignId + ':%'}`;
    expect(Number(ledger!.s)).toBe(700);
    expect(ledger!.n).toBe(7);
    const [spend] =
      await h.admin`SELECT coins_paid, claims FROM game.mail_campaign_spend WHERE campaign_id = ${campaignId}`;
    expect({ coins: Number(spend!.coins_paid), claims: spend!.claims }).toEqual({ coins: 700, claims: 7 });
    // the report agrees with the ledger
    expect(await stats(campaignId)).toMatchObject({
      status: 'PUBLISHED',
      claimed: 7,
      paid: { coins: 700, credits: 0 },
      budget: { coins: { total: 700, paid: 700, remaining: 0 }, credits: null },
    });
    // a refused player can still see the mail but never gets paid, however often they ask
    const late = players.find((_, i) => results[i]!.body.error?.code === 'INVALID_STATE')!;
    expect((await claim(late.tok, campaignId)).body.error?.code).toBe('INVALID_STATE');
    expect(await mailCoins(late.id)).toBe(0);
  });

  it('a lost response replays the same result and a new key cannot pay twice', async () => {
    const p = await player();
    const campaignId = await send({ ...reward, coins: 30, credits: 1, audience: 'ALL_REGISTERED', budgetCoins: 300 });
    const key = idemKey('lost');
    const first = await claim(p.tok, campaignId, key);
    expect(first.body.data).toMatchObject({ coins: 30, alreadyClaimed: false });
    const replay = await claim(p.tok, campaignId, key); // the app retries after the response was lost
    expect(replay.body.data).toEqual(first.body.data);
    const again = await claim(p.tok, campaignId); // a second device, a new key
    expect(again.body.data).toMatchObject({ coins: 30, alreadyClaimed: true });
    expect(await mailCoins(p.id)).toBe(30);
    const [spend] =
      await h.admin`SELECT coins_paid, claims FROM game.mail_campaign_spend WHERE campaign_id = ${campaignId}`;
    expect({ coins: Number(spend!.coins_paid), claims: spend!.claims }).toEqual({ coins: 30, claims: 1 });
  });

  it('claim-all skips a used-up budget and still pays the other mail', async () => {
    const a = await player();
    const b = await player();
    const tight = await send({ ...reward, coins: 40, audience: 'ALL_REGISTERED', budgetCoins: 40 });
    const open = await send({ ...reward, coins: 5, audience: 'ALL_REGISTERED' });
    expect((await claim(a.tok, tight)).status).toBe(200);
    const all = await call(h, 'POST', '/v1/me/mail/claim-all', { token: b.tok, idem: idemKey('all') });
    expect(all.body.data.failed).toContainEqual({ mailId: tight, code: 'INVALID_STATE' });
    expect(all.body.data.claimed.map((c: { mailId: string }) => c.mailId)).toContain(open);
  });
});

describe('repeat delivery, freeze and cancel', () => {
  it('a published campaign cannot be published, edited or re-budgeted again', async () => {
    const campaignId = await send({ ...reward, coins: 10, audience: 'ALL_REGISTERED', budgetCoins: 100 });
    const again = await act({ action: 'mail_publish', targetId: campaignId, requestedBy: support });
    expect(again.body.error?.code).toBe('INVALID_STATE');
    expect((await draft({ campaignId, ...reward, coins: 10, audience: 'ALL_REGISTERED' })).body.error?.code).toBe(
      'INVALID_STATE',
    );
    await expect(
      h.admin`UPDATE game.mail_campaigns SET budget_coins = 1000000 WHERE campaign_id = ${campaignId}`,
    ).rejects.toThrow(/can only be cancelled/);
  });

  it('cancelling stops new claims; claimed rewards and the report stay', async () => {
    const a = await player();
    const b = await player();
    const campaignId = await send({ ...reward, coins: 25, audience: 'ALL_REGISTERED', budgetCoins: 250 });
    expect((await claim(a.tok, campaignId)).status).toBe(200);
    const cancel = await act({ action: 'mail_cancel', targetId: campaignId, requestedBy: support });
    expect(cancel.body.data.status).toBe('EXECUTED');
    expect((await claim(b.tok, campaignId)).body.error?.code).toBe('NOT_FOUND');
    expect(await stats(campaignId)).toMatchObject({ status: 'CANCELLED', claimed: 1, paid: { coins: 25 } });
    // the reward stays in the player's history
    const hist = (await call(h, 'GET', '/v1/me/mail/history', { token: a.tok })).body.data;
    expect(hist.items.map((i: { mailId: string }) => i.mailId)).toContain(campaignId);
  });
});

describe('claim history', () => {
  it('lists claimed mail newest first, archived included, in keyset pages', async () => {
    const p = await player();
    // 33 claimed campaigns written directly (synthetic rows, no ledger): enough for two pages of 30
    const base = Date.now() - 3_600_000;
    for (let i = 0; i < 33; i++) {
      const id = randomUUID();
      await h.admin`
        INSERT INTO game.mail_campaigns (campaign_id, kind, title, body, coins, audience, status, created_by,
                                         publish_request, published_at, audience_cutoff)
        VALUES (${id}, 'EVENT_REWARD', ${'獎勵 ' + i}, '內容', 10, 'USER_LIST', 'PUBLISHED', 'test', 'synthetic',
                ${new Date(base)}, ${new Date(base)})`;
      await h.admin`
        INSERT INTO game.mail_state (campaign_id, user_id, read_at, claimed_at, archived_at, claim_result)
        VALUES (${id}, ${p.id}, ${new Date(base + i * 1000)}, ${new Date(base + i * 1000)},
                ${i % 2 ? new Date(base + i * 1000) : null},
                ${h.admin.json({ mailId: id, coins: 10, credits: { toFree: 1, toReserve: 0, pending: 1 } })})`;
    }
    const first = (await call(h, 'GET', '/v1/me/mail/history', { token: p.tok })).body.data;
    expect(first.items).toHaveLength(30);
    expect(first.items[0]).toMatchObject({ title: '獎勵 32', coins: 10, credits: 2 });
    expect(first.nextCursor).toBeTruthy();
    const second = (
      await call(h, 'GET', `/v1/me/mail/history?cursor=${encodeURIComponent(first.nextCursor)}`, { token: p.tok })
    ).body.data;
    expect(second.items.map((i: { title: string }) => i.title)).toEqual(['獎勵 2', '獎勵 1', '獎勵 0']);
    expect(second.nextCursor).toBeNull();
    expect((await call(h, 'GET', '/v1/me/mail/history?cursor=nope', { token: p.tok })).body.error?.code).toBe(
      'VALIDATION_FAILED',
    );
    // another player sees none of it
    const other = await player();
    expect((await call(h, 'GET', '/v1/me/mail/history', { token: other.tok })).body.data.items).toEqual([]);
  });
});

describe('account deletion', () => {
  it('a deleted account cannot see or claim mail, and nothing is paid to it', async () => {
    const p = await player();
    const campaignId = await send({ ...reward, coins: 15, audience: 'ALL_REGISTERED', budgetCoins: 150 });
    await h.admin`UPDATE game.profiles SET deleted_at = now() WHERE user_id = ${p.id}`;
    const r = await claim(p.tok, campaignId);
    expect(r.status).not.toBe(200);
    expect(await mailCoins(p.id)).toBe(0);
    const s = await stats(campaignId);
    expect(s.claimed).toBe(0);
  });
});
