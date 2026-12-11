import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkKnown, pct, questionRows, reportQuery, snapshotRows, trendRows } from './analytics.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const rate = (r, num, den) => ({ rate: r, num, den });
const row = (o) => ({
  topicId: T1,
  name: '夜市小吃',
  answerMode: 'ALL',
  difficulty: 'ALL',
  players: 12,
  firstTimePlayers: 9,
  started: 30,
  completed: 25,
  passed: 18,
  failed: 7,
  abandoned: 3,
  cancelled: 2,
  completionRate: rate(0.8333, 25, 30),
  passRate: rate(0.72, 18, 25),
  playerPassRate: rate(0.75, 9, 12),
  firstAttemptPassRate: rate(null, 7, 9),
  threeStarRate: rate(0.24, 6, 25),
  abandonRate: rate(0.1, 3, 30),
  accuracy: rate(0.6812, 204, 300),
  imageAccuracy: rate(null, 0, 0),
  timeoutRate: rate(0.05, 15, 300),
  avgAnswerMs: 4321,
  avgSessionMs: 95_000,
  avgAttemptsToFirstPass: 1.4,
  mcShare: rate(0.7, 21, 30),
  textShare: rate(0.3, 9, 30),
  creditsSpent: 30,
  rewardCoins: 900,
  masteryPlayers: 2,
  questionReports: 1,
  ...o,
});
const snap = {
  generatedAt: '2026-12-11T08:00:00.000Z',
  topics: [
    { topicId: T1, name: '夜市小吃', readyTiers: 6, totalTiers: 6 },
    { topicId: T2, name: '捷運站名', readyTiers: 2, totalTiers: 6 },
  ],
  windows: [
    {
      window: 'D30',
      from: '2026-11-12',
      to: '2026-12-11',
      rows: [
        row({ topicId: null, name: '全部主題' }),
        row({}),
        row({ answerMode: 'MULTIPLE_CHOICE', passRate: rate(null, 3, 4), started: 4, completed: 4 }),
      ],
    },
  ],
  trend: [
    {
      period: '2026-12-10',
      topicId: null,
      players: 5,
      started: 8,
      completed: 7,
      passed: 4,
      passRate: rate(null, 4, 7),
      credits: 8,
    },
    {
      period: '2026-12-10',
      topicId: T1,
      players: 5,
      started: 8,
      completed: 7,
      passed: 4,
      passRate: rate(null, 4, 7),
      credits: 8,
    },
  ],
};

test('rates become a one-decimal percentage, or null below the minimum sample', () => {
  assert.equal(pct(rate(0.72, 18, 25)), 72);
  assert.equal(pct(rate(0.68125, 1, 1)), 68.1);
  assert.equal(pct(rate(null, 3, 4)), null);
  assert.equal(pct(undefined), null);
});

test('snapshot rows: one per window/topic/mode/difficulty, with readiness and a cold row for unplayed topics', () => {
  const rows = snapshotRows(snap);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['D30|ALL|ALL|ALL', `D30|${T1}|ALL|ALL`, `D30|${T1}|MULTIPLE_CHOICE|ALL`, `D30|${T2}|ALL|ALL`],
  );
  const t1 = rows[1];
  assert.equal(t1.pass_rate, 72);
  assert.equal(t1.first_attempt_pass_rate, null); // below the sample minimum: shown empty, never 0 %
  assert.equal(t1.avg_answer_s, 4.3);
  assert.equal(t1.avg_session_min, 1.6);
  assert.equal(t1.ready_tiers, 6);
  assert.equal(t1.sample_note, null);
  // a per-mode row carries no readiness (readiness is per topic) and says why its rate is empty
  assert.equal(rows[2].ready_tiers, null);
  assert.match(rows[2].sample_note, /樣本不足/);
  // nobody played 捷運站名: it still shows, as a cold topic with players 0
  assert.equal(rows[3].players, 0);
  assert.equal(rows[3].ready_tiers, 2);
  assert.equal(rows[3].sample_note, '這段期間沒有人玩');
  assert.ok(rows.every((r) => r.synced_at === snap.generatedAt));
});

test('trend rows name the all-topics line and keep empty rates empty', () => {
  const rows = trendRows(snap);
  assert.deepEqual(
    rows.map((r) => [r.id, r.topic_name, r.pass_rate]),
    [
      ['2026-12-10|ALL', '全部主題', null],
      [`2026-12-10|${T1}`, '夜市小吃', null],
    ],
  );
});

test('question rows keep version, option spread and flags for drill-down', () => {
  const [q] = questionRows(
    'D30',
    T1,
    [
      {
        questionId: 'q1',
        questionVersionId: 'qv1',
        variantId: 'v1',
        answerMode: 'MULTIPLE_CHOICE',
        difficulty: 'EASY',
        promptType: 'IMAGE',
        shown: 40,
        answered: 38,
        correct: 9,
        wrong: 29,
        timeouts: 2,
        passes: 0,
        accuracy: rate(0.2368, 9, 38),
        avgAnswerMs: 7800,
        optionCounts: { a: 9, b: 25, c: 3, d: 1 },
        correctOptionId: 'a',
        reports: 3,
        lastReviewedAt: '2026-11-30T00:00:00Z',
        flags: ['LOW_ACCURACY', 'EASY_TOO_HARD', 'STRONG_WRONG_OPTION', 'REPORTED'],
      },
    ],
    'now',
  );
  assert.equal(q.id, 'D30|v1');
  assert.equal(q.question, 'q1');
  assert.equal(q.question_version_id, 'qv1');
  assert.equal(q.accuracy, 23.7);
  assert.equal(q.avg_answer_s, 7.8);
  assert.equal(q.flag_count, 4);
  assert.deepEqual(q.option_counts, { a: 9, b: 25, c: 3, d: 1 });
});

test('links stay only for topics and questions this CMS holds', () => {
  const rows = linkKnown(
    [
      { topic: T1, question: 'q1', topic_name: '夜市小吃' },
      { topic: T2, question: 'q2', topic_name: '捷運站名' },
      { topic: null, topic_name: '全部主題' },
    ],
    { topics: new Set([T1]), questions: new Set(['q2']) },
  );
  assert.deepEqual(rows, [
    { topic: T1, question: null, topic_name: '夜市小吃' },
    { topic: null, question: 'q2', topic_name: '捷運站名' },
    { topic: null, topic_name: '全部主題' },
  ]);
});

test('report query leaves out empty and ALL choices', () => {
  assert.equal(
    reportQuery({ from_day: '2026-12-01T00:00:00', to_day: '2026-12-11', audience: 'ALL', player_type: 'ALL' }),
    'from=2026-12-01&to=2026-12-11',
  );
  assert.equal(
    reportQuery({
      from_day: '2026-12-01',
      to_day: '2026-12-11',
      topic: T1,
      answer_mode: 'TEXT_ENTRY',
      difficulty: 'HARD',
      media_type: 'IMAGE',
      audience: 'REGISTERED',
      player_type: 'FIRST_TIME',
      release_id: 'r-2026-12',
    }),
    `from=2026-12-01&to=2026-12-11&topicId=${T1}&answerMode=TEXT_ENTRY&difficulty=HARD&mediaType=IMAGE&audience=REGISTERED&playerType=FIRST_TIME&releaseId=r-2026-12`,
  );
});
