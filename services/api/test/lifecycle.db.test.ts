/**
 * Data lifecycle (DBL-02..DBL-07, docs/DATA_RETENTION_POLICY.md) against real PostgreSQL: which solo runs lose their
 * plan and answers and which keep them (settlement, refund, 7-day window, analytics projection, holds, open reports
 * and open support requests of any age), a report filed while the purge decides, the cursor walk, that results,
 * history and analytics stay identical after the purge, that pruning stat_events cannot settle a run twice, match
 * plans, the fixed-end tables, that new plan rows no longer copy values the immutable content version holds,
 * reconnect during a run, and the behaviour before migrations 0029 and 0030.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purgeSoloRuns, pruneLifecycle, RUN_DETAIL_RETENTION_DAYS as PLAN_RETENTION_DAYS } from '../src/jobs/lifecycle';
import { runScheduled, TYPED_ANSWER_RETENTION_DAYS, pruneEphemeral } from '../src/jobs/tasks';
import { buildFacts, reconcile, runAnalyticsJob } from '../src/services/analytics';
import { resetPlanSchemaCache } from '../src/services/solo';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

const DAY = 86_400_000;
let h: Harness;
let release: string;
let topicId: string;
let variants: string[];

beforeAll(async () => {
  h = await setup('plan_lifecycle');
  const r = await publishSynthetic(h, { releaseId: 'plan-life-1', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
  release = r.manifest.releaseId;
  variants = (
    await h.admin<{ variant_id: string }[]>`SELECT variant_id::text FROM content.answer_variants ORDER BY 1 LIMIT 12`
  ).map((x) => x.variant_id);
});
afterAll(async () => h?.close());

async function start(tok: string) {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
    token: tok,
    body: { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty: 'EASY' },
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

async function next(tok: string, run: { runId: string; revision: number }) {
  const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
    token: tok,
    body: { expectedRevision: run.revision },
  });
  expect(n.status, JSON.stringify(n.body.error)).toBe(200);
  return n.body.data;
}

async function answer(tok: string, run: { runId: string; revision: number }, correct: boolean) {
  const n = await next(tok, run);
  const q = n.question;
  h.clock.advance(1500);
  const a = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
    token: tok,
    body: {
      questionId: q.questionId,
      variantId: q.variantId,
      requestId: idemKey('a'),
      expectedRevision: n.run.revision,
      answerMode: 'MULTIPLE_CHOICE',
      optionId: correct ? 'a' : 'b',
    },
  });
  expect(a.status, JSON.stringify(a.body.error)).toBe(200);
  return a.body.data.run;
}

/** Plays a whole 10-question topic run through the API; returns the run id. */
async function play(user: string, correct: number) {
  const tok = await token(h, user, { expInS: 30 * 86_400 });
  let run = await start(tok);
  for (let i = 0; i < 10; i++) run = await answer(tok, run, i < correct);
  expect(run.state).toBe('FINISHED');
  return run.runId as string;
}

/** An ended run inserted directly: `daysAgo` since it ended (and settled, unless `settled` is false). */
async function endedRun(
  daysAgo: number,
  o: { state?: 'FINISHED' | 'CANCELLED'; settled?: boolean; mode?: 'CLASSIC' | 'TOPIC'; user?: string } = {},
) {
  const user = o.user ?? randomUUID();
  const run = randomUUID();
  const ended = new Date(h.clock.now() - daysAgo * DAY - 1000);
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'p', ${`a${user.slice(0, 8)}`})
                ON CONFLICT DO NOTHING`;
  const topic = o.mode === 'TOPIC';
  await h.admin`
    INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, topic_id, difficulty, release_id, config_hash, ruleset,
                                state, engine_state, started_at, finished_at, settled_at, score, correct)
    VALUES (${run}, ${user}, ${topic ? 'TOPIC' : 'CLASSIC'}, 'MULTIPLE_CHOICE', ${topic ? topicId : null},
            ${topic ? 'EASY' : null}, ${release}, 'test', 'test', ${o.state ?? 'FINISHED'}, '{}'::jsonb, ${ended}, ${ended},
            ${o.settled === false || o.state === 'CANCELLED' ? null : ended}, 900, 3)`;
  for (let i = 0; i < 3; i++) {
    await h.admin`
      INSERT INTO game.solo_question_plan (run_id, question_index, variant_id, fact_family_id, limit_ms, opened_at)
      SELECT ${run}, ${i}, v.variant_id, qv.fact_family_id, 10000, ${ended}
      FROM content.answer_variants v JOIN content.question_versions qv USING (question_version_id)
      WHERE v.variant_id = ${variants[i]!}`;
    await h.admin`
      INSERT INTO game.solo_answers (run_id, question_index, answer_kind, option_id, is_correct, received_at, elapsed_ms)
      VALUES (${run}, ${i}, 'OPTION', 'a', true, ${ended}, 1000)`;
  }
  return { run, user };
}

const planRows = async (run: string) =>
  (await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM game.solo_question_plan WHERE run_id = ${run}`)[0]!.n;
const answerRows = async (run: string) =>
  (await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM game.solo_answers WHERE run_id = ${run}`)[0]!.n;

/** Runs the purge until a whole lap of the plan table found nothing more to delete. */
async function purgeAll(now = h.clock.now()) {
  let total = 0;
  for (let i = 0; i < 20; i++) {
    const r = await purgeSoloRuns(h.api, now, { pageRuns: 3, maxPages: 50, budgetMs: 60_000 });
    total += r.runsPurged;
    if (r.runsPurged === 0) break;
  }
  return total;
}

describe('which runs lose their detail', () => {
  it('deletes plan and answers of settled or refunded runs older than 7 days and keeps everything else', async () => {
    const old = await endedRun(PLAN_RETENTION_DAYS + 1);
    const cancelled = await endedRun(PLAN_RETENTION_DAYS + 1, { state: 'CANCELLED' });
    const recent = await endedRun(PLAN_RETENTION_DAYS - 1);
    const unsettled = await endedRun(30, { settled: false });
    const topicNoFacts = await endedRun(PLAN_RETENTION_DAYS + 2, { mode: 'TOPIC' });
    const topicWithFacts = await endedRun(PLAN_RETENTION_DAYS + 2, { mode: 'TOPIC' });
    await buildFacts(h.admin, [topicWithFacts.run]);
    // an active run that started long ago (reconnect must keep working)
    const active = await endedRun(PLAN_RETENTION_DAYS + 5);
    await h.admin`UPDATE game.solo_runs SET state = 'NEXT_READY', finished_at = NULL, settled_at = NULL WHERE run_id = ${active.run}`;

    await purgeAll();
    expect(await planRows(old.run)).toBe(0);
    expect(await planRows(cancelled.run)).toBe(0);
    expect(await planRows(topicWithFacts.run)).toBe(0);
    expect(await planRows(recent.run)).toBe(3);
    expect(await planRows(unsettled.run)).toBe(3);
    expect(await planRows(topicNoFacts.run)).toBe(3);
    expect(await planRows(active.run)).toBe(3);
    // the answers go with the plan; the run's result stays
    expect(await answerRows(old.run)).toBe(0);
    expect(await answerRows(cancelled.run)).toBe(0);
    expect(await answerRows(recent.run)).toBe(3);
    expect(await answerRows(active.run)).toBe(3);
    const [r] = await h.admin<{ score: number; settled: boolean }[]>`
      SELECT score::int, settled_at IS NOT NULL AS settled FROM game.solo_runs WHERE run_id = ${old.run}`;
    expect(r).toEqual({ score: 900, settled: true });

    // the TOPIC run waits for its analytics facts, then goes on a later lap
    await buildFacts(h.admin, [topicNoFacts.run]);
    await purgeAll();
    expect(await planRows(topicNoFacts.run)).toBe(0);
  });

  it('keeps a cancelled run whose entry is not refunded yet', async () => {
    const c = await endedRun(PLAN_RETENTION_DAYS + 3, { state: 'CANCELLED' });
    const quote = randomUUID();
    await h.admin`INSERT INTO economy.entry_quotes (quote_id, user_id, mode, answer_mode, release_id, config_hash, cost,
                                                    expires_at, used_at)
                  VALUES (${quote}, ${c.user}, 'CLASSIC', 'MULTIPLE_CHOICE', ${release}, 'test', 1, now(), now())`;
    await h.admin`INSERT INTO economy.entry_spends (run_id, quote_id, user_id, free_spent, reserve_spent)
                  VALUES (${c.run}, ${quote}, ${c.user}, 1, 0)`;
    const r = await purgeSoloRuns(h.api, h.clock.now(), { pageRuns: 1000 });
    expect(r.waitingForRefund).toBeGreaterThanOrEqual(1);
    expect(await answerRows(c.run)).toBe(3);
    await h.admin`UPDATE economy.entry_spends SET refunded_at = now(), refund_reason = 'CANCELLED' WHERE run_id = ${c.run}`;
    await purgeAll();
    expect(await answerRows(c.run)).toBe(0);
  });

  it('keeps disputed runs for as long as the dispute is open, however old it is', async () => {
    const runHold = await endedRun(30);
    const userHold = await endedRun(30);
    const released = await endedRun(30);
    const reported = await endedRun(30);
    const oldReport = await endedRun(400);
    const resolvedReport = await endedRun(30);
    const support = await endedRun(30);
    const oldSupport = await endedRun(400);
    const closedSupport = await endedRun(30);
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by) VALUES
      ('SOLO_RUN', ${runHold.run}, 'refund dispute', 'owner'),
      ('USER', ${userHold.user}, 'security case', 'owner')`;
    await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by, released_at, released_by)
                  VALUES ('SOLO_RUN', ${released.run}, 'closed case', 'owner', now(), 'owner')`;
    await h.admin`INSERT INTO game.reports (reporter_id, target_type, target_id, reason, context_id, created_at) VALUES
      (${reported.user}, 'QUESTION', 'q', 'WRONG_ANSWER', ${reported.run}, ${new Date(h.clock.now() - DAY)}),
      (${oldReport.user}, 'QUESTION', 'q', 'WRONG_ANSWER', ${oldReport.run},
       ${new Date(h.clock.now() - 395 * DAY)})`;
    await h.admin`INSERT INTO game.reports (reporter_id, target_type, target_id, reason, context_id, status) VALUES
      (${resolvedReport.user}, 'QUESTION', 'q', 'WRONG_ANSWER', ${resolvedReport.run}, 'RESOLVED')`;
    await h.admin`INSERT INTO ops.support_requests (user_id, category, message, context_ids, created_at, status) VALUES
      (${support.user}, 'BUG', 'score looks wrong', ${[support.run]}, ${new Date(h.clock.now() - DAY)}, 'OPEN'),
      (${oldSupport.user}, 'BUG', 'still waiting', ${[oldSupport.run]}, ${new Date(h.clock.now() - 395 * DAY)}, 'IN_PROGRESS'),
      (${closedSupport.user}, 'BUG', 'answered', ${[closedSupport.run]}, ${new Date(h.clock.now() - DAY)}, 'RESOLVED')`;

    const r = await purgeSoloRuns(h.api, h.clock.now(), { pageRuns: 1000 });
    expect(r.applied).toBe(true);
    expect(r.held).toBeGreaterThanOrEqual(6);
    for (const kept of [runHold, userHold, reported, oldReport, support, oldSupport]) {
      expect(await planRows(kept.run)).toBe(3);
      expect(await answerRows(kept.run)).toBe(3);
    }
    for (const gone of [released, resolvedReport, closedSupport]) expect(await answerRows(gone.run)).toBe(0);

    // releasing a hold lets the next lap delete the plan
    await h.admin`UPDATE ops.data_holds SET released_at = now(), released_by = 'owner' WHERE subject_id = ${runHold.run}`;
    await purgeAll();
    expect(await planRows(runHold.run)).toBe(0);
  });

  it('a report filed while the purge decides is seen before anything is deleted', async () => {
    const run = await endedRun(30);
    let file!: () => void;
    const gate = new Promise<void>((r) => (file = r));
    // the report's transaction holds the dispute lock (migration 0030 trigger) until it commits
    const filing = h.admin.begin(async (tx) => {
      await tx`INSERT INTO game.reports (reporter_id, target_type, target_id, reason, context_id)
               VALUES (${run.user}, 'QUESTION', 'q', 'WRONG_ANSWER', ${run.run})`;
      await gate;
    });
    await new Promise((r) => setTimeout(r, 100));
    const during = await purgeSoloRuns(h.api, h.clock.now(), { pageRuns: 1000 });
    expect(during.busy).toBeGreaterThanOrEqual(1);
    expect(await answerRows(run.run)).toBe(3);
    file();
    await filing;
    const after = await purgeSoloRuns(h.api, h.clock.now(), { pageRuns: 1000 });
    expect(after.held).toBeGreaterThanOrEqual(1);
    expect(await answerRows(run.run)).toBe(3);
  });

  it('walks the plan table a page at a time from its cursor and wraps around', async () => {
    const runs = await Promise.all([1, 2, 3, 4, 5].map(() => endedRun(20)));
    const first = await purgeSoloRuns(h.api, h.clock.now(), { pageRuns: 2, maxPages: 1 });
    expect(first.pages).toBe(1);
    expect(first.runsSeen).toBeLessThanOrEqual(2);
    const [cur] = await h.admin<
      { position: string }[]
    >`SELECT position FROM ops.job_cursors WHERE name = 'purge.solo_plans'`;
    expect(cur!.position).not.toBe('00000000-0000-0000-0000-000000000000');
    await purgeAll();
    for (const r of runs) expect(await planRows(r.run)).toBe(0);
  });

  it('visits each run at most once per call, also when it starts mid-table and wraps', async () => {
    await Promise.all([1, 2, 3, 4, 5, 6].map(() => endedRun(0))); // recent: kept, so the table does not shrink
    const [countRow] = await h.admin<
      { n: number }[]
    >`SELECT count(DISTINCT run_id)::int AS n FROM game.solo_question_plan`;
    const n = countRow!.n;
    await purgeSoloRuns(h.api, h.clock.now(), { pageRuns: 2, maxPages: 1 }); // leaves the cursor mid-table
    const lap = await purgeSoloRuns(h.api, h.clock.now(), { pageRuns: 2, maxPages: 1000, budgetMs: 60_000 });
    expect(lap.runsSeen).toBeLessThanOrEqual(n + 1); // the run at the cursor itself may be seen twice
    expect(lap.runsSeen).toBeGreaterThanOrEqual(n - 1);
  });

  it('the API role cannot add, change or remove holds', async () => {
    await expect(
      h.api`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by) VALUES ('USER', ${uid()}, 'x y z', 'api')`,
    ).rejects.toThrow(/permission denied/);
    await expect(h.api`UPDATE ops.data_holds SET released_at = now()`).rejects.toThrow(/permission denied/);
    await expect(h.api`DELETE FROM ops.data_holds`).rejects.toThrow(/permission denied/);
  });
});

describe('real runs keep their results after the purge', () => {
  it('history, stats, analytics facts and reconciliation are identical before and after', async () => {
    const user = uid();
    const runId = await play(user, 8);
    await runAnalyticsJob(h.api, h.clock.now());
    const tok = await token(h, user, { expInS: 30 * 86_400 });
    const snapshot = async () => ({
      history: (await call(h, 'GET', '/v1/me/history?limit=20', { token: tok })).body.data,
      stats: (await call(h, 'GET', '/v1/me/stats', { token: tok })).body.data,
      run: await h.admin`SELECT score, correct, stars, state, finish_reason, settlement FROM game.solo_runs WHERE run_id = ${runId}`,
      facts: await h.admin`SELECT * FROM analytics.topic_runs WHERE run_id = ${runId}`,
      perQuestion: await h.admin`SELECT * FROM analytics.topic_answers WHERE run_id = ${runId} ORDER BY question_index`,
    });
    const before = await snapshot();
    expect(before.perQuestion).toHaveLength(10);
    expect((before.facts[0] as { synthetic: boolean }).synthetic).toBe(true);

    h.clock.advance((PLAN_RETENTION_DAYS + 1) * DAY);
    const res = await runScheduled(h.api, h.clock.now(), () => undefined, { budgetMs: 60_000 });
    expect((res as Record<string, unknown>).runPurge).toMatchObject({ applied: true });
    await purgeAll();
    expect(await planRows(runId)).toBe(0);
    expect(await answerRows(runId)).toBe(0);

    const after = await snapshot();
    expect({ ...after, facts: after.facts.map(strip), perQuestion: after.perQuestion }).toEqual({
      ...before,
      facts: before.facts.map(strip),
    });

    // a later rebuild (refund pass, backfill) keeps the synthetic flag and the per-question facts
    await buildFacts(h.admin, [runId]);
    const rebuilt = await h.admin<
      { synthetic: boolean }[]
    >`SELECT synthetic FROM analytics.topic_runs WHERE run_id = ${runId}`;
    expect(rebuilt[0]!.synthetic).toBe(true);
    expect(
      await h.admin`SELECT * FROM analytics.topic_answers WHERE run_id = ${runId} ORDER BY question_index`,
    ).toEqual(before.perQuestion);

    // a reconciliation that repairs the run's day keeps the per-question facts it can no longer rebuild
    const [dayRow] = await h.admin<
      { day: string }[]
    >`SELECT day::text FROM analytics.topic_runs WHERE run_id = ${runId}`;
    const day = dayRow!.day;
    await h.admin`DELETE FROM analytics.topic_runs WHERE run_id = ${runId}`; // force a mismatch for that day
    const rec = await reconcile(h.api, day, day);
    expect(rec.repaired).toBe(1);
    expect((await h.admin`SELECT 1 FROM analytics.topic_runs WHERE run_id = ${runId}`).length).toBe(1);
    expect(
      await h.admin`SELECT * FROM analytics.topic_answers WHERE run_id = ${runId} ORDER BY question_index`,
    ).toEqual(before.perQuestion);
  });

  it('an ended classic run keeps what its history and stats read, without its in-play engine state', async () => {
    const user = uid();
    const tok = await token(h, user, { expInS: 30 * 86_400 });
    const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
      token: tok,
      body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
    });
    expect(q.status, JSON.stringify(q.body.error)).toBe(201);
    const s = await call(h, 'POST', '/v1/solo/runs', {
      token: tok,
      body: { quoteId: q.body.data.quoteId },
      idem: idemKey('c'),
    });
    let run = s.body.data.run;
    for (let i = 0; i < 4; i++) run = await answer(tok, run, true);
    const f = await call(h, 'POST', `/v1/solo/runs/${run.runId}/finish`, {
      token: tok,
      body: { expectedRevision: run.revision },
      idem: idemKey('f'),
    });
    expect(f.status, JSON.stringify(f.body.error)).toBe(200);
    const runId = run.runId as string;
    const snapshot = async () => ({
      dto: (await call(h, 'GET', `/v1/solo/runs/${runId}`, { token: tok })).body.data,
      history: (await call(h, 'GET', '/v1/me/history?limit=20', { token: tok })).body.data,
      stats: (await call(h, 'GET', '/v1/me/stats', { token: tok })).body.data,
      bests: await h.admin`SELECT * FROM game.personal_bests WHERE user_id = ${user} ORDER BY kind`,
    });
    const keys = async () =>
      Object.keys(
        (
          await h.admin<
            { e: Record<string, unknown> }[]
          >`SELECT engine_state AS e FROM game.solo_runs WHERE run_id = ${runId}`
        )[0]!.e,
      );
    const before = await snapshot();
    expect(await keys()).toEqual(expect.arrayContaining(['segment', 'levelMultTenths']));
    h.clock.advance((PLAN_RETENTION_DAYS + 1) * DAY);
    await purgeAll();
    expect(await answerRows(runId)).toBe(0);
    const left = await keys();
    expect(left).not.toContain('segment');
    expect(left).not.toContain('levelMultTenths');
    expect(left).toEqual(expect.arrayContaining(['score', 'levelsCleared', 'questionsAnswered', 'correctAnswers']));
    expect(await snapshot()).toEqual(before);
  });

  it('a replayed answer after stat_events is pruned does not count the run twice', async () => {
    const user = uid();
    const tok = await token(h, user, { expInS: 30 * 86_400 });
    let run = await start(tok);
    for (let i = 0; i < 9; i++) run = await answer(tok, run, true);
    const n = await next(tok, run);
    const body = {
      questionId: n.question.questionId,
      variantId: n.question.variantId,
      requestId: idemKey('last'),
      expectedRevision: n.run.revision,
      answerMode: 'MULTIPLE_CHOICE',
      optionId: 'a',
    };
    const first = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, { token: tok, body });
    expect(first.body.data.run.state).toBe('FINISHED');
    const stats = async () =>
      h.admin`SELECT * FROM game.player_stats WHERE user_id = ${user}`.then((r) => JSON.stringify(r));
    const xp = async () =>
      h.admin`SELECT p.xp_total, p.level, w.* FROM game.profiles p LEFT JOIN economy.wallets w USING (user_id) WHERE p.user_id = ${user}`.then(
        (r) => JSON.stringify(r),
      );
    const before = { stats: await stats(), xp: await xp() };
    // stat_events.applied_at is the database clock: age the rows instead of the test clock
    await h.admin`UPDATE game.stat_events SET applied_at = applied_at - interval '90 days' WHERE user_id = ${user}`;
    await pruneLifecycle(h.api, h.clock.now());
    expect((await h.admin`SELECT 1 FROM game.stat_events WHERE user_id = ${user}`).length).toBe(0);
    const again = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, { token: tok, body });
    expect(again.status).toBeLessThan(500);
    expect({ stats: await stats(), xp: await xp() }).toEqual(before);
  });

  it('typed answer text is cleared after 7 days', async () => {
    const { run } = await endedRun(1, { settled: false });
    await h.admin`UPDATE game.solo_answers SET answer_kind = 'TEXT', option_id = NULL, private_text = 'typed'
                  WHERE run_id = ${run}`;
    await pruneEphemeral(h.api, h.clock.now() + (TYPED_ANSWER_RETENTION_DAYS - 2) * DAY);
    expect(
      (await h.admin`SELECT 1 FROM game.solo_answers WHERE run_id = ${run} AND private_text IS NOT NULL`).length,
    ).toBe(3);
    await pruneEphemeral(h.api, h.clock.now() + TYPED_ANSWER_RETENTION_DAYS * DAY);
    expect(
      (await h.admin`SELECT 1 FROM game.solo_answers WHERE run_id = ${run} AND private_text IS NOT NULL`).length,
    ).toBe(0);
    expect(TYPED_ANSWER_RETENTION_DAYS).toBe(7);
  });
});

const strip = (f: Record<string, unknown>) => {
  const { built_at: _b, ...rest } = f;
  return rest;
};

describe('plan rows after migration 0029', () => {
  it('new rows keep only what the run needs; reconnects get the same question and deadline', async () => {
    resetPlanSchemaCache();
    const user = uid();
    const tok = await token(h, user, { expInS: 86_400 });
    const run = await start(tok);
    const first = await next(tok, run);
    // a reconnect (retry of the open question) returns the same question, options and deadline
    const again = await next(tok, run);
    expect(again.question).toEqual(first.question);
    const rows = await h.admin<
      {
        question_id: string | null;
        difficulty: string | null;
        category: string | null;
        nonce: string | null;
        fact_family_id: string;
        derived_question: string;
        derived_family: string;
      }[]
    >`
      SELECT q.question_id, q.difficulty, q.category, q.nonce, q.fact_family_id::text,
             qv.question_id::text AS derived_question, qv.fact_family_id::text AS derived_family
      FROM game.solo_question_plan q
      JOIN content.answer_variants v USING (variant_id)
      JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id
      WHERE q.run_id = ${run.runId}`;
    expect(rows).toHaveLength(10);
    for (const r of rows) {
      expect(r).toMatchObject({ question_id: null, difficulty: null, category: null, nonce: null });
      expect(r.fact_family_id).toBe(r.derived_family);
    }
    expect(first.question.questionId).toBe(
      rows.find((r) => r.derived_question === first.question.questionId)!.derived_question,
    );
    // the exposure row still carries the question's ids and difficulty
    const [exp] = await h.admin<{ question_id: string; difficulty: string }[]>`
      SELECT question_id::text, difficulty FROM game.question_exposures WHERE context_id = ${run.runId}`;
    expect(exp).toMatchObject({ question_id: first.question.questionId, difficulty: 'EASY' });
  });

  it('works unchanged before migration 0029', async () => {
    const h2 = await setup('plan_lifecycle_premig');
    try {
      const r = await publishSynthetic(h2, { releaseId: 'plan-pre', seq: 1 });
      // undo 0029 on this database
      await h2.admin`DROP TABLE ops.data_holds`;
      await h2.admin`ALTER TABLE game.solo_question_plan ALTER COLUMN question_id SET NOT NULL,
                       ALTER COLUMN difficulty SET NOT NULL, ALTER COLUMN category SET NOT NULL`;
      await h2.admin`ALTER TABLE game.solo_answers DROP CONSTRAINT solo_answers_run_id_fkey`;
      await h2.admin`ALTER TABLE game.solo_answers ADD FOREIGN KEY (run_id, question_index) REFERENCES game.solo_question_plan`;
      resetPlanSchemaCache();
      const user = uid();
      const tok = await token(h2, user, { expInS: 86_400 });
      const q = await call(h2, 'POST', '/v1/solo/entry-quotes', {
        token: tok,
        body: {
          mode: 'TOPIC',
          answerMode: 'MULTIPLE_CHOICE',
          topicId: r.manifest.topics[0]!.topicId,
          difficulty: 'EASY',
        },
      });
      const started = await call(h2, 'POST', '/v1/solo/runs', {
        token: tok,
        body: { quoteId: q.body.data.quoteId },
        idem: idemKey('c'),
      });
      let run = started.body.data.run;
      for (let i = 0; i < 10; i++) {
        const n = await call(h2, 'POST', `/v1/solo/runs/${run.runId}/next`, {
          token: tok,
          body: { expectedRevision: run.revision },
        });
        expect(n.status, JSON.stringify(n.body.error)).toBe(200);
        h2.clock.advance(1000);
        const a = await call(h2, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
          token: tok,
          body: {
            questionId: n.body.data.question.questionId,
            variantId: n.body.data.question.variantId,
            requestId: idemKey('a'),
            expectedRevision: n.body.data.run.revision,
            answerMode: 'MULTIPLE_CHOICE',
            optionId: 'a',
          },
        });
        expect(a.status, JSON.stringify(a.body.error)).toBe(200);
        run = a.body.data.run;
      }
      expect(run.state).toBe('FINISHED');
      const [row] = await h2.admin<{ copies: number }[]>`
        SELECT count(*) FILTER (WHERE question_id IS NOT NULL AND difficulty IS NOT NULL AND category IS NOT NULL)::int AS copies
        FROM game.solo_question_plan WHERE run_id = ${run.runId}`;
      expect(row!.copies).toBe(10);
      h2.clock.advance(30 * DAY);
      const res = await purgeSoloRuns(h2.api, h2.clock.now());
      expect(res).toMatchObject({ applied: false, runsPurged: 0 });
      const [left] = await h2.admin<
        { n: number }[]
      >`SELECT count(*)::int AS n FROM game.solo_question_plan WHERE run_id = ${run.runId}`;
      expect(left!.n).toBe(10);
    } finally {
      resetPlanSchemaCache();
      await h2.close();
    }
  });
});
