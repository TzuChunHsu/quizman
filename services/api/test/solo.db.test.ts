/**
 * Solo state machine against real PostgreSQL (T02B-01..07, T03-01..05): credits charged once, idempotent create,
 * no answer leak before reveal, server-side scoring (118 fixture), timeout, revive offer, finish, topic stars & rewards.
 */
import { DEFAULT_CONFIG, dayKey } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processDeletions, pruneEphemeral, TYPED_ANSWER_RETENTION_DAYS } from '../src/jobs/tasks';
import { ACCOUNT_RESTORE_MS } from '../src/services/profiles';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { awardCheckpoint } from '../src/services/rewards';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;

beforeAll(async () => {
  h = await setup('solo');
  // level-up 靈感 (+3) is covered in liveops.db.test.ts; off here so the refill arithmetic below stays exact
  const r = await publishSynthetic(h, {
    releaseId: 'r-solo-1',
    seq: 1,
    config: { ...TEST_CONFIG_LAYER, credits: { levelUpGrant: 0 } } as never,
  });
  topicId = r.manifest.topics[0]!.topicId;
});
afterAll(async () => h?.close());

const codeOf = (q: { promptText?: string }) => /測試題 (\d+)/.exec(q.promptText ?? '')![1]!;

async function start(tok: string, body: Record<string, unknown>, format?: 'TEN' | 'SURVIVAL') {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', { token: tok, body });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  const r = await call(h, 'POST', '/v1/solo/runs', {
    token: tok,
    body: { quoteId: q.body.data.quoteId, ...(format && { format }) },
    idem: idemKey('create'),
  });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  return r.body.data.run;
}

async function answer(tok: string, run: { runId: string; revision: number }, correct: boolean, thinkMs = 0) {
  const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
    token: tok,
    body: { expectedRevision: run.revision },
  });
  expect(n.status, JSON.stringify(n.body.error)).toBe(200);
  const q = n.body.data.question;
  h.clock.t += thinkMs;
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
  it('creates a profile with 20 靈感 (credit-v2) and no answers in payloads', async () => {
    const tok = await token(h, uid());
    const me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.status).toBe(200);
    expect(me.body.data.credits.free).toBe(20);
    expect(me.body.data.wallet).toEqual({ coins: 0, gems: 0, coinsDebt: 0, gemsDebt: 0 });
  });

  it('charges exactly one credit, replays idempotently and scores level 1 = 168 (118 with combo, 50 for speed)', async () => {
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
    expect(credits.body.data.free).toBe(19);

    let run = r1.body.data.run;
    for (let i = 0; i < 5; i++) {
      const { question, result } = await answer(tok, run, true);
      // the question payload never contains correctness or answer keys
      expect(JSON.stringify(question)).not.toMatch(/correct|canonical|aliases|"isCorrect"/);
      expect(result.correct).toBe(true);
      run = result.run;
    }
    expect(run.classic.level).toBe(2);
    expect(run.score).toBe(168);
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
    expect(Number(history.body.data.runs[0].score)).toBe(168);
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
    // reopening the app during the reveal gives the question and its answer back
    const again = await call(h, 'GET', `/v1/solo/runs/${run.runId}`, { token: tok });
    expect(again.body.data.last).toMatchObject({
      question: { questionId: q.questionId },
      reveal: { correctOptionId: 'a' },
      correct: false,
      optionId: null,
    });
    expect(again.body.data.marks).toEqual([{ index: 0, correct: false }]);
    // nothing is explained while the run goes on
    const early = await call(h, 'GET', `/v1/me/runs/${run.runId}/review`, { token: tok });
    expect(early.body.data.questions).toEqual([]);
    await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: late.body.data.run.revision },
      idem: idemKey('fin'),
    });
    const review = await call(h, 'GET', `/v1/me/runs/${run.runId}/review`, { token: tok });
    expect(review.body.data.questions).toMatchObject([
      { questionIndex: 0, questionId: q.questionId, correctOptionId: 'a', mine: false, optionId: null },
    ]);
    const other = await call(h, 'GET', `/v1/me/runs/${run.runId}/review`, { token: await token(h, uid()) });
    expect(other.body.data.questions).toEqual([]);
  });

  it('cancel before the first reveal refunds the credit exactly once', async () => {
    const tok = await token(h, uid());
    const run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    const before = await call(h, 'GET', '/v1/credits', { token: tok });
    const c = await call(h, 'POST', `/v1/solo/runs/${run.runId}/cancel`, { token: tok, body: {}, idem: idemKey('c') });
    expect(c.status, JSON.stringify(c.body.error)).toBe(200);
    const after = await call(h, 'GET', '/v1/credits', { token: tok });
    // above the natural cap (start grant 20) the refunded credit goes to the reserve: nothing is lost
    expect(after.body.data.free + after.body.data.reserve).toBe(before.body.data.free + before.body.data.reserve + 1);
  });

  it('a pool shortage between quote and start charges nothing and leaves no run (T03-V13-01)', async () => {
    const user = uid();
    const tok = await token(h, user);
    const body = { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty: 'EASY' };
    const q = await call(h, 'POST', '/v1/solo/entry-quotes', { token: tok, body });
    expect(q.status, JSON.stringify(q.body.error)).toBe(201);
    const before = (await call(h, 'GET', '/v1/credits', { token: tok })).body.data;
    // every question of the topic is revoked after the quote was given
    const revoked = await h.admin<{ question_id: string }[]>`
      INSERT INTO content.revoked_questions (question_id, reason, revoked_by)
      SELECT DISTINCT rv.question_id, 'test shortage', 'test'
      FROM content.release_topic_variants tv
      JOIN content.release_variants rv ON rv.release_id = tv.release_id AND rv.variant_id = tv.variant_id
      WHERE tv.topic_id = ${topicId}
      ON CONFLICT DO NOTHING
      RETURNING question_id`;
    expect(revoked.length).toBeGreaterThan(0);
    try {
      const r = await call(h, 'POST', '/v1/solo/runs', {
        token: tok,
        body: { quoteId: q.body.data.quoteId },
        idem: idemKey('short'),
      });
      expect(r.body.error?.code).toBe('POOL_UNAVAILABLE');
      const after = (await call(h, 'GET', '/v1/credits', { token: tok })).body.data;
      expect([after.free, after.reserve]).toEqual([before.free, before.reserve]);
      const [row] = await h.admin<{ runs: number; spends: number; used: number }[]>`
        SELECT (SELECT count(*)::int FROM game.solo_runs WHERE user_id = ${user}) AS runs,
               (SELECT count(*)::int FROM economy.entry_spends WHERE user_id = ${user}) AS spends,
               (SELECT count(*)::int FROM economy.entry_quotes WHERE user_id = ${user} AND used_at IS NOT NULL) AS used`;
      expect(row).toEqual({ runs: 0, spends: 0, used: 0 });
    } finally {
      await h.admin`DELETE FROM content.revoked_questions WHERE question_id = ANY(${revoked.map((x) => x.question_id)}::uuid[])`;
    }
  });

  it('a checkpoint counts on the Taipei day it is reached: capped at 23:59, paid again after midnight (T03-06)', async () => {
    const user = uid();
    await call(h, 'GET', '/v1/me', { token: await token(h, user) });
    const cfg = DEFAULT_CONFIG;
    const runId = uid();
    const breakdown = { base: 20, noDamage: 10, combo: 0, fast: 0, raw: 30 };
    const award = (index: number, iso: string) =>
      h.admin.begin((tx) => awardCheckpoint(tx as never, cfg, user, runId, index, breakdown, Date.parse(iso)));
    const before = '2026-12-20T15:59:00.000Z'; // 23:59 on 12/20 in Taipei
    const after = '2026-12-20T16:00:30.000Z'; // 00:00:30 on 12/21
    const day1 = dayKey(Date.parse(before), cfg.global.rewardTimezone);
    expect(day1).toBe('2026-12-20');
    // the run started on 12/20 and the player already used today's milestone chests
    await h.admin`INSERT INTO economy.daily_counters (user_id, day_key, counter, value)
      VALUES (${user}, ${day1}, 'chests', ${cfg.rewards.dailyChests})`;
    const capped = await award(1, before);
    expect(capped.awarded).toBe(0);
    const next = await award(2, after);
    expect(next).toMatchObject({ awarded: 30, replayed: false });
    // replaying a checkpoint on the new day never pays twice or moves it to another day
    expect(await award(2, '2026-12-21T03:00:00.000Z')).toEqual({ awarded: 30, replayed: true });
    const rows = await h.admin<{ checkpoint_index: number; awarded: number; day_key: string }[]>`
      SELECT checkpoint_index, awarded, day_key FROM economy.chest_awards WHERE run_id = ${runId} ORDER BY checkpoint_index`;
    expect(rows).toEqual([
      { checkpoint_index: 1, awarded: 0, day_key: '2026-12-20' },
      { checkpoint_index: 2, awarded: 30, day_key: '2026-12-21' },
    ]);
    const counters = await h.admin<{ day_key: string; counter: string; value: number }[]>`
      SELECT day_key, counter, value::int AS value FROM economy.daily_counters WHERE user_id = ${user} ORDER BY day_key, counter`;
    expect(counters.filter((c) => c.value > 0)).toEqual([
      { day_key: '2026-12-20', counter: 'chests', value: cfg.rewards.dailyChests + 1 },
      { day_key: '2026-12-21', counter: 'chest_coins', value: 30 },
      { day_key: '2026-12-21', counter: 'chests', value: 1 },
    ]);
  });

  it('經典十題 pays for right, fast and accurate answers, and a weak half still earns some XP', async () => {
    const tok = await token(h, uid());
    let run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' }, 'TEN');
    const seen: { awarded?: number; xp?: number }[] = [];
    let settlement: Record<string, unknown> | null = null;
    // two of five, then four of five
    for (const [i, right] of [true, true, false, false, false, true, true, true, true, false].entries()) {
      // the first two right answers come late, after more than 40% of the time
      const { question, result } = await answer(tok, run, right, i < 2 ? 12_000 : 0);
      expect(typeof question.category).toBe('string');
      run = result.run;
      seen.push(...result.events.filter((e: { type: string }) => e.type === 'LEVEL_CLEARED'));
      settlement = result.settlement ?? settlement;
    }
    expect(run.state).toBe('FINISHED');
    expect(seen).toMatchObject([
      { tenCorrect: 2, tenPay: { answers: 6, speed: 0, accuracy: 0 }, awarded: 6, xp: 4 },
      // six of ten right: the first step of the accuracy reward
      { tenCorrect: 4, tenPay: { answers: 12, speed: 8, accuracy: 5 }, awarded: 25, xp: 10 },
    ]);
    expect(settlement).toMatchObject({
      classicCoins: 31,
      tenPay: { answers: 18, speed: 8, accuracy: 5 },
      xp: 14,
    });
    const me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.wallet.coins).toBe(31);
    const reload = await call(h, 'GET', `/v1/solo/runs/${run.runId}`, { token: tok });
    expect(reload.body.data.settlement).toEqual(settlement);
  });

  it('a survival run that ends before its first chest pays for the right answers instead', async () => {
    const tok = await token(h, uid());
    let run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' }, 'SURVIVAL');
    for (const right of [true, true, true, false]) run = (await answer(tok, run, right)).result.run;
    const end = () =>
      call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
        token: tok,
        body: { expectedRevision: run.revision },
        idem: idemKey('fin'),
      });
    expect((await end()).body.data.settlement).toMatchObject({ classicCoins: 6 });
    await end();
    const me = await call(h, 'GET', '/v1/me', { token: tok });
    expect(me.body.data.wallet.coins).toBe(6);
  });

  it('a survival run still pays for its right answers once the daily chests are used up', async () => {
    const user = uid();
    const tok = await token(h, user);
    let run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' }, 'SURVIVAL');
    await h.admin`INSERT INTO economy.daily_counters (user_id, day_key, counter, value)
      VALUES (${user}, ${dayKey(h.clock.now(), 'Asia/Taipei')}, 'chests', ${DEFAULT_CONFIG.rewards.dailyChests})`;
    for (let i = 0; i < 15; i++) run = (await answer(tok, run, true)).result.run;
    const end = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: idemKey('fin'),
    });
    expect(end.body.data.settlement).toMatchObject({ classicCoins: 30 });
    expect((await call(h, 'GET', '/v1/me', { token: tok })).body.data.wallet.coins).toBe(30);
  });

  // guests and formal Classic (Owner policy C, 2026-12-11): test/guest-policy.db.test.ts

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
  it('10/10 → 3 stars, first-clear + first-three-star coins once; every game pays for its right answers', async () => {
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
      // NORMAL: first clear 15 + first three-star 45 = 60, granted once only; 2 for each right answer every time
      expect(me.body.data.wallet.coins).toBe(60 + 20 * (round + 1));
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
    await h.admin`UPDATE game.profiles SET showcase = ARRAY['first_exam'], deleted_at = ${new Date(now - ACCOUNT_RESTORE_MS)}
                  WHERE user_id = ${goneUser}`;
    await h.admin`INSERT INTO ops.account_deletion_jobs (user_id, status) VALUES (${goneUser}, 'PENDING')`;
    await processDeletions(h.api, now);
    expect((await typed(goneUser))[0]!.private_text).toBeNull();
    // the achievement showcase (NEW-PROF-06) goes with the rest of the profile
    const [p] = await h.admin<{ showcase: string[] }[]>`SELECT showcase FROM game.profiles WHERE user_id = ${goneUser}`;
    expect(p!.showcase).toEqual([]);
  });
});

describe('committed open cache and locked fallback', () => {
  async function fixture() {
    const id = uid(),
      tok = await token(h, id);
    const run = await start(tok, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    const path = '/v1/solo/runs/' + run.runId;
    const open = await call(h, 'POST', path + '/next', { token: tok, body: { expectedRevision: run.revision } });
    const { question: q, run: current } = open.body.data;
    const body = {
      expectedRevision: current.revision,
      questionId: q.questionId,
      variantId: q.variantId,
      requestId: idemKey('same'),
      answerMode: 'MULTIPLE_CHOICE',
      optionId: 'a',
    };
    const send = () => call(h, 'POST', path + '/answers', { token: tok, body });
    return { id, tok, run, send, q };
  }
  it('charges the limiter once per concurrent request and answers once', async () => {
    const { id, run, send } = await fixture();
    const pair = await Promise.all([send(), send()]);
    expect(pair.map((r) => r.body.data?.replayed).sort()).toEqual([false, true]);
    const [r] = await h.admin`SELECT count(*)::int AS n FROM game.solo_answers WHERE run_id=${run.runId}`;
    expect(r!.n).toBe(1);
    const [lim] = await h.admin`SELECT hits FROM ops.rate_limits_ephemeral WHERE actor=${id} AND bucket='answer'`;
    expect(lim!.hits).toBe(2);
  });
  it('ban, deletion and rate limit all block cached submits without writing an answer', async () => {
    const { id, run, send } = await fixture();
    await h.admin`UPDATE game.profiles SET banned_until=${new Date(h.clock.now() + 3600000)} WHERE user_id=${id}`;
    expect((await send()).body.error?.code).toBe('BANNED');
    await h.admin`UPDATE game.profiles SET banned_until=NULL,deleted_at=now() WHERE user_id=${id}`;
    expect((await send()).body.error?.code).toBe('UNAUTHORIZED');
    await h.admin`UPDATE game.profiles SET deleted_at=NULL WHERE user_id=${id}`;
    await h.admin`UPDATE ops.rate_limits_ephemeral SET hits=120 WHERE actor=${id} AND bucket='answer'`;
    expect((await send()).body.error?.code).toBe('RATE_LIMITED');
    expect(await h.admin`SELECT 1 FROM game.solo_answers WHERE run_id=${run.runId}`).toHaveLength(0);
  });
  it('uses locked timeout reconciliation once the server deadline passes', async () => {
    const { send, q } = await fixture();
    h.clock.advance(q.limitMs + 1);
    expect((await send()).body.data).toMatchObject({ late: true, kind: 'TIMEOUT', correct: false });
  });
  it('checks the current maintenance switch before opening even when cached', async () => {
    const { send, tok, run } = await fixture();
    const answered = await send();
    await h.admin`INSERT INTO ops.runtime_flags(flag,enabled,reason,set_by,expires_at) VALUES('maintenance',true,'test','test',${new Date(h.clock.now() + 30000)})`;
    try {
      const res = await call(h, 'POST', '/v1/solo/runs/' + run.runId + '/next', {
        token: tok,
        body: { expectedRevision: answered.body.data.run.revision },
      });
      expect(res.body.error?.code).toBe('MAINTENANCE');
    } finally {
      await h.admin`DELETE FROM ops.runtime_flags WHERE flag='maintenance'`;
    }
  });
});
