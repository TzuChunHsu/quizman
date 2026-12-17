/**
 * Topic analytics (NEW-ANALYTICS-*, docs/ANALYTICS_METRICS.md) against real PostgreSQL. Runs are played through the
 * real API, then the incremental job builds facts. Covers: metric definitions (pass, completion, first attempt,
 * three stars, attempts to first pass), cancelled/abandoned runs, exact distinct players across days and months
 * (Asia/Taipei), idempotent re-runs and backfill, late finishes, synthetic and excluded runs, guests, question
 * metrics, reconciliation, the signed admin API with CSV, and query time on a large history.
 */
import { signRequest } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweepRuns } from '../src/services/solo';
import {
  buildFacts,
  ingestTopicRuns,
  MIN,
  questionMetrics,
  reconcile,
  rebuildRuns,
  refreshDaily,
  runAnalyticsJob,
  startBackfill,
  topicMetrics,
  topicTrend,
} from '../src/services/analytics';
import { call, idemKey, publishSynthetic, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
const A = uid();
const B = uid();
const C = uid();
const D = uid();
const ops1 = uid();
const ops2 = uid();
const DAY = '2026-12-10';
const all = { from: '2026-12-01', to: '2027-01-31', includeSynthetic: true };

beforeAll(async () => {
  h = await setup('analytics');
  const r = await publishSynthetic(h, { releaseId: 'r-ana-1', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${ops1}, 'OPS'), (${ops2}, 'OPS')`;
});
afterAll(async () => h?.close());

const codeOf = (q: { promptText?: string }) => /測試題 (\d+)/.exec(q.promptText ?? '')![1]!;

async function start(tok: string, difficulty: 'EASY' | 'NORMAL' | 'HARD', answerMode = 'MULTIPLE_CHOICE') {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
    token: tok,
    body: { mode: 'TOPIC', answerMode, topicId, difficulty },
  });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  const r = await call(h, 'POST', '/v1/solo/runs', {
    token: tok,
    body: { quoteId: q.body.data.quoteId },
    idem: idemKey('c'),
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
  h.clock.advance(1500);
  const a = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
    token: tok,
    body: {
      questionId: q.questionId,
      variantId: q.variantId,
      requestId: idemKey('a'),
      expectedRevision: n.body.data.run.revision,
      ...sub,
    },
  });
  expect(a.status, JSON.stringify(a.body.error)).toBe(200);
  return a.body.data.run;
}

/** Plays a whole 10-question topic run with `correct` right answers; returns the run id. */
async function play(
  user: string,
  difficulty: 'EASY' | 'NORMAL' | 'HARD',
  correct: number,
  answerMode = 'MULTIPLE_CHOICE',
) {
  const tok = await token(h, user, { expInS: 86_400 });
  let run = await start(tok, difficulty, answerMode);
  for (let i = 0; i < 10; i++) run = await answer(tok, run, i < correct);
  if (run.state !== 'FINISHED') {
    const f = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: idemKey('f'),
    });
    run = f.body.data.run;
  }
  expect(run.state).toBe('FINISHED');
  return run.runId as string;
}

const overall = (rows: Awaited<ReturnType<typeof topicMetrics>>) =>
  rows.find((r) => r.topicId === topicId && r.answerMode === 'ALL' && r.difficulty === 'ALL')!;

describe('topic analytics', () => {
  let aFirst: string;
  let bRun: string;
  let cancelled: string;
  let abandoned: string;

  it('builds facts from real runs: outcomes, stars, attempts, credits and rewards', async () => {
    aFirst = await play(A, 'EASY', 5); // 5/10: no star → completed, not passed
    await play(A, 'EASY', 7); // 7/10: 1 star → passed on attempt 2
    bRun = await play(B, 'EASY', 10); // 3 stars on attempt 1

    // C cancels before the first question (refunded)
    const tc = await token(h, C, { expInS: 86_400 });
    const rc = await start(tc, 'EASY');
    const cc = await call(h, 'POST', `/v1/solo/runs/${rc.runId}/cancel`, { token: tc, body: {}, idem: idemKey('x') });
    expect(cc.status, JSON.stringify(cc.body.error)).toBe(200);
    cancelled = rc.runId;

    // D answers 3 and walks away: the idle sweep ends the run
    const td = await token(h, D, { expInS: 86_400 });
    let rd = await start(td, 'NORMAL');
    for (let i = 0; i < 3; i++) rd = await answer(td, rd, true);
    abandoned = rd.runId;
    h.clock.advance(31 * 60_000);
    await sweepRuns(h.api, h.clock.now());

    const job = await runAnalyticsJob(h.api, h.clock.now());
    expect(job).toMatchObject({ fresh: 5, caughtUp: true });

    const facts = await h.admin<
      {
        run_id: string;
        user_id: string;
        outcome: string;
        passed: boolean;
        three_star: boolean;
        attempt_no: number;
        credits_spent: number;
        reward_coins: string;
        answered: number;
        synthetic: boolean;
        day: string;
      }[]
    >`SELECT run_id, user_id, outcome, passed, three_star, attempt_no, credits_spent, reward_coins::text, answered, synthetic, day::text FROM analytics.topic_runs ORDER BY started_at`;
    expect(facts.map((f) => [f.outcome, f.passed, f.three_star, f.attempt_no])).toEqual([
      ['COMPLETED', false, false, 1],
      ['COMPLETED', true, false, 2],
      ['COMPLETED', true, true, 1],
      ['CANCELLED', false, false, 1], // attempt numbers count only runs that were not cancelled
      ['ABANDONED', false, false, 1],
    ]);
    expect(facts.find((f) => f.run_id === cancelled)!.credits_spent).toBe(0); // refunded
    expect(facts.find((f) => f.run_id === bRun)!.credits_spent).toBe(1);
    expect(Number(facts.find((f) => f.run_id === bRun)!.reward_coins)).toBeGreaterThan(0); // first clear + 3 stars
    expect(Number(facts.find((f) => f.run_id === aFirst)!.reward_coins)).toBe(0);
    expect(facts.find((f) => f.run_id === abandoned)!.answered).toBe(3);
    expect(facts.every((f) => f.synthetic && f.day === DAY)).toBe(true);
    // every shown question is a fact; the cancelled run showed none
    const n = (await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM analytics.topic_answers`)[0]!.n;
    expect(n).toBe(33);
  });

  it('computes the documented metrics; rates stay null below the minimum sample', async () => {
    const m = overall(await topicMetrics(h.api, all));
    expect(m).toMatchObject({
      players: 3, // A, B, D — C only cancelled
      firstTimePlayers: 3,
      started: 4,
      cancelled: 1,
      completed: 3,
      passed: 2,
      failed: 1,
      abandoned: 1,
      creditsSpent: 4,
      avgAttemptsToFirstPass: 1.5, // A on attempt 2, B on attempt 1
    });
    expect(m.passRate).toEqual({ rate: null, num: 2, den: 3 });
    expect(m.completionRate).toEqual({ rate: null, num: 3, den: 4 });
    expect(m.playerPassRate).toEqual({ rate: null, num: 2, den: 3 });
    expect(m.firstAttemptPassRate).toEqual({ rate: null, num: 1, den: 2 });
    expect(m.threeStarRate).toEqual({ rate: null, num: 1, den: 3 });
    expect(m.accuracy).toMatchObject({ num: 25, den: 33 }); // 5 + 7 + 10 + 3
    expect(m.accuracy.rate).toBeCloseTo(25 / 33, 3); // 33 ≥ MIN.answers
    expect(MIN.runs).toBeGreaterThan(m.completed);
    const easy = (await topicMetrics(h.api, all)).find((r) => r.difficulty === 'EASY' && r.answerMode === 'ALL')!;
    expect(easy).toMatchObject({ players: 2, started: 3 });
    expect(m.masteryPlayers).toBe(0);
  });

  it('is idempotent: running again, backfilling and the late pass never double count', async () => {
    await runAnalyticsJob(h.api, h.clock.now());
    await startBackfill(h.api, '2026-12-01');
    await runAnalyticsJob(h.api, h.clock.now());
    const n = (await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM analytics.topic_runs`)[0]!.n;
    expect(n).toBe(5);

    // a run whose finish time lands before the cursor (deadline-dated finish) is still picked up
    const late = await play(A, 'HARD', 0);
    await h.admin`UPDATE game.solo_runs SET finished_at = ${new Date(h.clock.now() - 10 * 60_000)} WHERE run_id = ${late}`;
    await h.admin`UPDATE analytics.job_state SET cursor_at = ${new Date(h.clock.now() - 5 * 60_000)}`;
    const r = await ingestTopicRuns(h.api, h.clock.now());
    expect(r.late).toBe(1);
    expect(overall(await topicMetrics(h.api, all)).started).toBe(5);

    // an entry refunded after its fact was built (e.g. a support refund) is corrected: credits spent drop to 0
    const [paid] = await h.admin<{ run_id: string; credits_spent: number }[]>`
      SELECT run_id, credits_spent FROM analytics.topic_runs WHERE credits_spent > 0 ORDER BY run_id LIMIT 1`;
    const before = overall(await topicMetrics(h.api, all)).creditsSpent;
    h.clock.advance(60_000);
    await h.admin`UPDATE economy.entry_spends SET refunded_at = ${new Date(h.clock.now())}, refund_reason = 'support'
      WHERE run_id = ${paid!.run_id}`;
    const fix = await ingestTopicRuns(h.api, h.clock.now());
    expect(fix.refunded).toBe(1);
    expect(overall(await topicMetrics(h.api, all)).creditsSpent).toBe(before - paid!.credits_spent);
    expect((await ingestTopicRuns(h.api, h.clock.now())).refunded).toBe(0); // corrected once
  });

  it('moves its cursor by (finished_at, run_id), so runs that end at the same instant are never skipped', async () => {
    const tie = new Date(h.clock.now() - 60 * 60_000);
    // database times carry microseconds; a cursor kept as a JS Date (milliseconds) would never match them
    await h.admin`UPDATE game.solo_runs SET finished_at = ${tie}::timestamptz + interval '123 microseconds'
      WHERE mode = 'TOPIC' AND state IN ('FINISHED', 'CANCELLED')`;
    const n = (
      await h.admin<{ n: number }[]>`
        SELECT count(*)::int AS n FROM game.solo_runs WHERE mode = 'TOPIC' AND state IN ('FINISHED', 'CANCELLED')`
    )[0]!.n;
    expect(n).toBeGreaterThan(2);
    await h.admin`UPDATE analytics.job_state SET cursor_at = ${new Date(tie.getTime() - 1)}, last_result = '{}'`;
    let fresh = 0;
    for (let i = 0; i < n; i++) {
      const step = await ingestTopicRuns(h.api, h.clock.now(), 2);
      fresh += step.fresh;
      if (step.caughtUp) break;
    }
    // every tied run comes through the cursor itself, not only through the late pass
    expect(fresh).toBe(n);
  });

  it('leaves synthetic runs out unless asked (development only)', async () => {
    expect(await topicMetrics(h.api, { from: all.from, to: all.to })).toEqual([]);
    const path = `/internal/analytics/topics?from=${all.from}&to=${all.to}&includeSynthetic=true&format=csv`;
    const ts = h.clock.now();
    const res = await h.app.request(path, {
      headers: {
        'X-KA-Timestamp': String(ts),
        'X-KA-Signature': await signRequest(SECRETS.publishSigning, 'GET', path, '', ts),
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/text\/csv/);
    const lines = (await res.text()).trim().split('\n');
    expect(lines[0]).toMatch(/^topicId,name,category,answerMode,difficulty,players,/);
    expect(lines[0]).toContain('passRate,passRate_n');
    expect(lines.length).toBeGreaterThan(1);
  });

  it('counts distinct players exactly across Taipei days and months', async () => {
    // 23:50 on 31 Dec in Taipei = 15:50 UTC; the run ends after midnight but belongs to the day it started
    h.clock.t = Date.parse('2026-12-31T15:50:00Z');
    await play(B, 'NORMAL', 8);
    h.clock.t = Date.parse('2027-01-01T03:00:00Z');
    await play(B, 'NORMAL', 9);
    await runAnalyticsJob(h.api, h.clock.now());
    const days = await h.admin<{ day: string }[]>`
      SELECT day::text FROM analytics.topic_runs WHERE user_id = ${B} ORDER BY started_at`;
    expect(days.map((d) => d.day)).toEqual([DAY, '2026-12-31', '2027-01-01']);

    const range = { from: '2026-12-31', to: '2027-01-01', includeSynthetic: true };
    const daily = await topicTrend(h.api, range, 'day');
    expect(daily.map((d) => [d.period, d.players])).toEqual([
      ['2026-12-31', 1],
      ['2027-01-01', 1],
    ]);
    expect(overall(await topicMetrics(h.api, range)).players).toBe(1); // not 1 + 1
    const monthly = await topicTrend(h.api, all, 'month');
    expect(monthly.map((d) => [d.period, d.players])).toEqual([
      ['2026-12-01', 3],
      ['2027-01-01', 1],
    ]);
    expect(overall(await topicMetrics(h.api, all)).players).toBe(3); // B counted once over both months
    // the rollup agrees with the facts
    const [roll] = await h.admin<{ started: number }[]>`
      SELECT COALESCE(sum(started), 0)::int AS started FROM analytics.topic_daily WHERE topic_id = ${topicId}`;
    expect(roll!.started).toBe(0); // synthetic runs never enter the rollup
  });

  it('filters by account type; a guest who links an account keeps one id and is counted once', async () => {
    await h.admin`UPDATE game.profiles SET is_guest = true WHERE user_id = ${D}`;
    await rebuildRuns(h.api, [abandoned]);
    expect(overall(await topicMetrics(h.api, { ...all, audience: 'GUEST' })).players).toBe(1);
    expect(overall(await topicMetrics(h.api, { ...all, audience: 'REGISTERED' })).players).toBe(2);
    await h.admin`UPDATE game.profiles SET is_guest = false WHERE user_id = ${D}`;
    await rebuildRuns(h.api, [abandoned]);
    expect(await topicMetrics(h.api, { ...all, audience: 'GUEST' })).toEqual([]);
    expect(overall(await topicMetrics(h.api, all)).players).toBe(3);
  });

  it('excludes a cheating account through an approved admin action, and can take it back', async () => {
    const act = (body: Record<string, unknown>) =>
      signedCall(
        h,
        'POST',
        '/internal/admin/actions',
        { requestedBy: ops1, idempotencyKey: idemKey('ana'), ...body },
        SECRETS.publishSigning,
      );
    const decide = (id: string, by: string) =>
      signedCall(
        h,
        'POST',
        `/internal/admin/actions/${id}/decisions`,
        { approver: by, decision: 'APPROVE' },
        SECRETS.publishSigning,
      );
    const req = await act({
      action: 'analytics_exclude',
      targetId: B,
      reason: '外掛答題，排除統計',
      params: { kind: 'USER', reason: 'CHEATING' },
    });
    expect(req.body.data.status, JSON.stringify(req.body)).toBe('PENDING');
    expect((await decide(req.body.data.requestId, ops1)).body.error?.code).toBe('FORBIDDEN'); // not your own request
    expect((await decide(req.body.data.requestId, ops2)).body.data.status).toBe('EXECUTED');
    let m = overall(await topicMetrics(h.api, all));
    expect(m.players).toBe(2);
    expect(m.threeStarRate.num).toBe(0);

    const back = await act({
      action: 'analytics_include',
      targetId: B,
      reason: '誤判，恢復統計',
      params: { kind: 'USER' },
    });
    await decide(back.body.data.requestId, ops2);
    m = overall(await topicMetrics(h.api, all));
    expect(m.players).toBe(3);
    const rows = await h.admin`SELECT kind, reason, revoked_at IS NOT NULL AS revoked FROM analytics.exclusions`;
    expect(rows).toEqual([{ kind: 'USER', reason: 'CHEATING', revoked: true }]);
  });

  it('serves the dashboard snapshot (all-time window included) but caps a report at 400 days', async () => {
    const snap = await signedCall(
      h,
      'GET',
      '/internal/analytics/snapshot?v=1&includeSynthetic=true',
      undefined,
      SECRETS.publishSigning,
    );
    expect(snap.status, JSON.stringify(snap.body.error)).toBe(200);
    expect(snap.body.data.windows.map((w: { window: string }) => w.window)).toEqual(['D7', 'D30', 'D90', 'ALL']);
    const allTime = snap.body.data.windows[3];
    expect(allTime.from).toBe('2020-01-01');
    expect(allTime.rows.find((r: { topicId: string | null }) => r.topicId === topicId)?.started).toBeGreaterThan(0);
    expect(snap.body.data.topics.map((t: { topicId: string }) => t.topicId)).toContain(topicId);
    const long = await signedCall(
      h,
      'GET',
      '/internal/analytics/topics?from=2020-01-01&to=2026-12-31',
      undefined,
      SECRETS.publishSigning,
    );
    expect(long.body.error?.code).toBe('VALIDATION_FAILED');
  });

  it('rejects impossible report dates as validation errors and accepts a leap day', async () => {
    const get = (path: string) => signedCall(h, 'GET', '/internal/analytics' + path, undefined, SECRETS.publishSigning);
    for (const path of [
      '/topics?from=2026-02-29&to=2026-03-01',
      '/trend?from=2026-04-30&to=2026-04-31&period=month',
      '/reconcile?from=0000-01-01&to=0000-02-01',
    ]) {
      const res = await get(path);
      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('VALIDATION_FAILED');
    }
    expect((await get('/topics?from=2028-02-29&to=2028-02-29')).status).toBe(200);
    const cursor = () => h.admin`SELECT cursor_at, last_result FROM analytics.job_state WHERE name='topic_runs'`;
    const before = await cursor();
    const backfill = await signedCall(
      h,
      'POST',
      '/internal/analytics/backfill',
      { requestedBy: ops1, fromDay: '2026-02-29' },
      SECRETS.publishSigning,
    );
    expect(backfill.status).toBe(400);
    expect(backfill.body.error?.code).toBe('VALIDATION_FAILED');
    expect(await cursor()).toEqual(before);
  });

  it('reports per-question exposure, answers, timing and the option spread to admins only', async () => {
    const qs = await questionMetrics(h.api, { ...all, topicId });
    expect(qs.reduce((n, q) => n + q.shown, 0)).toBe(63); // 33 + 10 (late) + 20 (B in Dec/Jan)
    const mc = qs.find((q) => q.answerMode === 'MULTIPLE_CHOICE' && q.answered > 0)!;
    expect(mc.correctOptionId).toBe('a');
    expect(Object.keys(mc.optionCounts).every((k) => ['a', 'b'].includes(k))).toBe(true);
    expect(mc.lastReviewedAt).toMatch(/^\d{4}-/);
    expect(mc.flags).toEqual([]); // too few answers to judge a question
    // the service secret cannot read admin analytics
    const r = await signedCall(
      h,
      'GET',
      `/internal/analytics/topics/${topicId}/questions?from=${all.from}&to=${all.to}`,
      undefined,
      SECRETS.serviceSigning,
    );
    expect(r.body.error?.code).toBe('SIGNATURE_INVALID');
  });

  it('reconciliation finds and repairs a day whose facts drifted', async () => {
    await h.admin`DELETE FROM analytics.topic_runs WHERE run_id = ${aFirst}`;
    const check = await reconcile(h.api, DAY, DAY, false);
    expect(check.mismatched).toEqual([{ day: DAY, source: 6, facts: 5 }]);
    const fixed = await reconcile(h.api, DAY, DAY);
    expect(fixed.repaired).toBe(1);
    expect((await reconcile(h.api, DAY, DAY, false)).mismatched).toEqual([]);
  });

  it('keeps attempt numbers and facts after the run rows are purged by history retention (P0-04)', async () => {
    const E = uid();
    const first = await play(E, 'EASY', 4);
    const second = await play(E, 'EASY', 4);
    await runAnalyticsJob(h.api, h.clock.now());
    // history retention deletes the whole run row once its detail is gone; the fact stays
    for (const t of ['game.solo_answers', 'game.solo_question_plan', 'game.solo_runs'])
      await h.admin`DELETE FROM ${h.admin(t)} WHERE run_id = ${first}`;
    const third = await play(E, 'EASY', 4);
    await runAnalyticsJob(h.api, h.clock.now());
    await buildFacts(h.api, [second]); // a rebuild of a later run still counts the purged one
    const facts = await h.admin<{ run_id: string; attempt_no: number; topic_attempt_no: number; day: string }[]>`
      SELECT run_id::text, attempt_no, topic_attempt_no, day::text FROM analytics.topic_runs
      WHERE user_id = ${E} ORDER BY started_at`;
    expect(facts.map((f) => [f.run_id, f.attempt_no, f.topic_attempt_no])).toEqual([
      [first, 1, 1],
      [second, 2, 2],
      [third, 3, 3],
    ]);
    // reconciliation compares only facts whose run row still exists, and never deletes a purged run's fact
    const day = facts[0]!.day;
    expect((await reconcile(h.api, day, day, false)).mismatched).toEqual([]);
    await reconcile(h.api, day, day);
    expect(
      (await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM analytics.topic_runs WHERE run_id = ${first}`)[0]!
        .n,
    ).toBe(1);
  });

  it('answers a 90-day dashboard query over a large history quickly', async () => {
    // 60,000 synthetic fact rows over 90 days and 40 topics (facts only; the game tables are untouched)
    await h.admin`
      INSERT INTO analytics.topic_runs (run_id, user_id, topic_id, answer_mode, difficulty, release_id, day, started_at,
        finished_at, outcome, question_count, answered, correct, timeouts, passes, stars, passed, three_star, duration_ms,
        answer_ms_sum, answer_ms_n, credits_spent, reward_coins, guest, attempt_no, topic_attempt_no, synthetic)
      SELECT gen_random_uuid(), ('00000000-0000-4000-8000-' || lpad((g % 5000)::text, 12, '0'))::uuid,
        ('10000000-0000-4000-8000-' || lpad((g % 40)::text, 12, '0'))::uuid,
        CASE WHEN g % 3 = 0 THEN 'TEXT_ENTRY' ELSE 'MULTIPLE_CHOICE' END,
        (ARRAY['EASY', 'NORMAL', 'HARD'])[1 + g % 3], 'r-ana-1', DATE '2026-09-12' + (g % 90),
        now(), now(), CASE WHEN g % 7 = 0 THEN 'ABANDONED' ELSE 'COMPLETED' END, 10, 10, g % 11, 0, 0,
        LEAST(3, (g % 11) / 3), (g % 11) >= 6 AND g % 7 <> 0, (g % 11) = 10 AND g % 7 <> 0, 60000, 50000, 10, 1, 0,
        false, 1 + g % 4, 1 + g % 4, false
      FROM generate_series(1, 60000) g`;
    // the per-player daily rows reports read (0032), rebuilt as the job does for every day it touches
    await h.admin`
      SELECT analytics.rebuild_topic_player_daily(array_agg(day), array_agg(topic_id))
      FROM (SELECT DISTINCT day, topic_id FROM analytics.topic_runs) k`;
    await h.admin`ANALYZE analytics.topic_runs`;
    await h.admin`ANALYZE analytics.topic_player_daily`;
    const t0 = performance.now();
    const rows = await topicMetrics(h.api, { from: '2026-09-12', to: '2026-12-10' });
    const trend = await topicTrend(h.api, { from: '2026-09-12', to: '2026-12-10' }, 'week');
    const ms = performance.now() - t0;
    expect(rows.filter((r) => r.topicId && r.answerMode === 'ALL' && r.difficulty === 'ALL')).toHaveLength(40);
    expect(rows[0]).toMatchObject({ topicId: null, name: '全部主題', players: 5000 }); // distinct across topics
    expect(rows[0]!.passRate.rate).not.toBeNull();
    expect(trend.length).toBeGreaterThanOrEqual(13);
    expect(ms).toBeLessThan(5000);
    console.log(`analytics: 90-day topic metrics + weekly trend over 60k facts in ${Math.round(ms)} ms`);

    // the daily rollup agrees with the facts it was built from
    const topic = '10000000-0000-4000-8000-000000000010'; // day index 50 and topic 10 share g
    await refreshDaily(h.api, [{ day: '2026-11-01', topic_id: topic }]);
    const [roll] = await h.admin<{ started: number; completed: number; passed: number }[]>`
      SELECT sum(started)::int AS started, sum(completed)::int AS completed, sum(passed)::int AS passed
      FROM analytics.topic_daily WHERE day = '2026-11-01' AND topic_id = ${topic}`;
    const one = (await topicMetrics(h.api, { from: '2026-11-01', to: '2026-11-01', topicId: topic })).find(
      (r) => r.answerMode === 'ALL' && r.difficulty === 'ALL',
    )!;
    expect(roll).toEqual({ started: one.started, completed: one.completed, passed: one.passed });
  });
});
