/**
 * T01-12: a new release with a changed timer must not reach a run that already started. A run keeps the release and
 * config hash it was created with (game.solo_runs.release_id / config_hash), so its later questions and its timeout use
 * the old timer; a new run uses the new one; and a quote taken under the old rules cannot start a run after the switch.
 */
import { DEFAULT_CONFIG } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;

beforeAll(async () => {
  h = await setup('config_change');
  const r = await publishSynthetic(h, { releaseId: 'r-cfg-1', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
});
afterAll(async () => h?.close());

const OLD_MS = DEFAULT_CONFIG.classic.stages[0]!.timeMs.MULTIPLE_CHOICE;
const OLD_TOPIC_MS = DEFAULT_CONFIG.topic.timeMs.MULTIPLE_CHOICE.EASY;
const NEW_MS = 12_000;
const NEW_TOPIC_MS = 8_000;

async function quote(tok: string, body: Record<string, unknown>) {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', { token: tok, body });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  return q.body.data.quoteId as string;
}

async function create(tok: string, quoteId: string) {
  return call(h, 'POST', '/v1/solo/runs', { token: tok, body: { quoteId }, idem: idemKey('create') });
}

async function start(tok: string, body: Record<string, unknown>) {
  const r = await create(tok, await quote(tok, body));
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  return r.body.data.run as { runId: string; revision: number };
}

async function next(tok: string, run: { runId: string; revision: number }) {
  const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
    token: tok,
    body: { expectedRevision: run.revision },
  });
  expect(n.status, JSON.stringify(n.body.error)).toBe(200);
  return n.body.data as {
    run: { runId: string; revision: number };
    question: { questionId: string; variantId: string; limitMs: number; opensAt: string; deadlineAt: string };
  };
}

async function answerCorrect(tok: string, opened: Awaited<ReturnType<typeof next>>) {
  const a = await call(h, 'POST', `/v1/solo/runs/${opened.run.runId}/answers`, {
    token: tok,
    body: {
      questionId: opened.question.questionId,
      variantId: opened.question.variantId,
      requestId: idemKey('ans'),
      expectedRevision: opened.run.revision,
      answerMode: 'MULTIPLE_CHOICE',
      optionId: 'a',
    },
  });
  expect(a.status, JSON.stringify(a.body.error)).toBe(200);
  return a.body.data as { run: { runId: string; revision: number; state: string }; reveal?: { kind?: string } };
}

const window = (q: { opensAt: string; deadlineAt: string }) => Date.parse(q.deadlineAt) - Date.parse(q.opensAt);

describe('changing a timer (T01-12)', () => {
  it('leaves a started run on its own timer while new runs get the new one', async () => {
    const tokOld = await token(h, uid());
    const tokTopic = await token(h, uid());
    const tokStale = await token(h, uid());
    const tokNew = await token(h, uid());
    const tokNewTopic = await token(h, uid());

    // Under release 1: a classic run and a topic run start; another player only takes a quote.
    const classic = await start(tokOld, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    const topic = await start(tokTopic, { mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', topicId, difficulty: 'EASY' });
    const staleQuote = await quote(tokStale, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });

    const q1 = await next(tokOld, classic);
    expect(q1.question.limitMs).toBe(OLD_MS);
    expect(window(q1.question)).toBe(OLD_MS);
    const after1 = await answerCorrect(tokOld, q1);

    // Release 2 shortens the level-1 timer in Classic and the EASY timer in Topic Challenge.
    const stages = DEFAULT_CONFIG.classic.stages.map((s, i) =>
      i === 0 ? { ...s, timeMs: { ...s.timeMs, MULTIPLE_CHOICE: NEW_MS } } : s,
    );
    const topicTime = {
      ...DEFAULT_CONFIG.topic.timeMs,
      MULTIPLE_CHOICE: { ...DEFAULT_CONFIG.topic.timeMs.MULTIPLE_CHOICE, EASY: NEW_TOPIC_MS },
    };
    const r2 = await publishSynthetic(
      h,
      {
        releaseId: 'r-cfg-2',
        seq: 2,
        seed: 'r-cfg-1',
        config: { ...TEST_CONFIG_LAYER, classic: { stages }, topic: { timeMs: topicTime } },
      },
      'r-cfg-1',
    );
    expect(r2.manifest.releaseId).toBe('r-cfg-2');
    const [active] = await h.admin<
      { release_id: string }[]
    >`SELECT release_id FROM content.active_release WHERE id = 1`;
    expect(active?.release_id).toBe('r-cfg-2');

    // The classic run that started before the change keeps 20 s on its next level-1 question.
    const q2 = await next(tokOld, after1.run);
    expect(q2.question.limitMs).toBe(OLD_MS);
    expect(window(q2.question)).toBe(OLD_MS);
    // An answer after the new 12 s but inside the old 20 s still counts: the timeout follows the run's own timer.
    h.clock.advance(NEW_MS + 3_000);
    const after2 = await answerCorrect(tokOld, q2);
    expect(after2.run.state).not.toBe('FINISHED');
    const [row] = await h.admin<{ release_id: string; answer_kind: string; is_correct: boolean }[]>`
      SELECT r.release_id, a.answer_kind, a.is_correct
      FROM game.solo_runs r JOIN game.solo_answers a ON a.run_id = r.run_id AND a.question_index = 1
      WHERE r.run_id = ${classic.runId}`;
    expect(row).toMatchObject({ release_id: 'r-cfg-1', is_correct: true });
    expect(row!.answer_kind).not.toBe('TIMEOUT');

    // The topic run that started before the change keeps its old EASY timer.
    const t1 = await next(tokTopic, topic);
    expect(t1.question.limitMs).toBe(OLD_TOPIC_MS);

    // A run started after the change gets the new timers.
    const fresh = await start(tokNew, { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' });
    const f1 = await next(tokNew, fresh);
    expect(f1.question.limitMs).toBe(NEW_MS);
    expect(window(f1.question)).toBe(NEW_MS);
    const freshTopic = await start(tokNewTopic, {
      mode: 'TOPIC',
      answerMode: 'MULTIPLE_CHOICE',
      topicId,
      difficulty: 'EASY',
    });
    expect((await next(tokNewTopic, freshTopic)).question.limitMs).toBe(NEW_TOPIC_MS);

    // A quote priced under the old rules cannot start a run after the change, and charges nothing.
    const before = await call(h, 'GET', '/v1/me', { token: tokStale });
    const stale = await create(tokStale, staleQuote);
    expect(stale.status).toBe(410);
    expect(stale.body.error?.code).toBe('QUOTE_EXPIRED');
    const afterMe = await call(h, 'GET', '/v1/me', { token: tokStale });
    expect(afterMe.body.data.credits).toEqual(before.body.data.credits);
  });
});
