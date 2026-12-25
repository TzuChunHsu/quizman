/**
 * Guest policy C (Owner addendum 2026-12-11 §1, docs/GUEST_POLICY.md) against real PostgreSQL:
 * guests play the real Classic mode with the normal entry charge, XP, stats and rewards, keep progress under the
 * same id when they link an account, play Topic Challenge, exchange and spend 柯基幣 and change outfits (Owner
 * decisions 2026-12-11), and stay locked out of 汪鑽, top-ups, store offers, ranked and every official leaderboard.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { networkKey } from '../src/lib/ratelimit';
import { GUEST_RUNS_PER_ADDRESS_PER_HOUR } from '../src/routes/player';
import { newId } from '../src/lib/ids';
import { credit } from '../src/services/wallet';
import { call, idemKey, newIsolate, publishSynthetic, sellGemAvatar, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;

beforeAll(async () => {
  h = await setup('guest');
  const r = await publishSynthetic(h, { releaseId: 'r-guest-1', seq: 1 });
  await sellGemAvatar(h);
  topicId = r.manifest.topics[0]!.topicId;
});
afterAll(async () => h?.close());

const codeOf = (q: { promptText?: string }) => /測試題 (\d+)/.exec(q.promptText ?? '')![1]!;

async function start(tok: string, answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY') {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', { token: tok, body: { mode: 'CLASSIC', answerMode } });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  const r = await call(h, 'POST', '/v1/solo/runs', {
    token: tok,
    body: { quoteId: q.body.data.quoteId },
    idem: idemKey('create'),
  });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  return r.body.data.run;
}

async function answer(tok: string, run: { runId: string; revision: number }, correct: boolean) {
  const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
    token: tok,
    body: { expectedRevision: run.revision },
  });
  expect(n.status, JSON.stringify(n.body.error)).toBe(200);
  const q = n.body.data.question;
  const sub =
    q.answerMode === 'MULTIPLE_CHOICE'
      ? { answerMode: 'MULTIPLE_CHOICE', optionId: correct ? 'a' : 'b' }
      : { answerMode: 'TEXT_ENTRY', action: 'SUBMIT', answerText: correct ? `代號${codeOf(q)}` : '錯誤答案' };
  const a = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
    token: tok,
    body: {
      questionId: q.questionId,
      variantId: q.variantId,
      requestId: idemKey('ans'),
      expectedRevision: n.body.data.run.revision,
      ...sub,
    },
  });
  expect(a.status, JSON.stringify(a.body.error)).toBe(200);
  return a.body.data.run;
}

async function finish(tok: string, run: { runId: string; revision: number }, key = idemKey('fin')) {
  const f = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
    token: tok,
    body: { expectedRevision: run.revision },
    idem: key,
  });
  expect(f.status, JSON.stringify(f.body.error)).toBe(200);
  return f.body.data;
}

async function playLevel(tok: string, answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY') {
  let run = await start(tok, answerMode);
  for (let i = 0; i < 5; i++) run = await answer(tok, run, true);
  return finish(tok, run);
}

describe('guest policy C: real Classic', () => {
  it('a fresh guest gets the normal wallet and 20 靈感 (credit-v2)', async () => {
    const me = await call(h, 'GET', '/v1/me', { token: await token(h, uid(), { guest: true }) });
    expect(me.status).toBe(200);
    expect(me.body.data.isGuest).toBe(true);
    expect(me.body.data.credits.free).toBe(20);
    expect(me.body.data.wallet).toEqual({ coins: 0, gems: 0, coinsDebt: 0, gemsDebt: 0 });
    expect(me.body.data.milestones.today).toEqual({ count: 0, stickers: 0 });
    expect(me.body.data.ratings).toEqual([]);
  });

  it('plays and settles both answer modes: one credit each, XP and stats once, a replayed finish changes nothing', async () => {
    const user = uid();
    const tok = await token(h, user, { guest: true });
    const key = idemKey('fin');
    let run = await start(tok, 'MULTIPLE_CHOICE');
    for (let i = 0; i < 5; i++) run = await answer(tok, run, true);
    const f1 = await finish(tok, run, key);
    const f2 = await finish(tok, run, key);
    expect(f2).toEqual(f1);
    expect(f1.run.state).toBe('FINISHED');
    expect(f1.run.score).toBe(168);
    await playLevel(tok, 'TEXT_ENTRY');

    const me = (await call(h, 'GET', '/v1/me', { token: tok })).body.data;
    expect(me.credits.free).toBe(18); // 20 − 1 − 1 (靈感 v2 start); regeneration has not ticked on the frozen test clock
    expect(me.xp.total).toBeGreaterThan(0);
    const [spent] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.play_credit_ledger WHERE user_id = ${user} AND source_type = 'ENTRY'`;
    expect(spent!.n).toBe(2);
    const stats = await call(h, 'GET', '/v1/me/stats', { token: tok });
    expect(stats.status).toBe(200);
    const history = await call(h, 'GET', '/v1/me/history', { token: tok });
    expect(history.body.data.runs).toHaveLength(2);
  });

  it('another account cannot read or act on a guest run (IDOR)', async () => {
    const tok = await token(h, uid(), { guest: true });
    const run = await start(tok, 'MULTIPLE_CHOICE');
    const other = await token(h, uid(), { guest: true });
    const read = await call(h, 'GET', `/v1/solo/runs/${run.runId}`, { token: other });
    expect(read.status).toBe(404);
    const next = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
      token: other,
      body: { expectedRevision: run.revision },
    });
    expect(next.status).toBe(404);
  });

  it('opens Topic Challenge, 柯基幣 exchange, the coin shop and outfits to guests (Owner, 2026-12-11)', async () => {
    const user = uid();
    const tok = await token(h, user, { guest: true });
    const topic = await call(h, 'POST', '/v1/solo/entry-quotes', {
      token: tok,
      body: { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty: 'EASY' },
    });
    expect(topic.status, JSON.stringify(topic.body.error)).toBe(201);
    expect(topic.body.data.cost).toBe(1);

    const credits = await call(h, 'GET', '/v1/credits', { token: tok });
    expect(credits.body.data.exchangeOffers.map((o: { id: string }) => o.id)).toEqual(['credit-coins-100']);

    await h.admin.begin((tx) =>
      credit(tx as never, user, 'coins', 1_000, {
        sourceType: 'TEST_GRANT',
        sourceId: newId(),
        transactionGroup: newId(),
      }),
    );
    const xq = await call(h, 'POST', '/v1/credits/exchange-quotes', {
      token: tok,
      body: { offerId: 'credit-coins-100' },
    });
    expect(xq.status, JSON.stringify(xq.body.error)).toBe(201);
    const xe = await call(h, 'POST', '/v1/credits/exchanges', {
      token: tok,
      body: { quoteId: xq.body.data.quoteId },
      idem: idemKey('xchg'),
    });
    expect(xe.status, JSON.stringify(xe.body.error)).toBe(200);

    const shop = await call(h, 'GET', '/v1/shop', { token: tok });
    expect(shop.body.data.gemPacks).toEqual([]);
    expect(shop.body.data.officialOffers).toEqual([]);
    const sq = await call(h, 'POST', '/v1/shop/quotes', { token: tok, body: { itemId: 'frame_chalk' } });
    expect(sq.status, JSON.stringify(sq.body.error)).toBe(201);
    const buy = await call(h, 'POST', '/v1/shop/purchases', {
      token: tok,
      body: { quoteId: sq.body.data.quoteId },
      idem: idemKey('buy'),
    });
    expect(buy.status, JSON.stringify(buy.body.error)).toBe(200);
    const eq = await call(h, 'POST', '/v1/me/equipment', {
      token: tok,
      body: { slot: 'frame', itemId: 'frame_chalk' },
    });
    expect(eq.status, JSON.stringify(eq.body.error)).toBe(200);
    const me = (await call(h, 'GET', '/v1/me', { token: tok })).body.data;
    expect(me.wallet.coins).toBe(1_000 - 100 - 300);
  });

  it('keeps ranked, 汪鑽, top-ups and store offers behind a linked account', async () => {
    const tok = await token(h, uid(), { guest: true });
    const refused = async (method: string, path: string, body: unknown) =>
      (await call(h, method, path, { token: tok, body })).body.error?.code;
    expect(await refused('POST', '/v1/shop/quotes', { itemId: 'avatar_gem' })).toBe('GUEST_NOT_ALLOWED');
    expect(await refused('POST', '/v1/credits/exchange-quotes', { offerId: 'credit-gems-5' })).toBe(
      'GUEST_NOT_ALLOWED',
    );
    expect(await refused('POST', '/v1/matchmaking/tickets', { answerMode: 'MULTIPLE_CHOICE' })).toBe(
      'GUEST_NOT_ALLOWED',
    );
  });

  it('a guest best never appears on the official board; the same id appears once linked, without a second grant', async () => {
    const user = uid();
    const guestTok = await token(h, user, { guest: true });
    const nickname = (await call(h, 'GET', '/v1/me', { token: guestTok })).body.data.nickname as string;
    await playLevel(guestTok, 'MULTIPLE_CHOICE');
    const names = async () => {
      newIsolate();
      return (
        (await call(h, 'GET', '/v1/leaderboards/classic?answerMode=MULTIPLE_CHOICE')).body.data.entries as {
          name: string;
        }[]
      ).map((e) => e.name);
    };
    expect(await names()).not.toContain(nickname);
    const rank = await call(h, 'GET', '/v1/me/leaderboard-rank?board=classic&answerMode=MULTIPLE_CHOICE', {
      token: guestTok,
    });
    expect(rank.body.data.entry).toBeNull();

    // link Google/Facebook/Apple: the same user id, no longer anonymous
    const linked = await token(h, user);
    const me = (await call(h, 'GET', '/v1/me', { token: linked })).body.data;
    expect(me.isGuest).toBe(false);
    expect(me.xp.total).toBeGreaterThan(0); // progress kept
    expect(me.credits.free).toBe(19); // kept, not re-granted
    const [grants] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.play_credit_ledger WHERE user_id = ${user} AND source_type = 'INITIAL_GRANT'`;
    expect(grants!.n).toBe(1);
    expect(await names()).toContain(nickname);
  });

  it('a guest created before policy C gets its wallet and credits on first use, exactly once', async () => {
    const user = uid();
    await h.admin`INSERT INTO game.profiles (user_id, is_guest, nickname, public_alias) VALUES (${user}, true, '舊訪客', 'Player-OLD01')`;
    const tok = await token(h, user, { guest: true });
    const [a, b] = await Promise.all([
      call(h, 'GET', '/v1/me', { token: tok }),
      call(h, 'GET', '/v1/credits', { token: tok }),
    ]);
    expect(a.status, JSON.stringify(a.body.error)).toBe(200);
    expect(b.status, JSON.stringify(b.body.error)).toBe(200);
    expect(a.body.data.credits.free).toBe(20);
    const [grants] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.play_credit_ledger WHERE user_id = ${user} AND source_type = 'INITIAL_GRANT'`;
    expect(grants!.n).toBe(1);
  });

  it('limits guest runs per network address (hashed), and the limit never applies to registered players', async () => {
    const headers = { 'CF-Connecting-IP': '203.0.113.7' };
    const net = (await networkKey(headers['CF-Connecting-IP']))!;
    expect(net).not.toContain('203.0.113.7');
    const windowStart = new Date(Math.floor(h.clock.now() / 3_600_000) * 3_600_000);
    // a full bucket for this address, as if GUEST_RUNS_PER_ADDRESS_PER_HOUR guest runs had already started
    await h.admin`
      INSERT INTO ops.rate_limits (actor, bucket, window_start, hits)
      VALUES (${net}, 'guest.run', ${windowStart}, ${GUEST_RUNS_PER_ADDRESS_PER_HOUR})`;
    const create = async (tok: string) => {
      const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
        token: tok,
        body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
      });
      return call(h, 'POST', '/v1/solo/runs', {
        token: tok,
        body: { quoteId: q.body.data.quoteId },
        idem: idemKey('create'),
        headers,
      });
    };
    const guest = await token(h, uid(), { guest: true });
    const refused = await create(guest);
    expect(refused.body.error?.code).toBe('RATE_LIMITED');
    expect((await call(h, 'GET', '/v1/credits', { token: guest })).body.data.free).toBe(20); // nothing charged
    const registered = await create(await token(h, uid()));
    expect(registered.status, JSON.stringify(registered.body.error)).toBe(201);
  });
});
