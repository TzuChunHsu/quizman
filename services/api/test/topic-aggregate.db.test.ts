/**
 * P0-10 (migration 0032, Owner decision 2026-12-12): topic reports read analytics.topic_player_daily (one row per
 * player, Taipei day and topic tier) instead of one fact per run, and the run facts of a day are deleted once its
 * detail horizon passes. Covers: every report and filter gives exactly what the per-run facts gave (distinct players
 * of a week, a month or any range included, never a sum of daily counts), the numbers stay the same after the facts
 * of frozen days are deleted, first passes and attempt numbers continue from the counters, and exclusions still work.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AnalyticsFilter,
  purgeTopicAnswers,
  reconcile,
  resetAnalyticsSchemaCache,
  setExclusion,
  topicMetrics,
  topicTrend,
} from '../src/services/analytics';
import { setup, uid, type Harness } from './helpers';

let h: Harness;
const T = ['a1', 'a2', 'a3'].map((x) => `10000000-0000-4000-8000-0000000000${x}`);
const user = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const EXCLUDED_USER = user(7);
let excludedRun: string;

beforeAll(async () => {
  h = await setup('topic_aggregate');
  // 4,000 run facts over 120 days (Aug to Nov 2026), 3 topics, 300 players: guests, synthetic runs, cancelled and
  // abandoned runs, several prompt types and attempt numbers
  await h.admin`
    INSERT INTO analytics.topic_runs (run_id, user_id, topic_id, answer_mode, difficulty, release_id, day, started_at,
      finished_at, outcome, question_count, answered, correct, timeouts, passes, stars, passed, three_star, duration_ms,
      answer_ms_sum, answer_ms_n, credits_spent, reward_coins, guest, attempt_no, topic_attempt_no, synthetic,
      prompt_types)
    SELECT gen_random_uuid(), ('00000000-0000-4000-8000-' || lpad((g * 7 % 300)::text, 12, '0'))::uuid,
      (${T}::uuid[])[1 + g % 3],
      CASE WHEN g % 4 = 0 THEN 'TEXT_ENTRY' ELSE 'MULTIPLE_CHOICE' END,
      (ARRAY['EASY', 'NORMAL', 'HARD'])[1 + g % 3 * 7 % 3], CASE WHEN g % 9 = 0 THEN 'r-2' ELSE 'r-1' END,
      DATE '2026-08-01' + ((g * 13 + g / 37) % 120), now(), now(),
      CASE WHEN g % 11 = 0 THEN 'CANCELLED' WHEN g % 7 = 0 THEN 'ABANDONED' ELSE 'COMPLETED' END,
      10, CASE WHEN g % 11 = 0 THEN 0 ELSE 10 END, g % 11, g % 3, 0, LEAST(3, g % 13 / 3),
      g % 11 <> 0 AND g % 7 <> 0 AND g % 13 >= 6, g % 11 <> 0 AND g % 7 <> 0 AND g % 13 >= 9,
      40000 + g % 5000, 30000 + g, 9 + g % 2, g % 3, g % 50, (g * 7 % 300) % 5 = 0, 1 + g % 6, 1 + g % 4,
      g % 17 = 0,
      CASE g % 4 WHEN 0 THEN ARRAY['TEXT'] WHEN 1 THEN ARRAY['IMAGE'] WHEN 2 THEN ARRAY['IMAGE', 'TEXT']
                 ELSE ARRAY['AUDIO'] END
    FROM generate_series(1, 4000) g`;
  [{ run_id: excludedRun }] = (await h.admin<{ run_id: string }[]>`
    SELECT run_id::text FROM analytics.topic_runs WHERE outcome = 'COMPLETED' AND passed AND NOT synthetic
      AND user_id <> ${EXCLUDED_USER} ORDER BY day, run_id LIMIT 1`) as unknown as [{ run_id: string }];
  await h.admin`INSERT INTO analytics.exclusions (kind, target, reason) VALUES
    ('USER', ${EXCLUDED_USER}, 'TEST_ACCOUNT'), ('RUN', ${excludedRun}, 'CHEATING')`;
  // the job rebuilds the per-player rows of every (day, topic) it touches
  await h.api`
    SELECT analytics.rebuild_topic_player_daily(array_agg(day), array_agg(topic_id))
    FROM (SELECT DISTINCT day, topic_id FROM analytics.topic_runs) k`;
});
afterAll(async () => h?.close());

const base = { from: '2026-08-01', to: '2026-11-28' };
const FILTERS: AnalyticsFilter[] = [
  base,
  { from: '2026-08-01', to: '2026-08-31' },
  { from: '2026-09-01', to: '2026-09-30' },
  { from: '2026-10-01', to: '2026-10-31' },
  { from: '2026-11-01', to: '2026-11-28' },
  { from: '2026-09-15', to: '2026-10-20' },
  { from: '2026-10-07', to: '2026-10-07' },
  { ...base, topicId: T[1] },
  { ...base, answerMode: 'TEXT_ENTRY' },
  { ...base, difficulty: 'HARD' },
  { ...base, audience: 'GUEST' },
  { ...base, audience: 'REGISTERED' },
  { ...base, playerType: 'FIRST_TIME' },
  { ...base, playerType: 'RETURNING' },
  { ...base, mediaType: 'IMAGE' },
  { ...base, releaseId: 'r-2' },
  { ...base, includeSynthetic: true },
  { from: '2026-09-01', to: '2026-10-31', topicId: T[0], answerMode: 'MULTIPLE_CHOICE', audience: 'REGISTERED' },
];

async function snapshot() {
  const metrics = [];
  for (const f of FILTERS) metrics.push(await topicMetrics(h.api, f));
  const trends = [];
  for (const p of ['day', 'week', 'month'] as const)
    for (const byTopic of [false, true]) trends.push(await topicTrend(h.api, base, p, byTopic));
  return { metrics, trends };
}

/** The same reports read from the per-run facts, as before migration 0032 (the new table hidden for a moment). */
async function fromFacts() {
  await h.admin`ALTER TABLE analytics.topic_player_daily RENAME TO topic_player_daily_hidden`;
  resetAnalyticsSchemaCache();
  try {
    return await snapshot();
  } finally {
    await h.admin`ALTER TABLE analytics.topic_player_daily_hidden RENAME TO topic_player_daily`;
    resetAnalyticsSchemaCache();
  }
}

describe('topic reports from the per-player daily rows (P0-10)', () => {
  let agg: Awaited<ReturnType<typeof snapshot>>;

  it('give exactly what the per-run facts give, for every filter and period', async () => {
    agg = await snapshot();
    expect(agg.metrics[0]!.length).toBeGreaterThan(10);
    expect(agg.metrics[0]![0]!.avgAttemptsToFirstPass).not.toBeNull();
    expect(await fromFacts()).toEqual(agg);
  });

  it('count distinct players of a month exactly, not as a sum of daily counts', async () => {
    const months = await topicTrend(h.api, base, 'month');
    const days = await topicTrend(h.api, base, 'day');
    expect(months).toHaveLength(4);
    for (const m of months) {
      const summed = days
        .filter((d) => d.period.slice(0, 7) === m.period.slice(0, 7))
        .reduce((n, d) => n + d.players, 0);
      expect(m.players).toBeLessThan(summed); // players who came back on several days are counted once
      const [{ n }] = (await h.admin<{ n: number }[]>`
        SELECT count(DISTINCT f.user_id)::int AS n FROM analytics.topic_runs f
        WHERE date_trunc('month', f.day)::date = ${m.period}::date AND f.outcome <> 'CANCELLED' AND NOT f.synthetic
          AND f.user_id <> ${EXCLUDED_USER} AND f.run_id <> ${excludedRun}`) as unknown as [{ n: number }];
      expect(m.players).toBe(n);
    }
  });

  it('read the same after the facts of frozen days are deleted, and carry attempts and first passes on', async () => {
    const [{ runs: liveRuns }] = (await h.admin<{ runs: number }[]>`
      SELECT count(*)::int AS runs FROM analytics.topic_runs WHERE outcome <> 'CANCELLED'`) as unknown as [
      { runs: number },
    ];
    const firstPass = await h.admin<{ k: string; d: string }[]>`
      SELECT user_id::text || topic_id::text || answer_mode || difficulty AS k, min(day)::text AS d FROM analytics.topic_runs
      WHERE passed GROUP BY 1 ORDER BY 1`;
    // 30 days after the last fact day: every day is frozen, one at a time
    const res = await purgeTopicAnswers(h.api, Date.parse('2026-12-29T12:00:00+08:00'), { maxBatches: 10_000 });
    expect(res).toMatchObject({ applied: true, horizon: '2026-11-29' });
    expect(res.runsRemoved).toBe(4000);
    expect(await snapshot()).toEqual(agg);
    // the counters hold every non-cancelled run and each tier's first pass day
    const [{ runs }] = (await h.admin<{ runs: number }[]>`
      SELECT sum(runs)::int AS runs FROM analytics.topic_player_tiers`) as unknown as [{ runs: number }];
    expect(runs).toBe(liveRuns);
    const [{ runs: topicRuns }] = (await h.admin<{ runs: number }[]>`
      SELECT sum(runs)::int AS runs FROM analytics.topic_players`) as unknown as [{ runs: number }];
    expect(topicRuns).toBe(liveRuns);
    expect(
      await h.admin`SELECT user_id::text || topic_id::text || answer_mode || difficulty AS k, first_pass_day::text AS d
                    FROM analytics.topic_player_tiers WHERE first_pass_day IS NOT NULL ORDER BY 1`,
    ).toEqual(firstPass);
    // a frozen day is never compared or rebuilt from facts that are gone on purpose
    expect((await reconcile(h.api, '2026-08-01', '2026-11-28', false)).days).toBe(0);
    // running it again changes nothing
    expect(await purgeTopicAnswers(h.api, Date.parse('2026-12-29T12:00:00+08:00'))).toMatchObject({
      daysAggregated: 0,
      runsRemoved: 0,
    });
    expect(await snapshot()).toEqual(agg);
  });

  it('applies a player exclusion to frozen days, and reports a run exclusion that can no longer apply', async () => {
    const who = user(14);
    const before = (await topicMetrics(h.api, base))[0]!;
    const ex = await h.api.begin((tx) =>
      setExclusion(tx, { kind: 'USER', target: who, exclude: true, reason: 'CHEATING', requestId: uid() }),
    );
    expect(ex.rollupKeys).toBeGreaterThan(0);
    expect((await topicMetrics(h.api, base))[0]!.players).toBe(before.players - 1);
    await h.api.begin((tx) => setExclusion(tx, { kind: 'USER', target: who, exclude: false, requestId: uid() }));
    expect((await topicMetrics(h.api, base))[0]).toEqual(before);
    const run = await h.api.begin((tx) =>
      setExclusion(tx, { kind: 'RUN', target: uid(), exclude: true, reason: 'VOIDED', requestId: uid() }),
    );
    expect(run).toMatchObject({ rollupKeys: 0, runFrozen: true });
  });
});
