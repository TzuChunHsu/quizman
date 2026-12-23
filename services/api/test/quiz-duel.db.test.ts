/**
 * 極限攻防 (Quiz Duel, ADR 0036): two-player friend rooms, duel plans sized by config.quizDuel, and settlement of a
 * duel (total = legs won, so one leg each is a draw; question count = questions shown, above the quiz limit of 30).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, sha256 } from '@ka/shared';
import { rolloverSeason } from '../src/jobs/tasks';
import { seededRng } from '@ka/game-engine';
import { duelPickOptions } from '../src/services/duel-topics';
import { SECRETS, call, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
let topicIds: string[];
beforeAll(async () => {
  h = await setup('quiz_duel');
  const r = await publishSynthetic(h, {
    releaseId: 'r-duel-1',
    seq: 1,
    topics: 3,
    imagePrompts: true,
    duelTopics: true,
  });
  topicId = r.manifest.topics[0]!.topicId;
  topicIds = r.manifest.topics.map((t) => t.topicId);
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

  it('refuses a topic outside the 極限攻防 bank', async () => {
    await h.admin`UPDATE content.release_topics SET tags = array_remove(tags, 'duel') WHERE topic_id = ${topicIds[2]!}`;
    const plain = await call(h, 'POST', '/v1/rooms', {
      token: await token(h, uid()),
      body: { mode: 'QUIZ_DUEL', topicIds: [topicIds[2]] },
    });
    expect(plain.body.error?.code).toBe('VALIDATION_FAILED');
    await h.admin`UPDATE content.release_topics SET tags = array_append(tags, 'duel') WHERE topic_id = ${topicIds[2]!}`;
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

  it('ranked topic pick: one leg per picked topic, a drawn deciding topic and no repeated question', async () => {
    const [a, b] = [uid(), uid()];
    const listed = await signedCall(
      h,
      'POST',
      '/internal/duel-topics',
      { releaseId: 'r-duel-1' },
      SECRETS.serviceSigning,
    );
    expect(listed.status, JSON.stringify(listed.body.error)).toBe(200);
    expect(listed.body.data.topics.map((t: { topicId: string }) => t.topicId).sort()).toEqual([...topicIds].sort());
    const matchId = uid();
    const plan = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      {
        matchId,
        kind: 'RANKED',
        answerMode: 'TEXT_ENTRY',
        userIds: [a, b],
        mode: 'QUIZ_DUEL',
        topicPicks: { [a]: topicIds[1], [b]: null },
      },
      SECRETS.serviceSigning,
    );
    expect(plan.status, JSON.stringify(plan.body.error)).toBe(201);
    const { legs, questions } = plan.body.data as {
      legs: { topicId: string; ownerUserId: string | null }[];
      questions: { leg: number; public: { questionId: string } }[];
    };
    expect(legs).toHaveLength(3);
    expect(legs.find((l) => l.ownerUserId === a)!.topicId).toBe(topicIds[1]);
    // b picked nothing: the server drew a different topic; the deciding leg is the third one
    expect(new Set(legs.map((l) => l.topicId)).size).toBe(3);
    expect(legs[2]!.ownerUserId).toBeNull();
    expect(new Set(questions.map((q) => q.leg))).toEqual(new Set([0, 1, 2]));
    const ids = questions.map((q) => q.public.questionId);
    expect(new Set(ids).size).toBe(ids.length);
    // the stored plan rebuilds the same legs
    const again = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      { matchId, kind: 'RANKED', answerMode: 'TEXT_ENTRY', userIds: [a, b], mode: 'QUIZ_DUEL' },
      SECRETS.serviceSigning,
    );
    expect(again.body.data.legs).toEqual(legs);
    expect(again.body.data.questions.map((q: { leg: number }) => q.leg)).toEqual(questions.map((q) => q.leg));
  });
  it('topic pick: a topic short of servable questions is left off the picker, and a leg that cannot fill moves on', async () => {
    // thin out the third topic: revoke all but a handful of its questions (revocations are read on every call)
    const thin = topicIds[2]!;
    const rows = await h.admin<{ question_id: string }[]>`
      SELECT DISTINCT rv.question_id FROM content.release_variants rv
      JOIN content.release_topic_variants tv ON tv.release_id = rv.release_id AND tv.variant_id = rv.variant_id
      WHERE rv.release_id = 'r-duel-1' AND tv.topic_id = ${thin} ORDER BY rv.question_id`;
    for (const r of rows.slice(3))
      await h.admin`INSERT INTO content.revoked_questions (question_id, reason, revoked_by)
        VALUES (${r.question_id}, 'test: thin topic', 'test') ON CONFLICT DO NOTHING`;
    const listed = await signedCall(
      h,
      'POST',
      '/internal/duel-topics',
      { releaseId: 'r-duel-1' },
      SECRETS.serviceSigning,
    );
    expect(listed.status, JSON.stringify(listed.body.error)).toBe(200);
    const offered = listed.body.data.topics.map((t: { topicId: string }) => t.topicId);
    expect(offered).not.toContain(thin);
    expect(offered.sort()).toEqual([topicIds[0], topicIds[1]].sort());
    // both players pick the same topic, and one names the thin topic the picker no longer shows
    const [a, b] = [uid(), uid()];
    const plan = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      {
        matchId: uid(),
        kind: 'RANKED',
        answerMode: 'TEXT_ENTRY',
        userIds: [a, b],
        mode: 'QUIZ_DUEL',
        topicPicks: { [a]: topicIds[0], [b]: thin },
      },
      SECRETS.serviceSigning,
    );
    expect(plan.status, JSON.stringify(plan.body.error)).toBe(201);
    const { legs, questions } = plan.body.data as {
      legs: { topicId: string; ownerUserId: string | null }[];
      questions: { leg: number; public: { questionId: string } }[];
    };
    expect(legs.map((l) => l.topicId)).not.toContain(thin);
    expect(legs.find((l) => l.ownerUserId === a)!.topicId).toBe(topicIds[0]);
    const ids = questions.map((q) => q.public.questionId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(questions.map((q) => q.leg))).toEqual(new Set([0, 1, 2]));
  });
});

describe('極限攻防 topics and questions (ADR 0041)', () => {
  it('plays text questions exactly like image questions', async () => {
    const r = await publishSynthetic(h, { releaseId: 'r-duel-text', seq: 2, topics: 3, duelTopics: true }, 'r-duel-1');
    const listed = await signedCall(
      h,
      'POST',
      '/internal/duel-topics',
      { releaseId: 'r-duel-text' },
      SECRETS.serviceSigning,
    );
    expect(listed.body.data.topics).toHaveLength(3);
    const [a, b] = [uid(), uid()];
    const plan = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      {
        matchId: uid(),
        kind: 'RANKED',
        answerMode: 'TEXT_ENTRY',
        userIds: [a, b],
        mode: 'QUIZ_DUEL',
        topicPicks: { [a]: r.manifest.topics[0]!.topicId, [b]: null },
      },
      SECRETS.serviceSigning,
    );
    expect(plan.status, JSON.stringify(plan.body.error)).toBe(201);
    const { questions } = plan.body.data as {
      questions: { key: { answerMode: string }; public: { promptType: string } }[];
    };
    expect(questions.length).toBeGreaterThanOrEqual(60);
    for (const q of questions) expect([q.key.answerMode, q.public.promptType]).toEqual(['TEXT_ENTRY', 'TEXT']);
  });

  it('offers a random handful of the ready topics, in their usual order', () => {
    const ready = Array.from({ length: 73 }, (_, i) => ({ topicId: `t${i}`, slug: `s${i}`, name: `主題${i}` }));
    const pick = (seed: string) => duelPickOptions(ready, seededRng(seed)).map((t) => ready.indexOf(t));
    const one = pick('a');
    expect(one).toHaveLength(8);
    expect(one).toEqual([...one].sort((x, y) => x - y));
    expect(pick('b')).not.toEqual(one);
    expect(duelPickOptions(ready.slice(0, 5), seededRng('a'))).toEqual(ready.slice(0, 5));
  });
});
