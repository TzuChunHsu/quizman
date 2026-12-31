import { randomUUID } from 'node:crypto';
/**
 * Rooms, ranked queue tickets, frozen match plans, idempotent settlement and leaderboards (T04-01..08, T05-01..06).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, sha256, verifyToken, type WsTicketClaims } from '@ka/shared';
import { requestDeletion } from '../src/services/profiles';
import { purgeHistory, purgeMatchPlans } from '../src/jobs/lifecycle';
import { rolloverSeason } from '../src/jobs/tasks';
import { ROOM_JOIN_PER_ADDRESS_PER_MIN } from '../src/routes/player';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { SECRETS, call, newIsolate, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
beforeAll(async () => {
  h = await setup('matches');
  const r = await publishSynthetic(h, { releaseId: 'r-mp-1', seq: 1 });
  topicId = r.manifest.topics[0]!.topicId;
  await rolloverSeason(h.api, h.clock.now());
});
afterAll(async () => h?.close());

describe('rooms', () => {
  it('creates a room with a crypto code, primes the DO and lets a friend join by code', async () => {
    const host = uid();
    const guest = uid();
    const hostTok = await token(h, host);
    const created = await call(h, 'POST', '/v1/rooms', {
      token: hostTok,
      body: {
        answerMode: 'MULTIPLE_CHOICE',
        topicIds: [topicId],
        difficulty: 'MIXED',
        questionCount: 10,
        timeLimitMs: 15_000,
        maxPlayers: 4,
      },
    });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    expect(created.body.data.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(h.realtimeCalls).toHaveLength(1);
    const claims = await verifyToken<{ sub: string; host: boolean; exp: number }>(
      SECRETS.ticket,
      created.body.data.ws.ticket,
      h.clock.now(),
    );
    expect(claims).toMatchObject({ sub: host, host: true });

    const bad = await call(h, 'POST', '/v1/rooms', {
      token: hostTok,
      body: {
        answerMode: 'MULTIPLE_CHOICE',
        topicIds: [topicId],
        difficulty: 'MIXED',
        questionCount: 10,
        timeLimitMs: 12_000,
        maxPlayers: 4,
      },
    });
    expect(bad.body.error?.code).toBe('VALIDATION_FAILED');

    const joined = await call(h, 'POST', '/v1/rooms/join', {
      token: await token(h, guest),
      body: { code: created.body.data.code },
    });
    expect(joined.status, JSON.stringify(joined.body.error)).toBe(200);
    expect(joined.body.data.roomId).toBe(created.body.data.roomId);
    // a user in a room cannot start a solo run or queue at the same time
    const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
      token: await token(h, guest),
      body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
    });
    expect(q.body.error?.code).toBe('CONFLICT');
    expect(q.body.error?.details).toMatchObject({ reason: 'ACTIVITY_LOCKED' }); // the app explains the lock
    // once the room is closed its lock is stale: the player is free again without waiting for the lock's TTL
    await h.admin`UPDATE game.rooms SET status = 'CLOSED' WHERE room_id = ${created.body.data.roomId}`;
    const free = await call(h, 'POST', '/v1/solo/entry-quotes', {
      token: await token(h, guest),
      body: { mode: 'CLASSIC', answerMode: 'MULTIPLE_CHOICE' },
    });
    expect(free.status, JSON.stringify(free.body.error)).toBe(201); // a closed room no longer locks the player
    await h.admin`UPDATE game.rooms SET status = 'OPEN' WHERE room_id = ${created.body.data.roomId}`;
    const wrongInvite = await call(h, 'POST', '/v1/rooms/join', {
      token: await token(h, uid()),
      body: { code: created.body.data.code, inviteToken: 'nope' },
    });
    expect(wrongInvite.body.error?.code).toBe('FORBIDDEN');
  });
});

describe('更改設定', () => {
  it('resumes only the latest closed room for its host and pins guests to that round', async () => {
    const host = uid(),
      hostTok = await token(h, host),
      guestTok = await token(h, uid());
    const settings = {
      answerMode: 'MULTIPLE_CHOICE',
      topicIds: [topicId],
      difficulty: 'MIXED',
      questionCount: 10,
      timeLimitMs: 15000,
      maxPlayers: 4,
    };
    const original = await call(h, 'POST', '/v1/rooms', { token: hostTok, body: settings });
    const { roomId, code } = original.body.data;
    const body = { previousRoomId: roomId, settings };
    await h.admin`UPDATE game.activity_reservations SET state='CANCELLED' WHERE ref_id=${roomId}`;
    expect((await call(h, 'POST', '/v1/rooms', { token: hostTok, body })).status).not.toBe(201);
    await signedCall(
      h,
      'POST',
      `/internal/rooms/${roomId}/status`,
      { status: 'CLOSED', hostId: host },
      SECRETS.serviceSigning,
    );
    expect((await call(h, 'POST', '/v1/rooms', { token: guestTok, body })).status).not.toBe(201);
    const next = await call(h, 'POST', '/v1/rooms', { token: hostTok, body });
    expect(next.status, JSON.stringify(next.body.error)).toBe(201);
    expect(next.body.data.code).toBe(code);
    expect(next.body.data.roomId).not.toBe(roomId);
    const join = (expectedRoomId: string) =>
      call(h, 'POST', '/v1/rooms/join', { token: guestTok, body: { code, expectedRoomId } });
    expect((await join(roomId)).status).toBe(404);
    expect((await join(next.body.data.roomId)).status).toBe(200);
  });

  it('moves the room and every member to the new answer mode, so they can still reconnect', async () => {
    const host = uid();
    const guest = uid();
    const hostTok = await token(h, host);
    const guestTok = await token(h, guest);
    const quiz = {
      answerMode: 'MULTIPLE_CHOICE',
      topicIds: [topicId],
      difficulty: 'MIXED',
      questionCount: 10,
      timeLimitMs: 15_000,
      maxPlayers: 4,
    };
    const created = await call(h, 'POST', '/v1/rooms', { token: hostTok, body: quiz });
    const { roomId, code } = created.body.data;
    await call(h, 'POST', '/v1/rooms/join', { token: guestTok, body: { code } });

    const typed = { ...quiz, answerMode: 'TEXT_ENTRY', timeLimitMs: 25_000, questionCount: 20 };
    const changed = await call(h, 'PUT', `/v1/rooms/${roomId}/settings`, { token: hostTok, body: typed });
    expect(changed.status, JSON.stringify(changed.body.error)).toBe(200);
    expect(h.realtimeCalls.at(-1)).toMatchObject({ roomId, userId: host, settings: { questionCount: 20 } });
    const locks = await h.admin`SELECT answer_mode FROM game.activity_reservations WHERE ref_id = ${roomId}`;
    expect(locks.map((l) => l.answer_mode)).toEqual(['TEXT_ENTRY', 'TEXT_ENTRY']);
    const [room] = await h.admin`SELECT answer_mode, settings FROM game.rooms WHERE room_id = ${roomId}`;
    expect(room).toMatchObject({ answer_mode: 'TEXT_ENTRY', settings: { questionCount: 20, timeLimitMs: 25_000 } });
    const late = await call(h, 'POST', '/v1/rooms/join', { token: await token(h, uid()), body: { code } });
    const claims = await verifyToken<WsTicketClaims>(SECRETS.ticket, late.body.data.ws.ticket, h.clock.now());
    expect(claims).toMatchObject({ answerMode: 'TEXT_ENTRY' });

    const bad = await call(h, 'PUT', `/v1/rooms/${roomId}/settings`, {
      token: hostTok,
      body: { ...quiz, timeLimitMs: 12_000 },
    });
    expect(bad.body.error?.code).toBe('VALIDATION_FAILED');

    // the room knows who the host is; a refusal leaves the row and the locks alone
    const real = h.deps.realtime.changeRoomSettings;
    h.deps.realtime.changeRoomSettings = async () => ({ refused: { code: 'FORBIDDEN', message: 'only the host' } });
    try {
      const no = await call(h, 'PUT', `/v1/rooms/${roomId}/settings`, { token: guestTok, body: quiz });
      expect(no.body.error?.code).toBe('FORBIDDEN');
    } finally {
      h.deps.realtime.changeRoomSettings = real;
    }
    const [same] = await h.admin`SELECT answer_mode FROM game.rooms WHERE room_id = ${roomId}`;
    expect(same!.answer_mode).toBe('TEXT_ENTRY');
  });
});

describe('reconnect tickets', () => {
  it('renews a 30 s ticket only for a room member with the original activity lock and session', async () => {
    const member = uid();
    const outsider = uid();
    const bearer = await token(h, member);
    const created = await call(h, 'POST', '/v1/rooms', {
      token: bearer,
      body: {
        answerMode: 'MULTIPLE_CHOICE',
        topicIds: [topicId],
        difficulty: 'MIXED',
        questionCount: 10,
        timeLimitMs: 15_000,
        maxPlayers: 4,
      },
    });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    const { roomId } = created.body.data;
    h.realtimeMembers.set(roomId, new Set([member]));

    const ok = await call(h, 'POST', `/v1/rooms/${roomId}/ticket`, { token: bearer });
    expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
    expect(ok.body.data.ws.url).toBe(`ws://rt.test/rooms/${roomId}/ws`);
    const claims = await verifyToken<WsTicketClaims>(SECRETS.ticket, ok.body.data.ws.ticket, h.clock.now());
    const original = await verifyToken<WsTicketClaims>(SECRETS.ticket, created.body.data.ws.ticket, h.clock.now());
    expect(claims).toMatchObject({ sub: member, sid: member, lid: original!.lid, kind: 'ROOM', ref: roomId });
    expect(claims!.exp - h.clock.now()).toBe(30_000);
    expect(claims!.jti).not.toBe(original!.jti);

    const otherSession = await call(h, 'POST', `/v1/rooms/${roomId}/ticket`, {
      token: await token(h, member, { sessionId: uid() }),
    });
    expect(otherSession.body.error?.code).toBe('FORBIDDEN');

    const no = await call(h, 'POST', `/v1/rooms/${roomId}/ticket`, { token: await token(h, outsider) });
    expect(no.body.error?.code).toBe('FORBIDDEN');
    expect(no.body.data).toBeNull(); // no ticket

    const bad = await call(h, 'POST', '/v1/rooms/not-a-uuid/ticket', { token: await token(h, member) });
    expect(bad.body.error?.code).toBe('VALIDATION_FAILED');

    const leaveLobby = h.deps.realtime.leaveRoom;
    h.deps.realtime.leaveRoom = async () => ({ phase: 'QUESTION' });
    try {
      const activeLeave = await call(h, 'POST', `/v1/rooms/${roomId}/leave`, { token: bearer });
      expect(activeLeave.body.data).toEqual({ left: true });
      // The room has started, but its match activation has not reached the database yet.
      expect(await h.admin`SELECT state FROM game.activity_reservations WHERE lock_id = ${claims!.lid}`).toEqual([
        { state: 'LOBBY' },
      ]);
    } finally {
      h.deps.realtime.leaveRoom = leaveLobby;
    }
    const left = await call(h, 'POST', `/v1/rooms/${roomId}/leave`, { token: bearer });
    expect(left.body.data).toEqual({ left: true });
    const stale = await signedCall(
      h,
      'POST',
      '/internal/activity-locks/validate',
      { userId: member, sessionId: member, lockId: claims!.lid, refId: roomId, answerMode: 'MULTIPLE_CHOICE' },
      SECRETS.serviceSigning,
    );
    expect(stale.body.error?.code).toBe('FORBIDDEN');
  });
});

describe('ranked', () => {
  it('queue ticket carries the server-side rating; plan is shared; settlement is idempotent and moves both ratings', async () => {
    const a = uid();
    const b = uid();
    const locks = [];
    for (const u of [a, b]) {
      const t = await call(h, 'POST', '/v1/matchmaking/tickets', {
        token: await token(h, u),
        body: { answerMode: 'MULTIPLE_CHOICE' },
      });
      expect(t.status, JSON.stringify(t.body.error)).toBe(201);
      expect(t.body.data.rating).toBe(1000);
      const claims = await verifyToken<WsTicketClaims>(SECRETS.ticket, t.body.data.ws.ticket, h.clock.now());
      locks.push({ userId: u, lockId: claims!.lid, sessionId: claims!.sid });
    }
    const matchId = uid();
    const state = await signedCall(
      h,
      'POST',
      '/internal/activity-locks/ranked-state',
      { answerMode: 'MULTIPLE_CHOICE' },
      SECRETS.serviceSigning,
    );
    const { seasonId, releaseId } = state.body.data;
    const handoff = await signedCall(
      h,
      'POST',
      '/internal/activity-locks/match',
      { matchId, seasonId, releaseId, answerMode: 'MULTIPLE_CHOICE', players: locks },
      SECRETS.serviceSigning,
    );
    expect(handoff.body.data).toEqual({ ok: true });
    // CMS secret must not work for DO endpoints
    const wrong = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      { matchId, kind: 'RANKED', answerMode: 'MULTIPLE_CHOICE', userIds: [a, b] },
      SECRETS.publishSigning,
    );
    expect(wrong.status).toBe(401);
    const plan = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      { matchId, kind: 'RANKED', answerMode: 'MULTIPLE_CHOICE', userIds: [a, b] },
      SECRETS.serviceSigning,
    );
    expect(plan.status, JSON.stringify(plan.body.error)).toBe(201);
    expect(plan.body.data.questions).toHaveLength(10);
    const again = await signedCall(
      h,
      'POST',
      '/internal/match-plans',
      { matchId, kind: 'RANKED', answerMode: 'MULTIPLE_CHOICE', userIds: [a, b] },
      SECRETS.serviceSigning,
    );
    expect(again.body.data).toEqual(plan.body.data);
    // the stored plan keeps only the choices (DBL-04): no question text, options, answer keys or rules
    const [stored] = await h.admin<{ plan: Record<string, unknown> }[]>`
      SELECT plan FROM game.match_plans WHERE match_id = ${matchId}`;
    expect(stored!.plan.v).toBe(2);
    expect(Object.keys((stored!.plan.questions as object[])[0]!).sort()).toEqual(
      ['category', 'difficulty', 'optionOrder', 'questionId', 'variantId'].sort(),
    );
    expect(JSON.stringify(stored!.plan)).not.toMatch(/"key"|"rules"|"public"/);
    expect(JSON.stringify(stored!.plan).length).toBeLessThan(JSON.stringify(plan.body.data).length / 3);
    const fams = new Set(plan.body.data.questions.map((q: any) => q.public.questionId));
    expect(fams.size).toBe(10);

    const season = (
      await h.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`
    )[0]!.season_id;
    const req = {
      matchId,
      kind: 'RANKED',
      answerMode: 'MULTIPLE_CHOICE',
      seasonId: season,
      rulesetHash: 'a'.repeat(64),
      status: 'COMPLETED',
      questionCount: 10,
      endedAt: new Date(h.clock.now()).toISOString(),
      exposedQuestions: { [a]: 10, [b]: 7 },
      players: [
        { userId: a, total: 9000, correct: 8, answered: 10, validSubmissions: 10, abandoned: false },
        { userId: b, total: 6000, correct: 6, answered: 10, validSubmissions: 10, abandoned: false },
      ],
    };
    const review = async (id: string) =>
      (await call(h, 'GET', `/v1/me/matches/${matchId}/review`, { token: await token(h, id) })).body.data.questions;
    // nothing is explained while the match can still be played
    expect(await review(a)).toEqual([]);
    const summaryHash = await sha256(canonicalJson(req));
    const s1 = await signedCall(h, 'POST', '/internal/settlements', { ...req, summaryHash }, SECRETS.serviceSigning);
    expect(s1.status, JSON.stringify(s1.body.error)).toBe(200);
    // 復盤: each player reads back only the questions the room opened for them, in the order and wording they saw
    const recap = await review(a);
    expect(recap).toHaveLength(10);
    const first = plan.body.data.questions[0];
    expect(recap[0]).toMatchObject({
      questionIndex: 0,
      promptText: first.public.promptText,
      options: first.public.options,
      correctOptionId: first.key.correctOptionId,
    });
    expect(recap[0].explanation).toMatch(/測試題/);
    expect(recap[0].answer).toBe(recap[0].options.find((o: any) => o.id === recap[0].correctOptionId).text);
    expect(await review(b)).toHaveLength(7);
    expect(await review(randomUUID())).toEqual([]);
    const released = await h.admin`SELECT state FROM game.activity_reservations WHERE match_id = ${matchId}`;
    expect(released).toEqual([{ state: 'COMPLETED' }, { state: 'COMPLETED' }]);
    const newQueue = await call(h, 'POST', '/v1/matchmaking/tickets', {
      token: await token(h, a),
      body: { answerMode: 'MULTIPLE_CHOICE' },
    });
    expect(newQueue.status).toBe(201);
    const s2 = await signedCall(h, 'POST', '/internal/settlements', { ...req, summaryHash }, SECRETS.serviceSigning);
    expect(s2.body.data.replayed).toBe(true);
    expect(await h.admin`SELECT state FROM game.activity_reservations WHERE user_id = ${a}`).toEqual([
      { state: 'MATCHMAKING' },
    ]);
    const tampered = { ...req, players: [{ ...req.players[0]!, total: 9999 }, req.players[1]!] };
    const s3 = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...tampered, summaryHash: await sha256(canonicalJson(tampered)) },
      SECRETS.serviceSigning,
    );
    expect(s3.body.error?.code).toBe('CONFLICT');

    const ratings = await h.admin<
      { user_id: string; rating: number }[]
    >`SELECT user_id, rating FROM game.ratings WHERE season_id = ${season} ORDER BY rating DESC`;
    // Elo ±16, placement adds 50% and the margin of victory no longer adds Elo
    expect(ratings.map((r) => r.rating)).toEqual([1024, 976]);
    const board = await call(h, 'GET', '/v1/leaderboards/ranked?answerMode=MULTIPLE_CHOICE');
    expect(board.body.data.entries.map((e: any) => e.rating)).toEqual([1024, 976]);
    expect(JSON.stringify(board.body.data)).not.toContain(a); // no user ids on public boards
    const [{ n } = { n: -1 }] = await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM game.question_exposures WHERE context_id = ${matchId}`;
    expect(n).toBe(17);

    // NEW-PROF-02: own history and ranked summary, server-derived
    const mine = await call(h, 'GET', '/v1/me/ranked', { token: await token(h, a) });
    expect(mine.body.data.seasons).toEqual([
      expect.objectContaining({
        seasonId: season,
        current: true,
        answerMode: 'MULTIPLE_CHOICE',
        rating: 1024,
        peakRating: 1024,
        wins: 1,
        losses: 0,
        winRatePct: 100,
        currentWinStreak: 1,
        bestWinStreak: 1,
      }),
    ]);
    const theirs = await call(h, 'GET', '/v1/me/ranked', { token: await token(h, b) });
    expect(theirs.body.data.seasons[0]).toMatchObject({
      rating: 976,
      peakRating: 1000,
      winRatePct: 0,
      currentWinStreak: 0,
    });
    const hist = await call(h, 'GET', '/v1/me/history?type=MATCH&mode=RANKED', { token: await token(h, a) });
    expect(hist.body.data.runs).toEqual([]);
    expect(hist.body.data.matches).toEqual([
      expect.objectContaining({ match_id: matchId, rating_delta: 24, rating_after: 1024, outcome: 'WIN', players: 2 }),
    ]);
    expect(JSON.stringify(hist.body.data)).not.toContain(b);
    const stats = await call(h, 'GET', '/v1/me/stats', { token: await token(h, b) });
    expect(stats.body.data.scopes.find((x: { scope: string }) => x.scope === 'RANKED')).toMatchObject({
      games: 1,
      losses: 1,
      winRatePct: 0,
    });

    // Production retention drops the plan and visible history, not the consumed-match proof.
    const now = Date.now();
    const old = new Date(now - 400 * 86_400_000);
    await h.admin`UPDATE game.matches SET ended_at = ${old}, settled_at = ${old} WHERE match_id = ${matchId}`;
    await h.admin`UPDATE game.match_plans SET created_at = ${old} WHERE match_id = ${matchId}`;
    await purgeMatchPlans(h.api, now);
    await purgeHistory(h.api, now, { maxPages: 4, clock: () => now });
    expect(await h.admin`SELECT 1 FROM game.match_plans WHERE match_id = ${matchId}`).toHaveLength(0);
    expect(await h.admin`SELECT 1 FROM game.matches WHERE match_id = ${matchId}`).toHaveLength(0);
    expect(await h.admin`SELECT payload_hash FROM ops.settlement_inbox WHERE match_id = ${matchId}`).toEqual([
      { payload_hash: summaryHash },
    ]);

    const replay = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...req, summaryHash },
      SECRETS.serviceSigning,
    );
    expect(replay.status).toBe(200);
    expect(replay.body.data).toEqual({ ...s1.body.data, replayed: true });
    const divergent = await signedCall(
      h,
      'POST',
      '/internal/settlements',
      { ...tampered, summaryHash: await sha256(canonicalJson(tampered)) },
      SECRETS.serviceSigning,
    );
    expect(divergent.status).toBe(409);
    expect(divergent.body.error?.code).toBe('CONFLICT');
    expect(await h.admin`SELECT state FROM game.activity_reservations WHERE user_id = ${a}`).toEqual([
      { state: 'MATCHMAKING' },
    ]);
    expect(
      await h.admin`SELECT user_id, rating FROM game.ratings WHERE season_id = ${season} ORDER BY rating DESC`,
    ).toEqual(ratings);
    expect(await h.admin`SELECT 1 FROM game.matches WHERE match_id = ${matchId}`).toHaveLength(0);
  });

  it('rejects a replay of a committed ranked handoff after one account is deleted', async () => {
    const players: { userId: string; lockId: string; sessionId: string }[] = [];
    for (const userId of [uid(), uid()]) {
      const res = await call(h, 'POST', '/v1/matchmaking/tickets', {
        token: await token(h, userId),
        body: { answerMode: 'MULTIPLE_CHOICE' },
      });
      expect(res.status).toBe(201);
      const t = await verifyToken<WsTicketClaims>(SECRETS.ticket, res.body.data.ws.ticket, h.clock.now());
      players.push({ userId, lockId: t!.lid, sessionId: t!.sid });
    }
    const { body } = await signedCall(
      h,
      'POST',
      '/internal/activity-locks/ranked-state',
      {
        answerMode: 'MULTIPLE_CHOICE',
      },
      SECRETS.serviceSigning,
    );
    const matchId = uid();
    const payload = {
      matchId,
      players,
      answerMode: 'MULTIPLE_CHOICE',
      seasonId: body.data.seasonId,
      releaseId: body.data.releaseId,
    };
    const handoff = () => signedCall(h, 'POST', '/internal/activity-locks/match', payload, SECRETS.serviceSigning);
    expect((await handoff()).status).toBe(200);
    expect((await handoff()).status).toBe(200);
    await h.api.begin((tx) => requestDeletion(tx, players[0]!.userId, h.clock.now()));
    const rejected = await handoff();
    expect(rejected.status).toBe(409);
    expect(rejected.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { staleUserIds: [players[0]!.userId], committedHandoff: true },
    });
    expect(
      await h.admin`SELECT state,match_id FROM game.activity_reservations WHERE lock_id=${players[1]!.lockId}`,
    ).toEqual([{ state: 'IN_MATCH', match_id: matchId }]);
    expect(await h.admin`SELECT 1 FROM ops.settlement_inbox WHERE match_id=${matchId}`).toEqual([]);
  });

  it('closes ranked admission when a published ready pool loses a weighted category', async () => {
    await h.admin`
      INSERT INTO content.revoked_questions (question_id, reason, revoked_by)
      SELECT DISTINCT rv.question_id, 'ranked live health fixture', 'test'
      FROM content.release_variants rv
      WHERE rv.release_id = 'r-mp-1' AND rv.category = 'sports'
      ON CONFLICT DO NOTHING`;
    newIsolate();
    try {
      const ticket = await call(h, 'POST', '/v1/matchmaking/tickets', {
        token: await token(h, uid()),
        body: { answerMode: 'MULTIPLE_CHOICE' },
      });
      expect(ticket.body.error).toMatchObject({
        code: 'QUEUE_CLOSED',
        message: 'current ranked pool for this answer mode is not ready',
      });
    } finally {
      await h.admin`DELETE FROM content.revoked_questions WHERE reason = 'ranked live health fixture'`;
      newIsolate();
    }
  });

  it('queue closes outside the schedule window', async () => {
    // both queues are open all day by default; this release opens the typed one 20:00–23:00 Taipei only
    await publishSynthetic(
      h,
      {
        releaseId: 'r-mp-2',
        seq: 2,
        config: {
          pool: { minPerTierFloor: 10, minPerTierFactor: 3 },
          ranked: {
            minUniquePerMode: 100,
            schedule: { TEXT_ENTRY: { alwaysOpen: false, windows: [{ start: '20:00', end: '23:00' }] } },
          },
        },
        // typed ranked is 極限攻防, which draws image questions only
        imagePrompts: true,
        duelTopics: true,
      },
      'r-mp-1',
    );
    h.clock.t = Date.parse('2026-12-10T04:00:00.000Z'); // 12:00 Taipei
    const t = await call(h, 'POST', '/v1/matchmaking/tickets', {
      token: await token(h, uid()),
      body: { answerMode: 'TEXT_ENTRY' },
    });
    expect(['QUEUE_CLOSED', 'MODE_DISABLED']).toContain(t.body.error?.code);
    h.clock.t = Date.parse('2026-12-10T12:30:00.000Z'); // 20:30 Taipei
    const open = await call(h, 'POST', '/v1/matchmaking/tickets', {
      token: await token(h, uid()),
      body: { answerMode: 'TEXT_ENTRY' },
    });
    expect(open.status, JSON.stringify(open.body.error)).toBe(201);
  });

  it('a rival who walks out costs the player who stayed nothing: win, medals and first win still count', async () => {
    const [stayed, left, watched] = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of [stayed, left, watched]) await call(h, 'GET', '/v1/me', { token: await token(h, id) });
    await h.admin`UPDATE game.profiles SET is_guest = false WHERE user_id = ANY(${[stayed, left, watched]}::uuid[])`;
    const [season] = await h.admin<{ season_id: string }[]>`SELECT season_id FROM game.seasons WHERE status = 'ACTIVE'`;
    const settle = async (me: string, submissions: number) => {
      const req = {
        matchId: randomUUID(),
        kind: 'RANKED',
        answerMode: 'MULTIPLE_CHOICE',
        seasonId: season!.season_id,
        rulesetHash: 'a'.repeat(64),
        status: 'COMPLETED',
        questionCount: 10,
        endedAt: new Date(h.clock.now()).toISOString(),
        exposedQuestions: { [me]: 6, [left]: 5 },
        players: [
          // behind on points when the other player quit
          {
            userId: me,
            total: 1200,
            correct: 1,
            answered: submissions,
            validSubmissions: submissions,
            abandoned: false,
          },
          { userId: left, total: 4000, correct: 4, answered: 5, validSubmissions: 5, abandoned: true },
        ],
      };
      await h.admin`INSERT INTO game.match_plans (match_id, kind, answer_mode, release_id, plan)
        VALUES (${req.matchId}, 'RANKED', 'MULTIPLE_CHOICE', 'r-mp-1', '{}'::jsonb)`;
      const summaryHash = await sha256(canonicalJson(req));
      const r = await signedCall(h, 'POST', '/internal/settlements', { ...req, summaryHash }, SECRETS.serviceSigning);
      expect(r.status, JSON.stringify(r.body.error)).toBe(200);
      const rows = await h.admin<{ user_id: string; outcome: string; rank: number }[]>`
        SELECT user_id, outcome, rank FROM game.match_players WHERE match_id = ${req.matchId}`;
      const receipt = async (id: string) =>
        (await call(h, 'GET', `/v1/me/matches/${req.matchId}/rewards`, { token: await token(h, id) })).body.data
          .receipt;
      return { rows, mine: await receipt(me), theirs: await receipt(left) };
    };
    const won = await settle(stayed, 4);
    expect(won.rows).toEqual(
      expect.arrayContaining([
        { user_id: stayed, outcome: 'WIN', rank: 1 },
        { user_id: left, outcome: 'LOSS', rank: 2 },
      ]),
    );
    expect(won.mine.bonus).toMatchObject({ medals: 3, first: true });
    expect(won.theirs.bonus ?? null).toBeNull();
    expect(won.theirs.coins).toBe(0);
    // staying without playing is not enough
    expect((await settle(watched, 2)).mine.bonus ?? null).toBeNull();
  });
});

describe('room invite links (room.inviteTtlMs, KI-CFG-04)', () => {
  it('an invite link stops working at inviteTtlMs while the room code keeps working until the lobby expires', async () => {
    await publishSynthetic(
      h,
      { releaseId: 'r-mp-3', seq: 3, seed: 'r-mp-1', config: { ...TEST_CONFIG_LAYER, room: { inviteTtlMs: 120_000 } } },
      'r-mp-2',
    );
    const t0 = h.clock.now();
    const created = await call(h, 'POST', '/v1/rooms', {
      token: await token(h, uid()),
      body: {
        answerMode: 'MULTIPLE_CHOICE',
        topicIds: [topicId],
        difficulty: 'MIXED',
        questionCount: 10,
        timeLimitMs: 15_000,
        maxPlayers: 4,
      },
    });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    const { code, inviteUrl, inviteExpiresAt, expiresAt } = created.body.data;
    expect(Date.parse(inviteExpiresAt) - t0).toBe(120_000);
    expect(Date.parse(expiresAt) - t0).toBe(600_000); // lobbyTtlMs default
    const inviteToken = new URL(inviteUrl).searchParams.get('t')!;
    const join = async (withToken: boolean) =>
      call(h, 'POST', '/v1/rooms/join', {
        token: await token(h, uid()),
        body: withToken ? { code, inviteToken } : { code },
      });

    h.clock.t = t0 + 60_000;
    expect((await join(true)).status).toBe(200);
    h.clock.t = t0 + 120_000;
    const late = await join(true);
    expect(late.body.error?.code).toBe('FORBIDDEN');
    expect(late.body.error?.details).toMatchObject({ reason: 'INVITE_EXPIRED' });
    expect((await join(false)).status).toBe(200);
    h.clock.t = t0 + 600_000;
    expect((await join(false)).body.error?.code).toBe('ROOM_NOT_FOUND');
  });

  it('a link never outlives its lobby, whatever inviteTtlMs says', async () => {
    const [row] = await h.admin<{ ok: boolean }[]>`
      SELECT bool_and(invite_expires_at <= expires_at) AS ok FROM game.rooms`;
    expect(row!.ok).toBe(true);
  });
});

describe('room code guessing from one network (B11)', () => {
  it('limits joins per network address across many fresh accounts, and other addresses are unaffected', async () => {
    const t = h.clock.now();
    h.clock.t = Math.floor(t / 60_000) * 60_000 + 60_000; // start of a fresh minute window
    const guess = async (ip: string) =>
      call(h, 'POST', '/v1/rooms/join', {
        token: await token(h, uid()),
        body: { code: 'ZZZZZZ' },
        headers: { 'CF-Connecting-IP': ip },
      });
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < ROOM_JOIN_PER_ADDRESS_PER_MIN; i++) codes.push((await guess('203.0.113.7')).body.error?.code);
    expect(codes.every((c) => c !== 'RATE_LIMITED')).toBe(true);
    const over = await guess('203.0.113.7');
    expect(over.body.error?.code).toBe('RATE_LIMITED');
    expect((over.body.error?.details as { retryAfterMs: number }).retryAfterMs).toBeGreaterThan(0);
    expect((await guess('198.51.100.9')).body.error?.code).not.toBe('RATE_LIMITED');
    // the raw address is never stored
    const rows = await h.admin<{ actor: string }[]>`SELECT actor FROM ops.rate_limits WHERE bucket = 'room.join'`;
    expect(rows.some((r) => r.actor.includes('203.0.113.7'))).toBe(false);
    expect(rows.some((r) => /^ip:[0-9a-f]{32}$/.test(r.actor))).toBe(true);
    // the next minute starts over
    h.clock.t += 60_000;
    expect((await guess('203.0.113.7')).body.error?.code).not.toBe('RATE_LIMITED');
  });
});

it('concurrent plan requests agree without recording exposure before opening', async () => {
  const matchId = uid();
  const players = [uid(), uid()];
  const planRequest = (userId: string) =>
    signedCall(
      h,
      'POST',
      '/internal/match-plans',
      { matchId, kind: 'ROOM', answerMode: 'MULTIPLE_CHOICE', userIds: [userId], difficulty: 'EASY', questionCount: 5 },
      SECRETS.serviceSigning,
    );
  const gate = 84654;
  await h.admin.unsafe(`
    CREATE FUNCTION game.test_hold_match_plan_insert() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(${gate});
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER test_hold_match_plan_insert BEFORE INSERT ON game.match_plans
      FOR EACH ROW EXECUTE FUNCTION game.test_hold_match_plan_insert();
  `);
  const requests: ReturnType<typeof planRequest>[] = [];
  try {
    await h.admin.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${gate}::int8)`;
      requests.push(...players.map(planRequest));
      // Both requests must miss the first read and arrive at insertion before either can commit.
      await expect
        .poll(
          async () => {
            const [row] = await h.admin<{ waiting: number }[]>`
            SELECT count(*)::int AS waiting FROM pg_locks
            WHERE locktype = 'advisory' AND objid = ${gate}::oid AND NOT granted
              AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
            return row!.waiting;
          },
          { timeout: 5_000 },
        )
        .toBe(2);
    });
    const [a, b] = await Promise.all(requests);
    expect([a!.status, b!.status]).toEqual([201, 201]);
    expect(a!.body.data).toEqual(b!.body.data);
    expect(await h.admin`SELECT 1 FROM game.question_exposures WHERE context_id = ${matchId}`).toHaveLength(0);
  } finally {
    await Promise.allSettled(requests);
    await h.admin.unsafe(`
      DROP TRIGGER test_hold_match_plan_insert ON game.match_plans;
      DROP FUNCTION game.test_hold_match_plan_insert();
    `);
  }
});
