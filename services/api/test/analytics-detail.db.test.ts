/**
 * DBL-09: per-question detail (analytics.topic_answers, which carries player ids) is kept 30 Taipei days, then only
 * the per-question daily aggregate (analytics.question_daily, no player ids) remains. Covers: reports read the same
 * before and after the detail is deleted, the rebuild is idempotent, the detail is never recreated before the
 * horizon, and an exclusion found after the detail is gone is caught by the nightly check and fixed with a correction.
 */
import { dayKey } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildFacts,
  checkQuestionDaily,
  detailHorizon,
  purgeTopicAnswers,
  questionMetrics,
  refreshQuestionDaily,
  runAnalyticsJob,
  setExclusion,
  topicMetrics,
} from '../src/services/analytics';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
const A = uid();
const B = uid();
const DAY_MS = 86_400_000;
const all = { from: '2026-01-01', to: '2027-12-31', includeSynthetic: true };
const runs: string[] = [];

beforeAll(async () => {
  h = await setup('analytics_detail');
  const r = await publishSynthetic(h, { releaseId: 'r-ana-d', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
});
afterAll(async () => h?.close());

async function play(user: string, difficulty: 'EASY' | 'NORMAL', correct: number) {
  const tok = await token(h, user, { expInS: 86_400 });
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
    token: tok,
    body: { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty },
  });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  const s = await call(h, 'POST', '/v1/solo/runs', {
    token: tok,
    body: { quoteId: q.body.data.quoteId },
    idem: idemKey('c'),
  });
  let run = s.body.data.run;
  for (let i = 0; i < 10; i++) {
    const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
      token: tok,
      body: { expectedRevision: run.revision },
    });
    const qq = n.body.data.question;
    h.clock.advance(1200);
    const a = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
      token: tok,
      body: {
        questionId: qq.questionId,
        variantId: qq.variantId,
        requestId: idemKey('a'),
        expectedRevision: n.body.data.run.revision,
        answerMode: 'MULTIPLE_CHOICE',
        optionId: i < correct ? 'a' : 'b',
      },
    });
    expect(a.status, JSON.stringify(a.body.error)).toBe(200);
    run = a.body.data.run;
  }
  if (run.state !== 'FINISHED') {
    const f = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: idemKey('f'),
    });
    run = f.body.data.run;
  }
  expect(run.state).toBe('FINISHED');
  runs.push(run.runId);
}

const qdRows = () =>
  h.admin`SELECT day::text, topic_id, variant_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic,
    shown, answered, correct, wrong, timeouts, passes, ms_sum::text, ms_n, option_counts
    FROM analytics.question_daily ORDER BY 1, 3, 4, 5, 7, 8`;
const strip = (rows: Awaited<ReturnType<typeof questionMetrics>>) =>
  rows.map(({ lastReviewedAt: _l, ...r }) => r).sort((a, b) => a.variantId.localeCompare(b.variantId));

describe('per-question detail for 30 days, then the daily aggregate (DBL-09)', () => {
  let before: { q: ReturnType<typeof strip>; t: Awaited<ReturnType<typeof topicMetrics>> };
  let day: string;

  it('builds the aggregate with the facts, idempotently', async () => {
    await play(A, 'EASY', 6);
    await play(A, 'EASY', 9);
    await play(B, 'NORMAL', 3);
    await runAnalyticsJob(h.api, h.clock.now());
    [{ day }] = (await h.admin<
      { day: string }[]
    >`SELECT min(day)::text AS day FROM analytics.topic_runs`) as unknown as [{ day: string }];
    const first = await qdRows();
    expect(first.length).toBeGreaterThan(0);
    const [{ shown }] = (await h.admin<
      { shown: number }[]
    >`SELECT sum(shown)::int AS shown FROM analytics.question_daily`) as unknown as [{ shown: number }];
    expect(shown).toBe(30);
    // no player id in the aggregate
    const cols = await h.admin<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns WHERE table_schema = 'analytics' AND table_name = 'question_daily'`;
    expect(cols.map((c) => c.column_name)).not.toContain('user_id');
    expect(cols.map((c) => c.column_name)).not.toContain('run_id');
    await refreshQuestionDaily(h.api, [{ day, topic_id: topicId }]);
    await refreshQuestionDaily(h.api, [{ day, topic_id: topicId }]);
    expect(await qdRows()).toEqual(first);
    before = { q: strip(await questionMetrics(h.api, { ...all, topicId })), t: await topicMetrics(h.api, all) };
    expect(before.q.reduce((n, q) => n + q.answered, 0)).toBe(30);
    expect(Object.values(before.q[0]!.optionCounts).length).toBeGreaterThan(0);
  });

  it('keeps the detail inside 30 days, then aggregates the day and deletes its detail in batches', async () => {
    const early = await purgeTopicAnswers(h.api, h.clock.now() + 10 * DAY_MS);
    expect(early).toMatchObject({ applied: true, daysAggregated: 0, removed: 0 });
    const [{ n: kept }] = (await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM analytics.topic_answers`) as unknown as [{ n: number }];
    expect(kept).toBe(30);

    const later = h.clock.now() + 40 * DAY_MS;
    const res = await purgeTopicAnswers(h.api, later, { batch: 7 });
    expect(res).toMatchObject({ applied: true, daysAggregated: 1, removed: 30, horizon: dayKey(later - 30 * DAY_MS) });
    const [{ n }] = (await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM analytics.topic_answers`) as unknown as [{ n: number }];
    expect(n).toBe(0);
    // every report reads the same as before
    expect(strip(await questionMetrics(h.api, { ...all, topicId }))).toEqual(before.q);
    expect(await topicMetrics(h.api, all)).toEqual(before.t);
    // and running it again changes nothing
    expect(await purgeTopicAnswers(h.api, later)).toMatchObject({ daysAggregated: 0, removed: 0 });
  });

  it('never recreates detail before the horizon, and a rebuild keeps the frozen aggregate', async () => {
    const snap = await qdRows();
    await h.api.begin((tx) => buildFacts(tx, runs));
    const [{ n }] = (await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM analytics.topic_answers`) as unknown as [{ n: number }];
    expect(n).toBe(0);
    expect(await refreshQuestionDaily(h.api, [{ day, topic_id: topicId }])).toEqual({ rebuilt: 0, frozen: 1 });
    expect(await qdRows()).toEqual(snap);
    expect((await detailHorizon(h.api)) > day).toBe(true);
    expect((await checkQuestionDaily(h.api, day, day)).mismatched).toEqual([]);
  });

  it('an exclusion after the detail is gone is reported by the nightly check and fixed by a correction', async () => {
    const ex = await h.api.begin((tx) =>
      setExclusion(tx, { kind: 'USER', target: A, exclude: true, reason: 'CHEATING', requestId: uid() }),
    );
    expect(ex.questionDaysFrozen).toBe(1);
    const check = await checkQuestionDaily(h.api, day, day);
    expect(check.mismatched).toEqual([{ day, runs_answered: 10, runs_correct: 3, agg_answered: 30, agg_correct: 18 }]);
    // the Owner adds signed deltas (one row here; per question in practice)
    await h.admin`
      INSERT INTO analytics.question_daily_corrections (day, topic_id, answer_mode, difficulty, release_id, guest,
        first_attempt, synthetic, variant_id, question_id, question_version_id, prompt_type, shown, answered, correct,
        reason, created_by)
      SELECT day, topic_id, answer_mode, difficulty, release_id, guest, first_attempt, synthetic, variant_id,
        question_id, question_version_id, prompt_type, -20, -20, -15, '排除作弊帳號 A', 'owner'
      FROM analytics.question_daily WHERE day = ${day}::date LIMIT 1`;
    expect((await checkQuestionDaily(h.api, day, day)).mismatched).toEqual([]);
    const q = await questionMetrics(h.api, { ...all, topicId });
    expect(q.reduce((n, r) => n + r.answered, 0)).toBe(10);
    // corrections are append-only, also for the API role
    await expect(h.api`DELETE FROM analytics.question_daily_corrections`).rejects.toThrow();
  });

  it('deletes the run facts of a frozen day and continues attempt numbers from the counters (P0-10)', async () => {
    // the purge above froze the day: its facts are gone, the counters hold A's two EASY runs and B's one
    expect(await h.admin`SELECT count(*)::int AS n FROM analytics.topic_runs WHERE day = ${day}::date`).toEqual([
      { n: 0 },
    ]);
    expect(
      await h.admin`SELECT user_id::text, difficulty, runs FROM analytics.topic_player_tiers ORDER BY runs DESC`,
    ).toEqual([
      { user_id: A, difficulty: 'EASY', runs: 2 },
      { user_id: B, difficulty: 'NORMAL', runs: 1 },
    ]);
    // 40 days later A plays EASY again: the third attempt of the tier and of the topic
    h.clock.advance(40 * DAY_MS);
    await play(A, 'EASY', 8);
    await runAnalyticsJob(h.api, h.clock.now());
    const [fact] = await h.admin<{ attempt_no: number; topic_attempt_no: number }[]>`
      SELECT attempt_no, topic_attempt_no FROM analytics.topic_runs WHERE run_id = ${runs[runs.length - 1]!}`;
    expect(fact).toEqual({ attempt_no: 3, topic_attempt_no: 3 });
    // a rebuild of the old runs adds nothing for the frozen day
    await h.api.begin((tx) => buildFacts(tx, runs.slice(0, 3)));
    expect(await h.admin`SELECT count(*)::int AS n FROM analytics.topic_runs WHERE day = ${day}::date`).toEqual([
      { n: 0 },
    ]);
  });
});
