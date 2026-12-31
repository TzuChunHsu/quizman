/**
 * The one-read, one-write path for opening and answering (services/solo-hot.ts) answers exactly as the locked path
 * would: account checks, stale revisions, concurrent submissions, replays and the answer rate limit.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processDeletions } from '../src/jobs/tasks';
import { ACCOUNT_RESTORE_MS, requestDeletion } from '../src/services/profiles';
import { clearRunSnapshots, openNextHot } from '../src/services/solo-hot';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('solo_hot');
  await publishSynthetic(h, { releaseId: 'r-hot-1', seq: 1 });
});
afterAll(async () => h?.close());

async function started() {
  const u = uid();
  const tok = await token(h, u);
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
    token: tok,
    body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
  });
  const r = await call(h, 'POST', '/v1/solo/runs', {
    token: tok,
    body: { quoteId: q.body.data.quoteId },
    idem: idemKey('c'),
  });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  return { u, tok, run: r.body.data.run as { runId: string; revision: number } };
}

const next = (tok: string, runId: string, rev: number) =>
  call(h, 'POST', `/v1/solo/runs/${runId}/next`, { token: tok, body: { expectedRevision: rev } });

const answer = (
  tok: string,
  runId: string,
  q: { questionId: string; variantId: string },
  rev: number,
  requestId = idemKey('a'),
) =>
  call(h, 'POST', `/v1/solo/runs/${runId}/answers`, {
    token: tok,
    body: {
      questionId: q.questionId,
      variantId: q.variantId,
      requestId,
      expectedRevision: rev,
      answerMode: 'MULTIPLE_CHOICE',
      optionId: 'a',
    },
  });

describe('solo hot path', () => {
  it('blocks a banned or deleted account on open and on answer', async () => {
    const { u, tok, run } = await started();
    const n = await next(tok, run.runId, run.revision);
    expect(n.status).toBe(200);
    await h.admin`UPDATE game.profiles SET banned_until = timestamptz '2099-01-01' WHERE user_id = ${u}`;
    const a = await answer(tok, run.runId, n.body.data.question, n.body.data.run.revision);
    expect(a.body.error?.code).toBe('BANNED');
    await h.admin`UPDATE game.profiles SET banned_until = NULL, deleted_at = now() WHERE user_id = ${u}`;
    const b = await answer(tok, run.runId, n.body.data.question, n.body.data.run.revision);
    expect(b.status).toBe(401);
  });

  it.each(['existing question', 'new level'] as const)(
    'does not write %s exposure if deletion commits between the hot read and write',
    async (path) => {
      const { u, run } = await started();
      if (path === 'new level') {
        await h.admin`DELETE FROM game.solo_question_plan WHERE run_id = ${run.runId}`;
        await h.admin`UPDATE game.solo_runs SET planned_count = 0 WHERE run_id = ${run.runId}`;
      }
      clearRunSnapshots();
      let intercepted = false;
      const sql = new Proxy(h.api, {
        apply(target, caller, args) {
          if (
            !intercepted &&
            Array.isArray(args[0]) &&
            args[0].join(' ').includes('INSERT INTO game.question_exposures')
          ) {
            intercepted = true;
            return (async () => {
              await h.api.begin((tx) => requestDeletion(tx, u, h.clock.now()));
              await processDeletions(h.api, h.clock.now() + ACCOUNT_RESTORE_MS);
              return Reflect.apply(target, caller, args);
            })();
          }
          return Reflect.apply(target, caller, args);
        },
      });
      const result = await openNextHot(
        { sql, now: h.clock.now(), rng: h.rng, media: null },
        u,
        run.runId,
        run.revision,
      );
      expect(intercepted).toBe(true);
      expect(result).toBeNull();
      expect(await h.admin`SELECT 1 FROM game.question_exposures WHERE user_id = ${u}`).toHaveLength(0);
    },
  );

  it('a stale revision is refused and leaves the run unchanged', async () => {
    const { tok, run } = await started();
    const n = await next(tok, run.runId, run.revision);
    const stale = await next(tok, run.runId, run.revision);
    expect(stale.status).toBe(200); // reopening the open question is a replay of the same question
    expect(stale.body.data.question.questionId).toBe(n.body.data.question.questionId);
    const bad = await answer(tok, run.runId, n.body.data.question, n.body.data.run.revision - 1);
    expect(bad.status).toBe(409);
    const ok = await answer(tok, run.runId, n.body.data.question, n.body.data.run.revision);
    expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
  });

  it('two concurrent answers to one question are judged once; a replay returns the same result', async () => {
    const { tok, run } = await started();
    const n = await next(tok, run.runId, run.revision);
    const rid = idemKey('same');
    const [x, y] = await Promise.all([
      answer(tok, run.runId, n.body.data.question, n.body.data.run.revision, rid),
      answer(tok, run.runId, n.body.data.question, n.body.data.run.revision, idemKey('other')),
    ]);
    const statuses = [x.status, y.status].sort();
    expect(statuses).toEqual([200, 409]);
    const [row] = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM game.solo_answers WHERE run_id = ${run.runId}`;
    expect(row?.n).toBe(1);
    if (x.status === 200) {
      const again = await answer(tok, run.runId, n.body.data.question, n.body.data.run.revision, rid);
      expect(again.status).toBe(200);
      expect(again.body.data.correct).toBe(x.body.data.correct);
      expect(again.body.data.run.revision).toBe(x.body.data.run.revision);
    }
  });

  it('works the same when this isolate holds no run snapshot', async () => {
    const { tok, run } = await started();
    const n = await next(tok, run.runId, run.revision);
    clearRunSnapshots();
    const a = await answer(tok, run.runId, n.body.data.question, n.body.data.run.revision);
    expect(a.status, JSON.stringify(a.body.error)).toBe(200);
    clearRunSnapshots();
    const n2 = await next(tok, run.runId, a.body.data.run.revision);
    expect(n2.status, JSON.stringify(n2.body.error)).toBe(200);
    expect(n2.body.data.run.revision).toBe(a.body.data.run.revision + 1);
  });

  it('counts answers against the per-minute limit and refuses past it', async () => {
    const { tok, run } = await started();
    const n = await next(tok, run.runId, run.revision);
    const a = await answer(tok, run.runId, n.body.data.question, n.body.data.run.revision);
    expect(a.status).toBe(200);
    const n2 = await next(tok, run.runId, a.body.data.run.revision);
    await h.admin`UPDATE ops.rate_limits_ephemeral SET hits = 120 WHERE bucket = 'answer'`;
    const limited = await answer(tok, run.runId, n2.body.data.question, n2.body.data.run.revision);
    expect(limited.body.error?.code).toBe('RATE_LIMITED');
    await h.admin`DELETE FROM ops.rate_limits_ephemeral WHERE bucket = 'answer'`;
  });
});
