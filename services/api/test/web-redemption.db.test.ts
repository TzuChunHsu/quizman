/**
 * Codes redeemed on the website (ADR 0052, migration 0076) against real PostgreSQL, through the real routes: the reward
 * waits in the in-game mailbox and is paid once, no account is ever started there, only our page with a human check may
 * use it, and the flood limits answer before the database is asked.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EdgeLimits } from '../src/lib/edge-limit';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, type Harness } from './helpers';

const ORIGIN = 'https://quizman.codegi.org';
const HUMAN = { 'X-Turnstile-Token': 'human' };
let h: Harness;
const ops = [randomUUID(), randomUUID(), randomUUID()] as const;

beforeAll(async () => {
  h = await setup('web_redemption', {
    start: Date.now(),
    overrides: {
      redemptionKeys: { active: 1, keys: { 1: 'a1'.repeat(32) } },
      webOrigin: ORIGIN,
      humanCheck: { verify: async (t) => t === 'human' },
    },
  });
  await publishSynthetic(h, { releaseId: 'r-web-1', seq: 1, config: { flags: { customRedeem: true } } });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${ops[0]}, 'OPS'), (${ops[1]}, 'OPS'), (${ops[2]}, 'OWNER')`;
}, 120_000);
afterAll(async () => h?.close());

const signed = (path: string, body: unknown) => signedCall(h, 'POST', path, body, SECRETS.publishSigning);

let n = 0;
async function campaign(b: Record<string, unknown> = {}) {
  const campaignId = randomUUID();
  const code = `WEBCODE${String(++n).padStart(4, '0')}`;
  const d = await signed('/internal/redeem/drafts', {
    editedBy: ops[0],
    campaignId,
    codeType: 'PUBLIC',
    purpose: 'EVENT',
    title: '官網禮',
    coins: 100,
    credits: 2,
    gems: 5,
    budgetCoins: 1_000,
    budgetCredits: 20,
    budgetGems: 50,
    publicCode: code,
    ...b,
  });
  expect(d.status, JSON.stringify(d.body.error)).toBe(200);
  const r = await signed('/internal/admin/actions', {
    action: 'redeem_activate',
    targetId: campaignId,
    requestedBy: ops[0],
    reason: 'web test',
    params: {},
    idempotencyKey: idemKey('adm'),
  });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  const done = await signed(`/internal/admin/actions/${r.body.data.requestId}/decisions`, {
    approver: ops[1],
    decision: 'APPROVE',
  });
  expect(done.body.data.status).toBe('EXECUTED');
  return { campaignId, code };
}

async function player(o: { guest?: boolean } = {}) {
  const id = randomUUID();
  const tok = await token(h, id, { ...o, expInS: 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { id, tok };
}
const web = (tok: string, code: string, key = idemKey('web'), headers: Record<string, string> = HUMAN) =>
  call(h, 'POST', '/v1/web/redeem', { token: tok, idem: key, body: { code }, headers });
const claim = (tok: string, id: string) =>
  call(h, 'POST', `/v1/me/mail/${id}/claim`, { token: tok, idem: idemKey('cl') });
const inbox = async (tok: string) => (await call(h, 'GET', '/v1/me/mail', { token: tok })).body.data;
const balance = async (id: string, currency: string) =>
  Number(
    (await h.admin`SELECT balance FROM economy.wallets WHERE user_id = ${id} AND currency = ${currency}`)[0]?.balance ??
      0,
  );

describe('the reward waits in the mailbox', () => {
  it('uses the code up, pays nothing yet, and pays exactly once when the mail is claimed', async () => {
    const { code, campaignId } = await campaign();
    const p = await player();
    const before = [await balance(p.id, 'coins'), await balance(p.id, 'gems')] as const;
    const key = idemKey('web');
    const r = await web(p.tok, code, key);
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    expect(r.body.data).toEqual({ title: '官網禮', coins: 100, credits: 2, gems: 5, items: 0 });
    // a lost answer replays; a second try is refused; neither leaves a second mail
    expect((await web(p.tok, code, key)).body.data).toEqual(r.body.data);
    expect((await web(p.tok, code)).body.error?.code).toBe('ALREADY_OWNED');
    expect(await balance(p.id, 'coins')).toBe(before[0]);

    const box = await inbox(p.tok);
    expect(box).toMatchObject({ unread: 1, claimable: 1 });
    const mail = box.items[0];
    expect(mail).toMatchObject({
      kind: 'EVENT_REWARD',
      title: '官網禮',
      attachments: { coins: 100, credits: 2, gems: 5 },
      expiresAt: null,
      claimable: true,
    });
    expect((await call(h, 'GET', '/v1/me/mail/unread-count', { token: p.tok })).body.data).toEqual({
      unread: 1,
      claimable: 1,
    });
    // thrown away by mistake: refused
    expect((await call(h, 'POST', `/v1/me/mail/${mail.mailId}/archive`, { token: p.tok })).body.error?.code).toBe(
      'INVALID_STATE',
    );
    const both = await Promise.all([claim(p.tok, mail.mailId), claim(p.tok, mail.mailId)]);
    expect(both.map((x) => x.status)).toEqual([200, 200]);
    expect(both.filter((x) => x.body.data.alreadyClaimed)).toHaveLength(1);
    expect(await balance(p.id, 'coins')).toBe(before[0] + 100);
    expect(await balance(p.id, 'gems')).toBe(before[1] + 5);
    const ledger =
      await h.admin`SELECT currency FROM economy.ledger WHERE user_id = ${p.id} AND source_type = 'REDEEM'`;
    expect(ledger.map((l) => l.currency).sort()).toEqual(['coins', 'gems']);

    expect((await call(h, 'GET', '/v1/me/mail/history', { token: p.tok })).body.data.items).toMatchObject([
      { mailId: mail.mailId, title: '官網禮', coins: 100, credits: 2, gems: 5 },
    ]);
    expect((await call(h, 'POST', `/v1/me/mail/${mail.mailId}/archive`, { token: p.tok })).status).toBe(200);
    expect((await inbox(p.tok)).items).toEqual([]);
    const [c] = await h.admin`SELECT redeemed_count, coins_issued::int AS coins, gems_issued::int AS gems
                              FROM economy.redeem_campaigns WHERE campaign_id = ${campaignId}`;
    expect(c).toEqual({ redeemed_count: 1, coins: 100, gems: 5 });
  });

  it('is claimed with everything else, can be read, and belongs to one player only', async () => {
    const [a, b] = [await campaign({ gems: 0, budgetGems: 0 }), await campaign({ gems: 0, budgetGems: 0 })];
    const [p, other] = [await player(), await player()];
    for (const c of [a, b]) expect((await web(p.tok, c.code)).status).toBe(200);
    const id = (await inbox(p.tok)).items[0].mailId;
    for (const r of [await claim(other.tok, id), await call(h, 'GET', `/v1/me/mail/${id}`, { token: other.tok })])
      expect(r.body.error?.code).toBe('NOT_FOUND');
    expect((await call(h, 'GET', `/v1/me/mail/${id}`, { token: p.tok })).body.data.mailId).toBe(id);
    expect((await call(h, 'POST', '/v1/me/mail/read-all', { token: p.tok })).body.data.marked).toBe(2);
    const all = await call(h, 'POST', '/v1/me/mail/claim-all', { token: p.tok, idem: idemKey('all') });
    expect(all.body.data.totals).toEqual({ coins: 200, credits: 4, gems: 0 });
    expect(await inbox(p.tok)).toMatchObject({ unread: 0, claimable: 0 });
  });

  it('shares the limits with the app: one code, one player, whichever way it is typed', async () => {
    const { code } = await campaign();
    const p = await player();
    const app = () =>
      call(h, 'POST', '/v1/me/redeem', {
        token: p.tok,
        idem: idemKey('rd'),
        body: { code },
        headers: { 'X-Client-Platform': 'android' },
      });
    expect((await app()).status).toBe(200);
    expect((await web(p.tok, code)).body.error?.details).toMatchObject({ reason: 'ALREADY_REDEEMED' });
    const q = await player();
    for (let i = 0; i < 5; i++) expect((await web(q.tok, `WRONG${i}CODE`)).body.error?.code).toBe('NOT_FOUND');
    expect((await web(q.tok, code)).body.error?.code).toBe('RATE_LIMITED');
  });

  it('never gives out more than the budget when many redeem at once', async () => {
    const { code, campaignId } = await campaign({ credits: 0, budgetCredits: 0, gems: 0, budgetGems: 0 });
    const many = await Promise.all(Array.from({ length: 25 }, () => player()));
    const done = await Promise.all(many.map((p) => web(p.tok, code)));
    expect(done.filter((r) => r.status === 200)).toHaveLength(10);
    const [m] = await h.admin`SELECT count(*)::int AS n FROM game.redemption_mail m
                              JOIN economy.redemptions r USING (redemption_id) WHERE r.campaign_id = ${campaignId}`;
    expect(m!.n).toBe(10);
  });

  it('cannot be set back to unclaimed, even by the API role', async () => {
    const { code } = await campaign({ gems: 0, budgetGems: 0 });
    const p = await player();
    await web(p.tok, code);
    const id = (await inbox(p.tok)).items[0].mailId;
    await claim(p.tok, id);
    await expect(
      h.api`UPDATE game.redemption_mail SET claimed_at = NULL, claim_result = NULL WHERE redemption_id = ${id}`,
    ).rejects.toThrow(/cannot change/);
    await expect(h.api`DELETE FROM game.redemption_mail WHERE redemption_id = ${id}`).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('who may redeem there', () => {
  it('needs a human check, a linked player and every switch', async () => {
    const { code } = await campaign();
    const p = await player();
    for (const headers of [{}, { 'X-Turnstile-Token': 'robot' }] as Record<string, string>[])
      expect((await web(p.tok, code, idemKey(), headers)).body.error).toMatchObject({
        code: 'FORBIDDEN',
        details: { check: 'HUMAN_CHECK' },
      });
    const guest = await player({ guest: true });
    expect((await web(guest.tok, code)).body.error?.code).toBe('GUEST_NOT_ALLOWED');
    expect((await call(h, 'GET', '/v1/web/player')).status).toBe(401);
    const check = h.deps.humanCheck;
    h.deps.humanCheck = null;
    expect((await web(p.tok, code)).body.error?.code).toBe('FEATURE_UNAVAILABLE');
    h.deps.humanCheck = check;
    // the app route serves Android only
    for (const platform of ['ios', 'web', ''])
      expect(
        (
          await call(h, 'POST', '/v1/me/redeem', {
            token: p.tok,
            idem: idemKey(),
            body: { code },
            headers: { 'X-Client-Platform': platform },
          })
        ).body.error?.code,
      ).toBe('FEATURE_UNAVAILABLE');
  });

  it('says whose account it is, and never starts one; an unused sign-in is removed again', async () => {
    await h.admin.unsafe(`
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY, created_at timestamptz, is_anonymous boolean NOT NULL DEFAULT false);
      CREATE TABLE auth.identities (user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, provider text);
      ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY;`);
    const login = async (id: string, ageHours: number, guest = false) =>
      h.admin`INSERT INTO auth.users VALUES (${id}, ${new Date(Date.now() - ageHours * 3_600_000)}, ${guest})`;
    const left = async (id: string) => (await h.admin`SELECT 1 FROM auth.users WHERE id = ${id}`).length;
    const p = await player();
    await login(p.id, 0);
    const me = await call(h, 'GET', '/v1/web/player', { token: p.tok });
    expect(Object.keys(me.body.data)).toEqual(['nickname']);
    expect(await left(p.id)).toBe(1);

    const [fresh, old, guest] = [randomUUID(), randomUUID(), randomUUID()];
    await login(fresh, 0);
    await login(old, 2);
    await login(guest, 0, true);
    for (const id of [fresh, old, guest]) {
      const r = await call(h, 'GET', '/v1/web/player', { token: await token(h, id) });
      expect(r.body.error).toMatchObject({ code: 'FORBIDDEN', details: { check: 'NO_PLAYER' } });
    }
    expect([await left(fresh), await left(old), await left(guest)]).toEqual([0, 1, 1]);
    expect(await h.admin`SELECT 1 FROM game.profiles WHERE user_id = ANY(${[fresh, old, guest]}::uuid[])`).toHaveLength(
      0,
    );
    // the API role itself has no right on the sign-in data
    await expect(h.api`DELETE FROM auth.users`).rejects.toThrow(/permission denied/);
  });
});

describe('only our page, and not too often', () => {
  const from = (path: string, origin: string, method = 'OPTIONS') =>
    h.app.request(path, {
      method,
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization',
      },
    });
  const allowed = (r: Response) => r.headers.get('Access-Control-Allow-Origin');

  it('answers the official website and no other page, and opens nothing outside /v1/web', async () => {
    const ok = await from('/v1/web/redeem', ORIGIN);
    expect([ok.status, allowed(ok), ok.headers.get('Access-Control-Allow-Credentials')]).toEqual([204, ORIGIN, null]);
    expect(allowed(await from('/v1/web/redeem', 'https://quizman.codegi.org.evil.test'))).toBeNull();
    expect(allowed(await from('/v1/me/redeem', ORIGIN))).toBeNull();
    // the page can read a refusal too
    const refused = await from('/v1/web/player', ORIGIN, 'GET');
    expect([refused.status, allowed(refused)]).toEqual([401, ORIGIN]);
  });

  it('stops a flood before the token and the database, and leaves signed internal calls alone', async () => {
    const seen: string[] = [];
    let open = true;
    const limiter = { limit: async ({ key }: { key: string }) => (seen.push(key), { success: open }) };
    const p = await player();
    h.deps.edge = { network: limiter, player: limiter } satisfies EdgeLimits;
    const sql = h.deps.sql;
    try {
      const ip = { 'CF-Connecting-IP': '2001:db8:1:2:aaaa::1' };
      expect((await call(h, 'GET', '/v1/me', { token: p.tok, headers: ip })).status).toBe(200);
      expect(seen).toEqual(['2001:db8:1:2', p.id]);
      open = false;
      h.deps.sql = null as never; // any query would now be an INTERNAL error
      const r = await call(h, 'GET', '/v1/config', { headers: ip });
      expect([r.status, r.body.error?.code, r.headers.get('Retry-After')]).toEqual([429, 'RATE_LIMITED', '60']);
      h.deps.sql = sql;
      const before = seen.length;
      expect((await signedCall(h, 'GET', '/internal/none', undefined, SECRETS.publishSigning)).status).not.toBe(429);
      expect(seen).toHaveLength(before);
      // a limiter that fails does not close the game
      h.deps.edge = { network: { limit: () => Promise.reject(new Error('down')) }, player: limiter };
      expect((await call(h, 'GET', '/v1/config', { headers: ip })).status).toBe(200);
    } finally {
      h.deps.sql = sql;
      h.deps.edge = null;
    }
  });
});
