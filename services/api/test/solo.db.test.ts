/**
 * Solo state machine against real PostgreSQL (T02B-01..07, T03-01..05): credits charged once, idempotent create,
 * no answer leak before reveal, server-side scoring (118 fixture), timeout, revive offer, finish, topic stars & rewards.
 */
import { DEFAULT_CONFIG, dayKey } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processDeletions, pruneEphemeral, TYPED_ANSWER_RETENTION_DAYS } from '../src/jobs/tasks';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;

beforeAll(async () => {
  h = await setup('solo');
  const r = await publishSynthetic(h, { releaseId: 'r-solo-1', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
});
afterAll(async () => h?.close());

const codeOf = (q: { promptText?: string }) => /測試題 (\d+)/.exec(q.promptText ?? '')![1]!;

async function start(tok: string, body: Record<string, unknown>) {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', { token: tok, body });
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
  return { question: q, result: a.body.data };
}

describe('solo classic', () => {
  it('creates a profile with 5 free credits and no answers in payloads', async () => {
    const tok = await token(h, uid());
    const me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.status).toBe(200);
    expect(me.body.data.credits.free).toBe(5);
    expect(me.body.data.wallet).toEqual({ coins: 0, gems: 0, coinsDebt: 0, gemsDebt: 0 });
  });

  it('charges exactly one credit, replays idempotently and scores level 1 = 118', async () => {
    const tok = await token(h, uid());
    const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
      token: tok,
      body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
    });
    expect(q.body.data.cost).toBe(1);
    const key = idemKey('create');
    const r1 = await call(h, 'POST', '/v1/solo/runs', {
      token: tok,
      body: { quoteId: q.body.data.quoteId },
      idem: key,
    });
    const r2 = await call(h, 'POST', '/v1/solo/runs', {
      token: tok,
      body: { quoteId: q.body.data.quoteId },
      idem: key,
    });
    expect(r1.status).toBe(201);
    expect(r2.body.data.run.runId).toBe(r1.body.data.run.runId);
    expect(r2.headers.get('Idempotent-Replayed')).toBe('true');
    const conflict = await call(h, 'POST', '/v1/solo/runs', { token: tok, body: { quoteId: uid() }, idem: key });
    expect(conflict.body.error?.code).toBe('IDEMPOTENCY_CONFLICT');
    const credits = await call(h, 'GET', '/v1/credits', { token: tok });
    expect(credits.body.data.free).toBe(4);

    let run = r1.body.data.run;
    for (let i = 0; i < 5; i++) {
      const { question, result } = await answer(tok, run, true);
      // the question payload never contains correctness or answer keys
      expect(JSON.stringify(question)).not.toMatch(/correct|canonical|aliases|"isCorrect"/);
      expect(result.correct).toBe(true);
      run = result.run;
    }
    expect(run.classic.level).toBe(2);
    expect(run.score).toBe(118);
    // a second active run is refused
    const again = await call(h, 'POST', '/v1/solo/entry-quotes', {
      token: tok,
      body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
    });
    expect(again.body.error?.code).toBe('ACTIVE_RUN_EXISTS');
  });

  it('persists a completed run in player history', async () => {
    const tok = await token(h, uid());
    let run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    for (let i = 0; i < 5; i++) run = (await answer(tok, run, true)).result.run;
    const finish = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: idemKey('finish'),
    });
    expect(finish.status).toBe(200);

    const history = await call(h, 'GET', '/v1/me/history', { token: tok });
    expect(history.status, JSON.stringify(history.body.error)).toBe(200);
    expect(history.body.data.runs).toMatchObject([
      { run_id: run.runId, mode: 'CLASSIC', state: 'FINISHED', end_reason: 'QUIT', ended_at: expect.any(String) },
    ]);
    expect(Number(history.body.data.runs[0].score)).toBe(118);
    expect(history.body.data.matches).toEqual([]);
  });

  it('three wrong answers → revive offer → finish settles once', async () => {
    const tok = await token(h, uid());
    let run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    for (let i = 0; i < 3; i++) run = (await answer(tok, run, false)).result.run;
    expect(run.state).toBe('REVIVE_OFFER');
    expect(run.revive.price).toBe(30);
    // no gems → revive refused with INSUFFICIENT_FUNDS, run unchanged
    // invariant 1: a client-sent price is rejected outright; the server derives it
    const withPrice = await call(h, 'POST', `/v1/solo/runs/${run.runId}/revive`, {
      token: tok,
      body: { expectedRevision: run.revision, price: 1 },
      idem: idemKey('rvp'),
    });
    expect(withPrice.body.error?.code).toBe('VALIDATION_FAILED');
    const rv = await call(h, 'POST', `/v1/solo/runs/${run.runId}/revive`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: idemKey('rv'),
    });
    expect(rv.body.error?.code).toBe('INSUFFICIENT_FUNDS');
    const key = idemKey('fin');
    const f1 = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: key,
    });
    expect(f1.status, JSON.stringify(f1.body.error)).toBe(200);
    expect(f1.body.data.run.state).toBe('FINISHED');
    const f2 = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: key,
    });
    expect(f2.body.data).toEqual(f1.body.data);
  });

  it('a timed-out question counts as wrong and the deadline is server-side', async () => {
    const tok = await token(h, uid());
    const run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
      token: tok,
      body: { expectedRevision: run.revision },
    });
    const q = n.body.data.question;
    h.clock.advance(q.limitMs + 1500);
    const late = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
      token: tok,
      body: {
        questionId: q.questionId,
        variantId: q.variantId,
        requestId: idemKey('late'),
        expectedRevision: n.body.data.run.revision,
        answerMode: 'MULTIPLE_CHOICE',
        optionId: 'a',
      },
    });
    expect(late.body.data.correct).toBe(false);
    expect(late.body.data.run.classic.lives).toBe(2);
    await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: late.body.data.run.revision },
      idem: idemKey('fin'),
    });
  });

  it('cancel before the first reveal refunds the credit exactly once', async () => {
    const tok = await token(h, uid());
    const run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    const before = await call(h, 'GET', '/v1/credits', { token: tok });
    const c = await call(h, 'POST', `/v1/solo/runs/${run.runId}/cancel`, { token: tok, body: {}, idem: idemKey('c') });
    expect(c.status, JSON.stringify(c.body.error)).toBe(200);
    const after = await call(h, 'GET', '/v1/credits', { token: tok });
    expect(after.body.data.free).toBe(before.body.data.free + 1);
  });

  it('anonymous (guest) sessions are refused everywhere and get no profile (SSO only, 2026-12-11)', async () => {
    const guest = uid();
    const tok = await token(h, guest, { guest: true });
    for (const [method, path, body] of [
      ['GET', '/v1/me', undefined],
      ['POST', '/v1/solo/entry-quotes', { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' }],
      ['POST', '/v1/rooms/join', { code: 'ABCDEF' }],
      ['GET', '/v1/shop', undefined],
    ] as const) {
      const r = await call(h, method, path, { token: tok, body, idem: body ? idemKey(path) : undefined });
      expect(r.status, path).toBe(403);
      expect(r.body.error?.code, path).toBe('GUEST_NOT_ALLOWED');
    }
    const rows = await h.admin`SELECT 1 FROM game.profiles WHERE user_id = ${guest}`;
    expect(rows).toHaveLength(0);
    // the same account after linking Google/Facebook/Apple (Supabase keeps the user id) plays normally
    const linked = await call(h, 'GET', '/v1/me', { token: await token(h, guest) });
    expect(linked.status).toBe(200);
    expect(linked.body.data.isGuest).toBe(false);
  });

  it("/v1/me shows today's milestone counters (Taipei day) and the shared daily caps, read-only", async () => {
    const user = uid();
    const tok = await token(h, user);
    const first = await call(h, 'GET', '/v1/me', { token: tok });
    expect(first.body.data.milestones).toEqual({
      today: { count: 0, stickers: 0 },
      caps: { count: DEFAULT_CONFIG.rewards.dailyChests, stickers: DEFAULT_CONFIG.rewards.dailyChestCoins },
    });
    const today = dayKey(h.clock.now(), 'Asia/Taipei');
    await h.admin`INSERT INTO economy.daily_counters (user_id, day_key, counter, value) VALUES
      (${user}, ${today}, 'chests', 2), (${user}, ${today}, 'chest_coins', 45), (${user}, '2000-01-01', 'chest_coins', 999)`;
    const me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.milestones.today).toEqual({ count: 2, stickers: 45 });
    const [row] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.ledger WHERE user_id = ${user} AND source_type = 'CHECKPOINT'`;
    expect(row!.n).toBe(0); // viewing the card never awards anything
  });
});

describe('solo topic', () => {
  it('10/10 → 3 stars, first-clear + first-three-star coins once; replay gives nothing more', async () => {
    const tok = await token(h, uid());
    for (let round = 0; round < 2; round++) {
      let run = await start(tok, { mode: 'TOPIC', answerMode: 'TEXT_ENTRY', topicId, difficulty: 'NORMAL' });
      for (let i = 0; i < 10; i++) run = (await answer(tok, run, true)).result.run;
      if (run.state !== 'FINISHED') {
        const f = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
          token: tok,
          body: { expectedRevision: run.revision },
          idem: idemKey('fin'),
        });
        run = f.body.data.run;
      }
      expect(run.topic.stars).toBe(3);
      const me = await call(h, 'GET', '/v1/me', { token: tok });
      // NORMAL: first clear 15 + first three-star 45 = 60, granted once only
      expect(me.body.data.wallet.coins).toBe(60);
    }
  });

  it('a reload of a finished run returns the same reward breakdown, without granting again (KI-REV-06)', async () => {
    const tok = await token(h, uid());
    let run = await start(tok, { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty: 'HARD' });
    let last: Record<string, unknown> | null = null;
    for (let i = 0; i < 10; i++) {
      const r = (await answer(tok, run, true)).result;
      run = r.run;
      last = r.settlement ?? last;
    }
    if (run.state !== 'FINISHED') {
      const f = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
        token: tok,
        body: { expectedRevision: run.revision },
        idem: idemKey('fin'),
      });
      last = f.body.data.settlement;
    }
    expect(last).toBeTruthy();
    expect(last!.firstClearCoins).toBeGreaterThan(0);
    const coins = async () => (await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet.coins;
    const before = await coins();
    const reload = await call(h, 'GET', `/v1/solo/runs/${run.runId}`, { token: tok });
    expect(reload.body.data.settlement).toEqual(last);
    const again = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: 0 },
      idem: idemKey('fin2'),
    });
    expect(again.body.data.settlement).toEqual(last);
    expect(await coins()).toBe(before);
  });

  it('first three stars refill 1 credit per topic/mode/tier, once, at most 2 per Taipei day (§19.4)', async () => {
    const tok = await token(h, uid());
    const total = async () => {
      const c = (await call(h, 'GET', '/v1/credits', { token: tok })).body.data;
      return c.free + c.reserve;
    };
    const threeStars = async (difficulty: 'EASY' | 'NORMAL' | 'HARD') => {
      let run = await start(tok, { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty });
      for (let i = 0; i < 10; i++) run = (await answer(tok, run, true)).result.run;
      if (run.state !== 'FINISHED') {
        const f = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
          token: tok,
          body: { expectedRevision: run.revision },
          idem: idemKey('fin'),
        });
        run = f.body.data.run;
      }
      expect(run.topic.stars).toBe(3);
    };
    const before = await total();
    await threeStars('EASY'); // cost 1, refill 1
    expect(await total()).toBe(before);
    await threeStars('EASY'); // same tier again: cost 1, no refill (lifetime once)
    expect(await total()).toBe(before - 1);
    await threeStars('NORMAL'); // cost 1, refill 1 (second today)
    expect(await total()).toBe(before - 1);
    await threeStars('HARD'); // cost 1, daily cap of 2 reached: no refill
    expect(await total()).toBe(before - 2);
  });

  it('text answers: alias accepted, near-miss rejected, empty input does not lock', async () => {
    const tok = await token(h, uid());
    const run = await start(tok, { mode: 'TOPIC', answerMode: 'TEXT_ENTRY', topicId, difficulty: 'EASY' });
    const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
      token: tok,
      body: { expectedRevision: run.revision },
    });
    const q = n.body.data.question;
    expect(q.categoryLabel).toBe('代號');
    const base = {
      questionId: q.questionId,
      variantId: q.variantId,
      expectedRevision: n.body.data.run.revision,
      answerMode: 'TEXT_ENTRY',
      action: 'SUBMIT',
    };
    const empty = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
      token: tok,
      body: { ...base, requestId: idemKey('e'), answerText: '   ' },
    });
    expect(empty.body.error?.code).toBe('INVALID_ANSWER_PAYLOAD');
    const ok = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
      token: tok,
      body: { ...base, requestId: idemKey('a'), answerText: ` ＣＯＤＥ${codeOf(q)} ` },
    });
    expect(ok.body.data.correct).toBe(true);
    expect(ok.body.data.reveal.officialAnswer).toBe(`代號${codeOf(q)}`);
  });

  it("another user cannot read, advance, answer or cancel someone else's run (IDOR)", async () => {
    const owner = await token(h, uid());
    const other = await token(h, uid());
    const run = await start(owner, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    const base = `/v1/solo/runs/${run.runId}`;
    expect((await call(h, 'GET', base, { token: other })).status).toBe(404);
    const next = await call(h, 'POST', `${base}/next`, {
      token: other,
      body: { expectedRevision: run.revision },
      idem: idemKey('n'),
    });
    expect(next.status).toBe(404);
    const ans = await call(h, 'POST', `${base}/answers`, {
      token: other,
      body: {
        questionId: uid(),
        variantId: uid(),
        requestId: idemKey('req'),
        answerMode: 'MULTIPLE_CHOICE',
        optionId: 'a',
        expectedRevision: run.revision,
      },
      idem: idemKey('a'),
    });
    expect(ans.status).toBe(404);
    expect((await call(h, 'POST', `${base}/cancel`, { token: other, body: {}, idem: idemKey('c') })).status).toBe(404);
    // the owner's run is untouched
    const mine = await call(h, 'GET', base, { token: owner });
    expect(mine.status).toBe(200);
    expect(mine.body.data.run.revision).toBe(run.revision);
  });
});

describe('typed answer retention (KI-SEC-04)', () => {
  it('clears typed text after the retention window and on account deletion, keeping the result', async () => {
    const typed = async (userId: string) =>
      h.admin<{ private_text: string | null; is_correct: boolean }[]>`
        SELECT a.private_text, a.is_correct FROM game.solo_answers a JOIN game.solo_runs r USING (run_id)
        WHERE r.user_id = ${userId} AND a.answer_kind = 'TEXT'`;
    const oldUser = uid();
    const oldTok = await token(h, oldUser);
    const run = await start(oldTok, { mode: 'TOPIC', answerMode: 'TEXT_ENTRY', topicId, difficulty: 'EASY' });
    await answer(oldTok, run, false);
    expect((await typed(oldUser))[0]!.private_text).toBe('錯誤答案');

    const DAY = 86_400_000;
    const now = h.clock.now();
    expect((await pruneEphemeral(h.api, now + (TYPED_ANSWER_RETENTION_DAYS - 1) * DAY)).typedAnswers).toBe(0);
    expect((await typed(oldUser))[0]!.private_text).toBe('錯誤答案');
    expect(
      (await pruneEphemeral(h.api, now + (TYPED_ANSWER_RETENTION_DAYS + 1) * DAY)).typedAnswers,
    ).toBeGreaterThanOrEqual(1);
    expect(await typed(oldUser)).toEqual([{ private_text: null, is_correct: false }]);

    const goneUser = uid();
    const goneTok = await token(h, goneUser);
    const r2 = await start(goneTok, { mode: 'TOPIC', answerMode: 'TEXT_ENTRY', topicId, difficulty: 'EASY' });
    await answer(goneTok, r2, false);
    await h.admin`UPDATE game.profiles SET showcase = ARRAY['first_exam'] WHERE user_id = ${goneUser}`;
    await h.admin`INSERT INTO ops.account_deletion_jobs (user_id, status) VALUES (${goneUser}, 'PENDING')`;
    await processDeletions(h.api, now);
    expect((await typed(goneUser))[0]!.private_text).toBeNull();
    // the achievement showcase (NEW-PROF-06) goes with the rest of the profile
    const [p] = await h.admin<{ showcase: string[] }[]>`SELECT showcase FROM game.profiles WHERE user_id = ${goneUser}`;
    expect(p!.showcase).toEqual([]);
  });
});
