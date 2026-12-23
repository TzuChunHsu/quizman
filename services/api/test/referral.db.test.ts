/**
 * 好友集結大作戰 referral campaign (SOC-06..09, migration 0059, services/referral.ts) against real PostgreSQL through the
 * player routes, the signed CMS routes and the admin request/approval path:
 * - a code binds only after preview and confirmation, inside the late-entry window, once, never to yourself, never
 *   backwards or in a circle, and never makes the two players friends;
 * - activation runs the stored draft with reward mails the server checked (published, USER_LIST, budgets),
 *   needs two other people, and refuses an edited draft;
 * - qualification counts server-settled games on distinct Taipei days, waits for a linked account, pays each reward
 *   exactly once (also under concurrency) through the official mailbox, caps milestones, and sends bursts of binds
 *   to the review queue instead of paying; suspending stops payment; a binding outside a campaign pays nothing.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dayKey } from '@ka/shared';
import { evaluate, referralTick } from '../src/services/referral';
import { loadActiveConfig } from '../src/services/config-provider';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, type Harness } from './helpers';

let h: Harness;
const owner = randomUUID();
const ops1 = randomUUID();
const ops2 = randomUUID();
const DAY = 86_400_000;

beforeAll(async () => {
  h = await setup('referral', { start: Date.now() });
  await publishSynthetic(h, {
    releaseId: 'r-ref-1',
    seq: 1,
    config: { flags: { friends: true, referrals: true } },
  });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops1}, 'OPS'), (${ops2}, 'OPS')`;
}, 120_000);
afterAll(async () => h?.close());

interface P {
  id: string;
  tok: string;
  code: string;
}
async function player(o: { guest?: boolean } = {}): Promise<P> {
  const id = randomUUID();
  const tok = await token(h, id, { ...o, expInS: 30 * 86_400 });
  const me = await call(h, 'GET', '/v1/referral', { token: tok });
  expect(me.status, JSON.stringify(me.body.error)).toBe(200);
  return { id, tok, code: me.body.data.code };
}
const status = async (p: P) => (await call(h, 'GET', '/v1/referral', { token: p.tok })).body.data;
const preview = (p: P, code: string) => call(h, 'POST', '/v1/referral/preview', { token: p.tok, body: { code } });
const bind = (p: P, code: string, key = idemKey('bind')) =>
  call(h, 'POST', '/v1/referral/bind', { token: p.tok, body: { code, confirm: true }, idem: key });

const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'referral test', params: {}, idempotencyKey: idemKey('adm'), ...b },
    SECRETS.publishSigning,
  );
const decideAction = (requestId: string, approver: string) =>
  signedCall(
    h,
    'POST',
    `/internal/admin/actions/${requestId}/decisions`,
    { approver, decision: 'APPROVE' },
    SECRETS.publishSigning,
  );
async function run(action: string, targetId: string) {
  const r = await act({ action, targetId, requestedBy: ops1 });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  let s = r.body.data.status;
  for (const a of [ops2, owner]) {
    if (s === 'EXECUTED') break;
    const d = await decideAction(r.body.data.requestId, a);
    expect(d.status, JSON.stringify(d.body.error)).toBeLessThan(300);
    s = d.body.data.status;
  }
  return s as string;
}

/** A published USER_LIST reward mail with a budget (as mail_publish would leave it). */
async function rewardMail(o: { coins?: number; gems?: number; gemBudget?: number | null; published?: boolean } = {}) {
  const id = randomUUID();
  await h.admin`
    INSERT INTO game.mail_campaigns (campaign_id, kind, title, body, coins, credits, gems, audience, status,
      created_by, publish_request, published_at, budget_coins, budget_gems)
    VALUES (${id}, 'EVENT_REWARD', '邀請獎勵', '謝謝你邀請朋友', ${o.coins ?? 100}, 0, ${o.gems ?? 0}, 'USER_LIST',
      ${o.published === false ? 'DRAFT' : 'PUBLISHED'}, 'test', ${o.published === false ? null : 'req'},
      ${o.published === false ? null : new Date()}, 100000, ${o.gems ? (o.gemBudget === undefined ? 1000 : o.gemBudget) : null})`;
  return id;
}

const draft = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/referral/drafts',
    {
      editedBy: ops1,
      title: '好友集結大作戰',
      rulesText: '邀請朋友一起玩，達成條件後雙方都能從官方信箱領取獎勵。',
      startsAt: new Date(h.clock.now() - DAY).toISOString(),
      endsAt: new Date(h.clock.now() + 60 * DAY).toISOString(),
      qualifyMinGames: 3,
      qualifyMinDays: 2,
      qualifyWindowDays: 30,
      maxRewardedInvites: 50,
      reviewBindsPerDay: 10,
      inviteeMailCampaign: null,
      milestones: [],
      ...b,
    },
    SECRETS.publishSigning,
  );

/** A finished, settled solo run with at least one correct answer, settled at `at`. */
async function game(userId: string, at: number) {
  const release = (await h.admin`SELECT release_id FROM content.releases LIMIT 1`)[0]!.release_id as string;
  await h.admin`
    INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, release_id, config_hash, ruleset, state,
      engine_state, started_at, finished_at, settled_at, correct)
    VALUES (${randomUUID()}, ${userId}, 'CLASSIC', 'MULTIPLE_CHOICE', ${release}, 'test', 'test', 'FINISHED',
      '{}'::jsonb, ${new Date(at - 60_000)}, ${new Date(at)}, ${new Date(at)}, 3)`;
}
const cfg = async () => (await loadActiveConfig(h.api, h.clock.now(), { fresh: true })).config;

describe('binding rules (no campaign yet)', () => {
  it('previews, then binds once after confirmation, and never makes friends', async () => {
    const inviter = await player();
    const me = await player();
    const pv = await preview(me, inviter.code.toLowerCase());
    expect(pv.status, JSON.stringify(pv.body.error)).toBe(200);
    expect(pv.body.data.nickname).toMatch(/^玩家/);
    // without confirm: true nothing binds
    const noConfirm = await call(h, 'POST', '/v1/referral/bind', {
      token: me.tok,
      body: { code: inviter.code },
      idem: idemKey('nc'),
    });
    expect(noConfirm.status).toBe(400);
    expect((await status(me)).myInviter).toBeNull();

    const b = await bind(me, inviter.code);
    expect(b.status, JSON.stringify(b.body.error)).toBe(200);
    expect(b.body.data.bound).toBe(true);
    expect((await bind(me, inviter.code)).body.data.replayed).toBe(true);
    const other = await player();
    expect((await bind(me, other.code)).body.error?.details).toMatchObject({ reason: 'ALREADY_BOUND' });
    const [{ n } = { n: -1 }] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM game.friendships WHERE ${me.id} IN (user_lo, user_hi)`;
    expect(n).toBe(0);
    // outside a campaign the binding is kept but pays nothing
    const [row] = await h.admin<{ campaign_id: string | null }[]>`
      SELECT campaign_id FROM game.referral_bindings WHERE invitee_id = ${me.id}`;
    expect(row!.campaign_id).toBeNull();
    expect((await status(inviter)).campaign).toBeNull();
  });

  it('refuses self, reverse pairs, circles, unknown codes and a closed window', async () => {
    const a = await player();
    expect((await bind(a, a.code)).body.error?.details).toMatchObject({ reason: 'SELF' });
    const b = await player();
    expect((await bind(b, a.code)).status).toBe(200);
    expect((await bind(a, b.code)).body.error?.details).toMatchObject({ reason: 'REVERSE_PAIR' });
    const c = await player();
    expect((await bind(c, b.code)).status).toBe(200);
    expect((await preview(a, c.code)).body.error?.details).toMatchObject({ reason: 'CYCLE' });
    expect((await preview(a, 'ZZZZZZZZ')).status).toBe(404);

    const late = await player();
    await h.admin`UPDATE game.profiles SET created_at = now() - interval '8 days' WHERE user_id = ${late.id}`;
    expect((await preview(late, a.code)).body.error?.details).toMatchObject({ reason: 'WINDOW_CLOSED' });
    expect((await status(late)).canBind).toMatchObject({ allowed: false, reason: 'WINDOW_CLOSED' });
  });

  it('rate limits bind attempts per day', async () => {
    const a = await player();
    for (let i = 0; i < 10; i++) await preview(a, 'ZZZZZZZZ');
    expect((await preview(a, 'ZZZZZZZZ')).body.error?.code).toBe('RATE_LIMITED');
  });
});

describe('campaign activation', () => {
  it('refuses reward mails that are not published or lack a budget for their 汪鑽', async () => {
    const unpublished = await rewardMail({ published: false });
    const gems = await rewardMail({ gems: 10, gemBudget: null });
    for (const mail of [unpublished, gems]) {
      const id = randomUUID();
      expect((await draft({ campaignId: id, inviteeMailCampaign: mail })).status).toBe(200);
      const r = await act({ action: 'referral_activate', targetId: id, requestedBy: ops1 });
      expect(r.body.error?.code).toBe('VALIDATION_FAILED');
    }
  });

  it('runs the stored draft after two approvals and refuses an edited one', async () => {
    const inviteeMail = await rewardMail({ coins: 200, gems: 10 });
    const m1 = await rewardMail({ coins: 300 });
    const m3 = await rewardMail({ coins: 500 });
    const id = randomUUID();
    const d1 = await draft({
      campaignId: id,
      inviteeMailCampaign: inviteeMail,
      milestones: [
        { count: 1, mailCampaignId: m1 },
        { count: 3, mailCampaignId: m3 },
      ],
      maxRewardedInvites: 2,
      reviewBindsPerDay: 3,
    });
    expect(d1.status, JSON.stringify(d1.body.error)).toBe(200);
    // edited after the request: the approval no longer matches
    const r = await act({ action: 'referral_activate', targetId: id, requestedBy: ops1 });
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    const [stored] = await h.admin<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ops.admin_action_requests WHERE request_id = ${r.body.data.requestId}`;
    expect(stored!.params).toMatchObject({ revision: 1, maxRewardedInvites: 2, inviteeMail: inviteeMail });
    await draft({
      campaignId: id,
      inviteeMailCampaign: inviteeMail,
      milestones: [
        { count: 1, mailCampaignId: m1 },
        { count: 3, mailCampaignId: m3 },
      ],
      maxRewardedInvites: 2,
      reviewBindsPerDay: 3,
    });
    let s = r.body.data.status;
    let last: Awaited<ReturnType<typeof decideAction>> | null = null;
    for (const a of [ops2, owner]) {
      if (s !== 'PENDING') break;
      last = await decideAction(r.body.data.requestId, a);
      s = last.body.data?.status ?? last.body.error?.code;
    }
    expect(JSON.stringify(last?.body)).toMatch(/CONFLICT|FAILED/);
    expect(await run('referral_activate', id)).toBe('EXECUTED');
    const [c] = await h.admin<
      { status: string }[]
    >`SELECT status FROM game.referral_campaigns WHERE campaign_id = ${id}`;
    expect(c!.status).toBe('ACTIVE');
    // only status changes after activation, in the database itself
    await expect(h.admin`UPDATE game.referral_campaigns SET title = 'x' WHERE campaign_id = ${id}`).rejects.toThrow();
    const edit = await draft({ campaignId: id, inviteeMailCampaign: inviteeMail });
    expect(edit.body.error?.code, JSON.stringify(edit.body.error)).toBe('INVALID_STATE');
  });
});

describe('qualification and rewards', () => {
  it('counts settled games on distinct days, waits for a linked account and pays each reward once', async () => {
    const inviter = await player();
    const me = await player({ guest: true });
    expect((await bind(me, inviter.code)).status).toBe(200);
    // Start the games early in a reward-timezone day, so the first two always share a day and the third is on the
    // next one, whatever time of day the suite runs.
    const tz = (await cfg()).global.rewardTimezone;
    let t0 = h.clock.now();
    while (
      dayKey(t0 + 3_600_000, tz) !== dayKey(t0 + 3 * 3_600_000, tz) ||
      dayKey(t0 + 25 * 3_600_000, tz) === dayKey(t0 + 3_600_000, tz)
    )
      t0 += 3_600_000;
    await game(me.id, t0 + 3_600_000);
    await game(me.id, t0 + 2 * 3_600_000);
    h.clock.t = t0 + 3 * 3_600_000;
    // two games on one day: not yet
    expect((await status(me)).myInviter.progress).toMatchObject({ games: 2, days: 1 });
    await game(me.id, t0 + 25 * 3_600_000);
    h.clock.t = t0 + 26 * 3_600_000;
    // enough games, but a guest: waits for a linked account
    expect((await status(me)).myInviter.progress).toMatchObject({ games: 3, days: 2, reason: 'LINK_REQUIRED' });
    await h.admin`UPDATE game.profiles SET is_guest = false WHERE user_id = ${me.id}`;

    const config = await cfg();
    const out = await Promise.all(Array.from({ length: 8 }, () => evaluate(h.api, config, me.id, h.clock.now())));
    expect(out.filter((o) => o.state === 'QUALIFIED')).toHaveLength(1);
    const rewards = await h.admin<{ user_id: string; reward_key: string; mail_campaign_id: string }[]>`
      SELECT user_id, reward_key, mail_campaign_id FROM game.referral_rewards
      WHERE user_id IN (${me.id}, ${inviter.id}) ORDER BY reward_key`;
    expect(rewards.map((r) => `${r.user_id === me.id ? 'me' : 'inviter'}:${r.reward_key}`)).toEqual([
      'me:INVITEE',
      'inviter:MILESTONE:1',
    ]);
    // the rewards arrive as official mail the players claim through the mailbox
    for (const r of rewards) {
      const [{ n } = { n: -1 }] = await h.admin<{ n: number }[]>`
        SELECT count(*)::int AS n FROM game.mail_recipients WHERE campaign_id = ${r.mail_campaign_id} AND user_id = ${r.user_id}`;
      expect(n).toBe(1);
    }
    const mine = await call(h, 'GET', '/v1/me/mail', { token: me.tok });
    expect(mine.body.data.items.map((i: { mailId: string }) => i.mailId)).toContain(
      rewards.find((r) => r.user_id === me.id)!.mail_campaign_id,
    );
    const s = await status(inviter);
    expect(s).toMatchObject({ invited: 1, qualified: 1 });
    expect(s.campaign.milestones[0]).toMatchObject({ count: 1, reached: true, granted: true });
    expect(s.campaign.milestones[0].prize.coins + s.campaign.milestones[0].prize.credits).toBeGreaterThan(0);
    // the reward rows are append-only
    await expect(h.admin`DELETE FROM game.referral_rewards WHERE user_id = ${me.id}`).rejects.toThrow();
  });

  it('caps inviter milestones at maxRewardedInvites and sends bursts to review', async () => {
    const inviter = await player();
    const invitees = [await player(), await player(), await player(), await player()];
    for (const p of invitees) expect((await bind(p, inviter.code)).status).toBe(200);
    const t0 = h.clock.now();
    for (const p of invitees) {
      await game(p.id, t0 + 60_000);
      await game(p.id, t0 + 120_000);
      await game(p.id, t0 + DAY + 60_000);
    }
    h.clock.t = t0 + DAY + 3_600_000;
    // four binds in a day is over reviewBindsPerDay (3): every one goes to review, nothing is paid automatically
    const tick = await referralTick(h.api, await cfg(), h.clock.now());
    expect(tick).toMatchObject({ qualified: 0 });
    const cases = (await signedCall(h, 'GET', '/internal/referral/reviews', undefined, SECRETS.publishSigning)).body
      .data.cases as { caseId: string; invitee: string }[];
    expect(cases.length).toBeGreaterThanOrEqual(4);
    const [{ paid } = { paid: -1 }] = await h.admin<{ paid: number }[]>`
      SELECT count(*)::int AS paid FROM game.referral_rewards WHERE user_id = ${inviter.id}`;
    expect(paid).toBe(0);

    // a person approves three and rejects one; milestones stop at maxRewardedInvites (2): milestone 3 never pays
    const mineCases = await h.admin<{ case_id: string }[]>`
      SELECT v.case_id FROM game.referral_reviews v JOIN game.referral_bindings b USING (invitee_id)
      WHERE b.inviter_id = ${inviter.id} AND v.status = 'OPEN' ORDER BY v.created_at`;
    for (const c of mineCases.slice(0, 3)) expect(await run('referral_review_approve', c.case_id)).toBe('EXECUTED');
    expect(await run('referral_review_reject', mineCases[3]!.case_id)).toBe('EXECUTED');
    const keys = await h.admin<{ reward_key: string }[]>`
      SELECT reward_key FROM game.referral_rewards WHERE user_id = ${inviter.id} ORDER BY reward_key`;
    expect(keys.map((k) => k.reward_key)).toEqual(['MILESTONE:1']);
    const [rej] = await h.admin<{ status: string }[]>`
      SELECT b.status FROM game.referral_reviews v JOIN game.referral_bindings b USING (invitee_id)
      WHERE v.case_id = ${mineCases[3]!.case_id}`;
    expect(rej!.status).toBe('REJECTED');
  });

  it('suspending stops payment and resuming pays again', async () => {
    const [{ campaign_id: id } = { campaign_id: '' }] = await h.admin<{ campaign_id: string }[]>`
      SELECT campaign_id FROM game.referral_campaigns WHERE status = 'ACTIVE'`;
    expect(await run('referral_suspend', id)).toBe('EXECUTED');
    const inviter = await player();
    const me = await player();
    expect((await bind(me, inviter.code)).status).toBe(200);
    const t0 = h.clock.now();
    await game(me.id, t0 + 60_000);
    await game(me.id, t0 + 120_000);
    await game(me.id, t0 + DAY + 60_000);
    h.clock.t = t0 + DAY + 3_600_000;
    // bound while suspended: no campaign attached, so this binding never pays
    expect((await evaluate(h.api, await cfg(), me.id, h.clock.now())).state).toBe('INACTIVE');
    expect((await status(me)).campaign.status).toBe('PAUSED');
    expect(await run('referral_resume', id)).toBe('EXECUTED');
    expect(await run('referral_end', id)).toBe('EXECUTED');
    expect((await status(me)).campaign).toBeNull();
  });

  it('flag off answers MODE_DISABLED', async () => {
    const p = await player();
    await publishSynthetic(h, { releaseId: 'r-ref-off', seq: 2, config: { flags: { referrals: false } } }, 'r-ref-1');
    expect((await call(h, 'GET', '/v1/referral', { token: p.tok })).body.error?.code).toBe('MODE_DISABLED');
  });
});
