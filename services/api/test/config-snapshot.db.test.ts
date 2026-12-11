/**
 * B14 config snapshot and old clients: a release activated while a player is mid-run does not change that run's
 * rules, a quote priced under the old release is refused, and clients below global.minClientVersion/minProtocol
 * get CLIENT_TOO_OLD on the next request.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;

beforeAll(async () => {
  h = await setup('snapshot');
  await publishSynthetic(h, { releaseId: 'r-snap-1', seq: 1 });
});
afterAll(async () => h?.close());

const codeOf = (q: { promptText?: string }) => /測試題 (\d+)/.exec(q.promptText ?? '')![1]!;

async function answerRight(tok: string, run: { runId: string; revision: number }, headers?: Record<string, string>) {
  const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
    token: tok,
    body: { expectedRevision: run.revision },
    headers,
  });
  expect(n.status, JSON.stringify(n.body.error)).toBe(200);
  const q = n.body.data.question;
  expect(codeOf(q)).toBeTruthy();
  const a = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
    token: tok,
    body: {
      questionId: q.questionId,
      variantId: q.variantId,
      requestId: idemKey('ans'),
      expectedRevision: n.body.data.run.revision,
      answerMode: 'MULTIPLE_CHOICE',
      optionId: 'a',
    },
    headers,
  });
  expect(a.status, JSON.stringify(a.body.error)).toBe(200);
  return a.body.data.run;
}

describe('config snapshot across a release activation (B14)', () => {
  it('a run keeps its own release rules, an old quote is refused, and old clients are stopped', async () => {
    const runner = await token(h, uid());
    const late = await token(h, uid());
    const quote = (tok: string, headers?: Record<string, string>) =>
      call(h, 'POST', '/v1/solo/entry-quotes', {
        token: tok,
        body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
        headers,
      });

    // under release 1 (scorePerLevel 100) the runner starts and answers two questions
    const q1 = await quote(runner);
    expect(q1.status).toBe(201);
    const created = await call(h, 'POST', '/v1/solo/runs', {
      token: runner,
      body: { quoteId: q1.body.data.quoteId },
      idem: idemKey('create'),
    });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    let run = created.body.data.run;
    for (let i = 0; i < 2; i++) run = await answerRight(runner, run);
    // another player is priced under release 1 but has not started yet
    const staleQuote = await quote(late);
    expect(staleQuote.status).toBe(201);

    // release 2 doubles the level score and requires app 2.0.0 / protocol 2
    await publishSynthetic(
      h,
      {
        releaseId: 'r-snap-2',
        seq: 2,
        config: { classic: { scorePerLevel: 200 }, global: { minClientVersion: '2.0.0', minProtocol: 2 } },
      },
      'r-snap-1',
    );
    const current = { 'X-Client-Version': '2.0.0', 'X-Protocol': '2' };

    // old clients are stopped on their next request, with the version they need
    const old = await quote(late, { 'X-Client-Version': '1.9.9' });
    expect(old.status).toBe(426);
    expect(old.body.error?.code).toBe('CLIENT_TOO_OLD');
    expect(old.body.error?.details).toEqual({ minClientVersion: '2.0.0' });
    const oldProtocol = await quote(late, { 'X-Client-Version': '2.0.0', 'X-Protocol': '1' });
    expect(oldProtocol.body.error?.code).toBe('CLIENT_TOO_OLD');
    const junkProtocol = await quote(late, { 'X-Client-Version': '2.0.0', 'X-Protocol': 'two' });
    expect(junkProtocol.body.error?.code).toBe('VALIDATION_FAILED');

    // the quote priced under release 1 cannot start a run under release 2
    const stale = await call(h, 'POST', '/v1/solo/runs', {
      token: late,
      body: { quoteId: staleQuote.body.data.quoteId },
      idem: idemKey('create'),
      headers: current,
    });
    expect(stale.body.error?.code).toBe('QUOTE_EXPIRED');

    // the runner finishes level 1 under release 1's rules: 118, not the 236 release 2 would give
    for (let i = 0; i < 3; i++) run = await answerRight(runner, run, current);
    expect(run.classic.level).toBe(2);
    expect(run.score).toBe(118);
    const stored = await h.admin<{ release_id: string }[]>`
      SELECT release_id FROM game.solo_runs WHERE run_id = ${run.runId}`;
    expect(stored[0]!.release_id).toBe('r-snap-1');

    // a run started now uses release 2
    const fresh = await quote(late, current);
    expect(fresh.status, JSON.stringify(fresh.body.error)).toBe(201);
    const r2 = await call(h, 'POST', '/v1/solo/runs', {
      token: late,
      body: { quoteId: fresh.body.data.quoteId },
      idem: idemKey('create'),
      headers: current,
    });
    expect(r2.status, JSON.stringify(r2.body.error)).toBe(201);
    let run2 = r2.body.data.run;
    for (let i = 0; i < 5; i++) run2 = await answerRight(late, run2, current);
    expect(run2.score).toBe(236);
  });
});
