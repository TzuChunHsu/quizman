/**
 * Official mailbox (NEW-MAIL-01..06) against real PostgreSQL: CMS drafts over the signed internal API, publishing
 * only through mail_publish with server-read facts and maker-checker approvals, one claim per player per mail even
 * under concurrency, audience rules (guests, user lists, cutoff), IDOR, expiry, archive, cancel and the kill switch.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearConfigCache } from '../src/services/config-provider';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const owner = uid();
const ops1 = uid();
const ops2 = uid();
const support = uid();

beforeAll(async () => {
  // profiles get created_at from the database clock, so the API clock must be real time for audience cutoffs
  h = await setup('mail', { start: Date.now() });
  await publishSynthetic(h, { releaseId: 'r-mail-1', seq: 1 });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops1}, 'OPS'), (${ops2}, 'OPS'), (${support}, 'SUPPORT')`;
});
afterAll(async () => h?.close());

const draft = (b: Record<string, unknown>) =>
  signedCall(h, 'POST', '/internal/mail/drafts', { editedBy: support, ...b }, SECRETS.publishSigning);
const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'mail test', params: {}, idempotencyKey: idemKey('adm'), ...b },
    SECRETS.publishSigning,
  );
const decide = (requestId: string, approver: string, decision: 'APPROVE' | 'REJECT' = 'APPROVE') =>
  signedCall(
    h,
    'POST',
    `/internal/admin/actions/${requestId}/decisions`,
    { approver, decision },
    SECRETS.publishSigning,
  );

async function player(o: { guest?: boolean } = {}) {
  const id = uid();
  const tok = await token(h, id, { ...o, expInS: 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { id, tok };
}

/** Draft + request + approvals until EXECUTED. Returns the campaign id. */
async function send(b: Record<string, unknown>) {
  const campaignId = randomUUID();
  h.clock.t = Math.max(h.clock.t, Date.now()); // the audience cutoff (publish time) must not be before profiles made so far
  const d = await draft({ campaignId, ...b });
  expect(d.status, JSON.stringify(d.body.error)).toBe(200);
  const r = await act({ action: 'mail_publish', targetId: campaignId, requestedBy: support });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  let status = r.body.data.status;
  for (const a of [ops1, ops2]) {
    if (status === 'EXECUTED') break;
    status = (await decide(r.body.data.requestId, a)).body.data.status;
  }
  expect(status).toBe('EXECUTED');
  return campaignId;
}

const coins = async (userId: string) =>
  Number(
    (await h.admin`SELECT balance FROM economy.wallets WHERE user_id = ${userId} AND currency = 'coins'`)[0]!.balance,
  );
const mailLedger = async (userId: string) =>
  h.admin`SELECT delta FROM economy.ledger WHERE user_id = ${userId} AND source_type = 'MAIL_REWARD'`;
const list = async (tok: string) => (await call(h, 'GET', '/v1/me/mail', { token: tok })).body.data;
const claim = (tok: string, id: string, key = idemKey('claim')) =>
  call(h, 'POST', `/v1/me/mail/${id}/claim`, { token: tok, idem: key });

describe('CMS drafts', () => {
  it('accepts drafts only signed, from active staff, with valid attachments and never gems', async () => {
    const base = {
      campaignId: randomUUID(),
      kind: 'NOTICE',
      title: '維修公告',
      body: '今晚維修一小時',
      audience: 'NOTICE_ALL',
    };
    const unsigned = await h.app.request('/internal/mail/drafts', { method: 'POST', body: JSON.stringify(base) });
    expect(unsigned.status).toBe(401);
    expect((await draft({ ...base, editedBy: uid() })).body.error?.code).toBe('FORBIDDEN');
    expect((await draft({ ...base, gems: 10 })).body.error?.code).toBe('VALIDATION_FAILED');
    expect((await draft({ ...base, coins: 10 })).body.error?.code).toBe('VALIDATION_FAILED'); // notice with value
    expect((await draft({ ...base, kind: 'EVENT_REWARD', audience: 'ALL_REGISTERED' })).body.error?.code).toBe(
      'VALIDATION_FAILED', // reward mail without a reward
    );
    expect(
      (await draft({ ...base, kind: 'EVENT_REWARD', audience: 'ALL_REGISTERED', coins: 5001 })).body.error?.code,
    ).toBe('VALIDATION_FAILED');
    const ok = await draft(base);
    expect(ok.body.data).toMatchObject({ status: 'DRAFT', revision: 1 });
    expect((await draft({ ...base, title: '維修公告（更新）' })).body.data.revision).toBe(2);
  });

  it('sends attachments to guests named in a user list (Owner decision 2026-12-11, rule 5)', async () => {
    const g = await player({ guest: true });
    const campaignId = await send({
      kind: 'MAINTENANCE_COMPENSATION',
      title: '補償',
      body: '補償',
      audience: 'USER_LIST',
      recipients: [g.id],
      coins: 15,
    });
    expect((await claim(g.tok, campaignId)).status).toBe(200);
    expect((await claim(g.tok, campaignId, idemKey('again'))).body.data.alreadyClaimed).toBe(true);
    expect(await mailLedger(g.id)).toHaveLength(1);
  });
});

describe('publishing needs approvals on what the server read', () => {
  it('ignores amounts in the request form, needs two approvers for value to everyone, and freezes the mail', async () => {
    const campaignId = randomUUID();
    await draft({
      campaignId,
      kind: 'EVENT_REWARD',
      title: '跨年活動',
      body: '一起跨年',
      audience: 'ALL_REGISTERED',
      coins: 300,
    });
    const key = idemKey('pub');
    const r = await act({
      action: 'mail_publish',
      targetId: campaignId,
      requestedBy: support,
      params: { coins: 1 },
      idempotencyKey: key,
    });
    expect(r.body.data.status).toBe('PENDING');
    const [stored] =
      await h.admin`SELECT params, required_approvals FROM ops.admin_action_requests WHERE request_id = ${r.body.data.requestId}`;
    expect(stored!.params).toMatchObject({ coins: 300, credits: 0, audience: 'ALL_REGISTERED', revision: 1 });
    expect(stored!.required_approvals).toBe(2);
    expect((await decide(r.body.data.requestId, support)).body.error?.code).toBe('FORBIDDEN'); // not OPS
    expect((await decide(r.body.data.requestId, ops1)).body.data.status).toBe('PENDING');
    expect((await decide(r.body.data.requestId, ops2)).body.data.status).toBe('EXECUTED');
    // published mail cannot change, through the API or directly
    expect(
      (
        await draft({
          campaignId,
          kind: 'EVENT_REWARD',
          title: 'x',
          body: 'y',
          audience: 'ALL_REGISTERED',
          coins: 5000,
        })
      ).body.error?.code,
    ).toBe('INVALID_STATE');
    await expect(h.api`UPDATE game.mail_campaigns SET coins = 5000 WHERE campaign_id = ${campaignId}`).rejects.toThrow(
      /only be cancelled/,
    );
    // replaying the same request returns the original result; a new request on a published mail is refused
    const replay = await act({
      action: 'mail_publish',
      targetId: campaignId,
      requestedBy: support,
      idempotencyKey: key,
    });
    expect(replay.body.data).toMatchObject({ replayed: true, status: 'EXECUTED' });
    expect((await act({ action: 'mail_publish', targetId: campaignId, requestedBy: support })).body.error?.code).toBe(
      'INVALID_STATE',
    );
  });

  it('a draft edited after the request is not published', async () => {
    const campaignId = randomUUID();
    const b = { campaignId, kind: 'EVENT_REWARD', title: '小獎', body: '小獎', audience: 'ALL_REGISTERED', coins: 10 };
    await draft(b);
    const r = await act({ action: 'mail_publish', targetId: campaignId, requestedBy: support });
    await draft({ ...b, coins: 5000 });
    await decide(r.body.data.requestId, ops1);
    const last = await decide(r.body.data.requestId, ops2);
    expect(last.body.error?.code).toBe('CONFLICT');
    const [c] = await h.admin`SELECT status FROM game.mail_campaigns WHERE campaign_id = ${campaignId}`;
    expect(c!.status).toBe('DRAFT');
  });

  it('a notice needs one approver and a small targeted compensation needs one', async () => {
    const p = await player();
    for (const b of [
      { kind: 'NOTICE', title: '公告', body: '公告', audience: 'NOTICE_ALL' },
      {
        kind: 'MAINTENANCE_COMPENSATION',
        title: '補償',
        body: '補償',
        audience: 'USER_LIST',
        recipients: [p.id],
        credits: 3,
      },
    ]) {
      const campaignId = randomUUID();
      await draft({ campaignId, ...b });
      const r = await act({ action: 'mail_publish', targetId: campaignId, requestedBy: support });
      expect((await decide(r.body.data.requestId, ops1)).body.data.status).toBe('EXECUTED');
    }
  });
});

describe('players', () => {
  it('see, read and claim once; a second key and concurrent taps never pay twice', async () => {
    const p = await player();
    const id = await send({
      kind: 'EVENT_REWARD',
      title: '開幕禮',
      body: '謝謝支持',
      audience: 'ALL_REGISTERED',
      coins: 200,
    });
    const before = await list(p.tok);
    const m = before.items.find((i: { mailId: string }) => i.mailId === id);
    expect(m).toMatchObject({ read: false, claimed: false, claimable: true, attachments: { coins: 200, credits: 0 } });
    expect(before.unread).toBeGreaterThan(0);
    const counts = (await call(h, 'GET', '/v1/me/mail/unread-count', { token: p.tok })).body.data;
    expect(counts.claimable).toBeGreaterThan(0);

    expect((await call(h, 'POST', `/v1/me/mail/${id}/read`, { token: p.tok })).body.data.read).toBe(true);
    const start = await coins(p.id);
    const results = await Promise.all(Array.from({ length: 5 }, () => claim(p.tok, id)));
    const okRes = results.filter((r) => r.status === 200);
    expect(okRes.length).toBeGreaterThan(0);
    expect(results.every((r) => r.status === 200 || r.body.error?.code === 'CONFLICT')).toBe(true);
    expect(okRes.filter((r) => r.body.data.alreadyClaimed === false)).toHaveLength(1);
    expect(await coins(p.id)).toBe(start + 200);
    expect(await mailLedger(p.id)).toHaveLength(1);

    const replayKey = idemKey('rep');
    const again = await claim(p.tok, id, replayKey);
    expect(again.body.data.alreadyClaimed).toBe(true);
    expect((await claim(p.tok, id, replayKey)).headers.get('Idempotent-Replayed')).toBe('true');
    expect(await coins(p.id)).toBe(start + 200);
    // a claim must carry an Idempotency-Key
    expect((await call(h, 'POST', `/v1/me/mail/${id}/claim`, { token: p.tok })).status).toBe(400);
  });

  it('play credits go through the credit rules; over the caps they wait as pending', async () => {
    const p = await player();
    const id = await send({
      kind: 'MAINTENANCE_COMPENSATION',
      title: '維修補償',
      body: '辛苦了',
      audience: 'USER_LIST',
      recipients: [p.id],
      credits: 20,
      coins: 100,
    });
    const r = await claim(p.tok, id);
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    const c = r.body.data.credits;
    expect(c.toFree + c.toReserve + c.pending).toBe(20);
    const lots =
      await h.admin`SELECT source FROM economy.play_credit_lots WHERE user_id = ${p.id} AND origin_transaction_id = ${`${id}:${p.id}`}`;
    if (c.toReserve > 0) expect(lots.map((l) => l.source)).toEqual(['COMPENSATION']);
    const pend =
      await h.admin`SELECT amount FROM economy.pending_entitlements WHERE source_type = 'MAIL_REWARD' AND source_id = ${`${id}:${p.id}`}`;
    expect(pend.reduce((a, x) => a + Number(x.amount), 0)).toBe(c.pending);
  });

  it('cannot see or touch mail outside their audience (IDOR is NOT_FOUND)', async () => {
    const a = await player();
    const b = await player();
    const id = await send({
      kind: 'MAINTENANCE_COMPENSATION',
      title: '個人補償',
      body: '補償',
      audience: 'USER_LIST',
      recipients: [a.id],
      coins: 50,
    });
    expect((await list(b.tok)).items.some((i: { mailId: string }) => i.mailId === id)).toBe(false);
    expect((await call(h, 'GET', `/v1/me/mail/${id}`, { token: b.tok })).body.error?.code).toBe('NOT_FOUND');
    expect((await claim(b.tok, id)).body.error?.code).toBe('NOT_FOUND');
    expect((await call(h, 'POST', `/v1/me/mail/${id}/read`, { token: b.tok })).body.error?.code).toBe('NOT_FOUND');
    expect(await mailLedger(b.id)).toHaveLength(0);
    expect((await call(h, 'GET', '/v1/me/mail/not-a-uuid', { token: b.tok })).body.error?.code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('ALL_REGISTERED reward mail skips guests; players who join after the cutoff do not get it either', async () => {
    const notice = await send({ kind: 'NOTICE', title: '給所有人', body: '新版本上線', audience: 'NOTICE_ALL' });
    const reward = await send({
      kind: 'EVENT_REWARD',
      title: '老玩家禮',
      body: '謝謝',
      audience: 'ALL_REGISTERED',
      coins: 20,
    });
    const g = await player({ guest: true });
    // the guest profile was made after the reward's cutoff anyway; make it older so only the guest rule decides
    await h.admin`UPDATE game.profiles SET created_at = now() - interval '1 day' WHERE user_id = ${g.id}`;
    const ids = (await list(g.tok)).items.map((i: { mailId: string }) => i.mailId);
    expect(ids).toContain(notice);
    expect(ids).not.toContain(reward);
    expect((await claim(g.tok, reward)).body.error?.code).toBe('NOT_FOUND');
    const all = await call(h, 'POST', '/v1/me/mail/claim-all', { token: g.tok, idem: idemKey('ca') });
    expect(all.status).toBe(200);
    expect(all.body.data.claimed.map((x: { mailId: string }) => x.mailId)).not.toContain(reward);

    const late = await player();
    await h.admin`UPDATE game.profiles SET created_at = now() + interval '1 hour' WHERE user_id = ${late.id}`;
    expect((await list(late.tok)).items.map((i: { mailId: string }) => i.mailId)).not.toContain(reward);
  });

  it('ALL_PLAYERS reward mail reaches guests who finished a run before the cutoff, once each', async () => {
    const release = (await h.admin`SELECT release_id FROM content.releases LIMIT 1`)[0]!.release_id as string;
    const finishedRun = async (userId: string, startedAt: string) =>
      h.admin`INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, release_id, config_hash, ruleset,
                state, engine_state, started_at, finished_at)
              VALUES (${randomUUID()}, ${userId}, 'CLASSIC', 'MULTIPLE_CHOICE', ${release}, 'test', 'test',
                'FINISHED', '{}'::jsonb, ${startedAt}::timestamptz, ${startedAt}::timestamptz)`;
    const active = await player({ guest: true });
    const idle = await player({ guest: true });
    const member = await player();
    // P0-04/P0-05: this guest finished a run before the cutoff, and the run row was later purged; the profile keeps
    // the first finished run's time (migration 0031), so the guest stays in the audience
    const purged = await player({ guest: true });
    for (const u of [active, idle, member, purged])
      await h.admin`UPDATE game.profiles SET created_at = now() - interval '1 day' WHERE user_id = ${u.id}`;
    await finishedRun(active.id, new Date(Date.now() - 3_600_000).toISOString());
    await h.admin`UPDATE game.profiles SET first_finished_run_at = now() - interval '2 hours' WHERE user_id = ${purged.id}`;
    const reward = await send({
      kind: 'MAINTENANCE_COMPENSATION',
      title: '維修補償',
      body: '謝謝等待',
      audience: 'ALL_PLAYERS',
      coins: 10,
    });
    // a run started after the cutoff does not make an idle guest eligible
    await finishedRun(idle.id, new Date(Date.now() + 3_600_000).toISOString());
    const fresh = await player({ guest: true });
    await h.admin`UPDATE game.profiles SET created_at = now() + interval '1 hour' WHERE user_id = ${fresh.id}`;

    const sees = async (tok: string) => (await list(tok)).items.map((i: { mailId: string }) => i.mailId);
    expect(await sees(active.tok)).toContain(reward);
    expect(await sees(member.tok)).toContain(reward);
    expect(await sees(purged.tok)).toContain(reward);
    expect(await sees(idle.tok)).not.toContain(reward);
    expect(await sees(fresh.tok)).not.toContain(reward);
    expect((await claim(idle.tok, reward)).body.error?.code).toBe('NOT_FOUND');

    const key = idemKey('ap');
    expect((await claim(active.tok, reward, key)).status).toBe(200);
    expect((await claim(active.tok, reward, idemKey('ap2'))).body.data.alreadyClaimed).toBe(true);
    expect(await mailLedger(active.id)).toHaveLength(1);
    expect((await claim(member.tok, reward)).status).toBe(200);
  });

  it('limits guest claims per network address', async () => {
    const g = await player({ guest: true });
    const headers = { 'CF-Connecting-IP': '203.0.113.77' };
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < 31; i++) {
      const r = await call(h, 'POST', `/v1/me/mail/${randomUUID()}/claim`, {
        token: g.tok,
        idem: idemKey(`lim${i}`),
        headers,
      });
      codes.push(r.body.error?.code);
    }
    expect(codes.slice(0, 30).every((c) => c === 'NOT_FOUND')).toBe(true);
    expect(codes[30]).toBe('RATE_LIMITED');
    // registered players are not counted against the address
    const p = await player();
    const r = await call(h, 'POST', `/v1/me/mail/${randomUUID()}/claim`, {
      token: p.tok,
      idem: idemKey('reg'),
      headers,
    });
    expect(r.body.error?.code).toBe('NOT_FOUND');
  });

  it('expired mail disappears unless claimed; reward mail cannot be archived unclaimed', async () => {
    const p = await player();
    const exp = new Date(h.clock.now() + 3_600_000).toISOString();
    const a = await send({
      kind: 'EVENT_REWARD',
      title: '限時 A',
      body: 'a',
      audience: 'USER_LIST',
      recipients: [p.id],
      coins: 5,
      expiresAt: exp,
    });
    const b = await send({
      kind: 'EVENT_REWARD',
      title: '限時 B',
      body: 'b',
      audience: 'USER_LIST',
      recipients: [p.id],
      coins: 7,
      expiresAt: exp,
    });
    expect((await call(h, 'POST', `/v1/me/mail/${a}/archive`, { token: p.tok })).body.error?.code).toBe(
      'INVALID_STATE',
    );
    expect((await claim(p.tok, a)).status).toBe(200);
    const back = h.clock.t;
    h.clock.advance(2 * 3_600_000);
    try {
      const ids = (await list(p.tok)).items.map((i: { mailId: string }) => i.mailId);
      expect(ids).toContain(a); // claimed: still in the box
      expect(ids).not.toContain(b); // expired unclaimed: gone
      expect((await claim(p.tok, b)).body.error?.code).toBe('NOT_FOUND');
      expect((await call(h, 'POST', `/v1/me/mail/${a}/archive`, { token: p.tok })).body.data.archived).toBe(true);
      expect((await list(p.tok)).items.map((i: { mailId: string }) => i.mailId)).not.toContain(a);
    } finally {
      h.clock.t = back;
    }
  });

  it('claim-all takes every open reward once and reports totals', async () => {
    const p = await player();
    await send({ kind: 'EVENT_REWARD', title: '一', body: '1', audience: 'USER_LIST', recipients: [p.id], coins: 11 });
    await send({ kind: 'EVENT_REWARD', title: '二', body: '2', audience: 'USER_LIST', recipients: [p.id], coins: 13 });
    const r = await call(h, 'POST', '/v1/me/mail/claim-all', { token: p.tok, idem: idemKey('ca') });
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    expect(r.body.data.totals.coins).toBeGreaterThanOrEqual(24);
    const again = await call(h, 'POST', '/v1/me/mail/claim-all', { token: p.tok, idem: idemKey('ca') });
    expect(again.body.data.claimed).toEqual([]);
    expect((await call(h, 'POST', '/v1/me/mail/read-all', { token: p.tok })).status).toBe(200);
    expect((await list(p.tok)).unread).toBe(0);
  });

  it('cancelling withdraws unclaimed mail and keeps what was claimed', async () => {
    const a = await player();
    const b = await player();
    const id = await send({
      kind: 'EVENT_REWARD',
      title: '收回測試',
      body: 'x',
      audience: 'USER_LIST',
      recipients: [a.id, b.id],
      coins: 9,
    });
    expect((await claim(a.tok, id)).status).toBe(200);
    const c = await act({ action: 'mail_cancel', targetId: id, requestedBy: support });
    expect(c.body.data).toMatchObject({ status: 'EXECUTED', result: { status: 'CANCELLED', claimed: 1 } });
    expect((await claim(b.tok, id)).body.error?.code).toBe('NOT_FOUND');
    expect(await mailLedger(a.id)).toHaveLength(1);
    const stats = await signedCall(h, 'GET', `/internal/mail/campaigns/${id}`, undefined, SECRETS.publishSigning);
    expect(stats.body.data).toMatchObject({ status: 'CANCELLED', claimed: 1 });
  });

  it('the officialMail kill switch hides the box and stops claims', async () => {
    const p = await player();
    const id = await send({
      kind: 'EVENT_REWARD',
      title: '開關',
      body: 'x',
      audience: 'USER_LIST',
      recipients: [p.id],
      coins: 3,
    });
    await h.admin`INSERT INTO ops.runtime_flags (flag, enabled, reason, set_by, expires_at)
                  VALUES ('officialMail', false, 'test', ${ops1}, ${new Date(h.clock.now() + 600_000)})`;
    clearConfigCache();
    try {
      expect((await list(p.tok)).items).toEqual([]);
      expect((await claim(p.tok, id)).body.error?.code).toBe('MODE_DISABLED');
    } finally {
      await h.admin`DELETE FROM ops.runtime_flags WHERE flag = 'officialMail'`;
      clearConfigCache();
    }
    expect((await claim(p.tok, id)).status).toBe(200);
  });
});
