/**
 * 極限攻防 (Quiz Duel, ADR 0036): two-player friend rooms, duel plans sized by config.quizDuel, and settlement of a
 * duel (total = legs won, so one leg each is a draw; question count = questions shown, above the quiz limit of 30).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, sha256 } from '@ka/shared';
import { rolloverSeason } from '../src/jobs/tasks';
import { SECRETS, call, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
beforeAll(async () => {
  h = await setup('quiz_duel');
  const r = await publishSynthetic(h, { releaseId: 'r-duel-1', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
  await rolloverSeason(h.api, h.clock.now());
});
afterAll(async () => h?.close());

describe('極限攻防', () => {
  it('creates a two-player typed room whose numbers come from config, not from the client', async () => {
    const host = uid();
    const created = await call(h, 'POST', '/v1/rooms', {
      token: await token(h, host),
      body: { mode: 'QUIZ_DUEL', topicIds: [topicId] },
    });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    const [room] = await h.admin<{ answer_mode: string; settings: Record<string, unknown> }[]>`
      SELECT answer_mode, settings FROM game.rooms WHERE code = ${created.body.data.code}`;
    expect(room!.answer_mode).toBe('TEXT_ENTRY');
    expect(room!.settings).toMatchObject({ mode: 'QUIZ_DUEL', maxPlayers: 2, timeLimitMs: 60_000 });
    // a client cannot pick the clock or the room size
    const tampered = await call(h, 'POST', '/v1/rooms', {
      token: await token(h, uid()),
      body: { mode: 'QUIZ_DUEL', topicIds: [topicId], maxPlayers: 4, timeLimitMs: 600_000 },
    });
    expect(tampered.body.error?.code).toBe('VALIDATION_FAILED');
  });

  it('plans a duel from config.quizDuel and settles legs won, with a draw on equal legs', async () => {
    const [a, b] = [uid(), uid()];
    const matchId = uid();
    const mc = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      { matchId, kind: 'ROOM', answerMode: 'MULTIPLE_CHOICE', userIds: [a, b], topicIds: [topicId], mode: 'QUIZ_DUEL' },
      SECRETS.serviceSigning,
    );
    expect(mc.body.error?.code).toBe('MODE_DISABLED');
    const plan = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      { matchId, kind: 'ROOM', answerMode: 'TEXT_ENTRY', userIds: [a, b], topicIds: [topicId], mode: 'QUIZ_DUEL' },
      SECRETS.serviceSigning,
    );
    expect(plan.status, JSON.stringify(plan.body.error)).toBe(201);
    const n = plan.body.data.questions.length;
    // the budget is config.quizDuel.planQuestions, shrinking to 20 when the synthetic pool is smaller
    expect(n).toBeGreaterThanOrEqual(20);
    expect(n).toBeLessThanOrEqual(60);
    for (const q of plan.body.data.questions) expect(q.key.answerMode).toBe('TEXT_ENTRY');

    const req = {
      matchId,
      kind: 'ROOM',
      answerMode: 'TEXT_ENTRY',
      seasonId: null,
      rulesetHash: 'b'.repeat(64),
      status: 'COMPLETED',
      questionCount: Math.min(n, 41),
      endedAt: new Date(h.clock.now()).toISOString(),
      exposedQuestions: { [a]: Math.min(n, 41), [b]: Math.min(n, 41) },
      players: [
        { userId: a, total: 1, correct: 12, answered: 15, validSubmissions: 15, abandoned: false },
        { userId: b, total: 1, correct: 10, answered: 14, validSubmissions: 14, abandoned: false },
      ],
    };
    const settled = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...req, summaryHash: await sha256(canonicalJson(req)) },
      SECRETS.serviceSigning,
    );
    expect(settled.status, JSON.stringify(settled.body.error)).toBe(200);
    const [m] = await h.admin<{ question_count: number }[]>`
      SELECT question_count FROM game.matches WHERE match_id = ${matchId}`;
    expect(m!.question_count).toBe(Math.min(n, 41));
    // equal legs share the first place (friend rooms rank, ranked matches use the same equal-total rule for DRAW)
    const ranks = await h.admin<{ rank: number }[]>`
      SELECT rank FROM game.match_players WHERE match_id = ${matchId}`;
    expect(ranks.map((r) => r.rank)).toEqual([1, 1]);
  });
});
