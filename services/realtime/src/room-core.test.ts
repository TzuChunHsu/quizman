import { DEFAULT_CONFIG, WS_LOCK_BATCH_MS, type ClientMessage, type GameConfig } from '@ka/shared';
import { buildCategoryIndex, seededRng, RANKED_MC_RULES, RANKED_TEXT_RULES, type CategoryBank } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';
import {
  FINALE_INTRO_MS,
  announceNextRoom,
  answer,
  claimEntry,
  createRoomState,
  entryRejected,
  entryReserved,
  disconnect,
  canRenewTicket,
  changeSettings,
  effectiveRules,
  emote,
  envelopeSeq,
  join,
  leave,
  lobbyView,
  nextAlarm,
  planFailed,
  planLoaded,
  RANKED_INTRO_MS,
  RoomError,
  snapshotFor,
  setReady,
  settlementPayload,
  standings,
  start,
  survivalLoaded,
  survivalPass,
  survivalSubmit,
  ticketRevoked,
  tick,
  type MatchPlan,
  type RoomState,
} from './room-core';

const cfg: GameConfig = {
  ...structuredClone(DEFAULT_CONFIG),
  pvp: {
    ...structuredClone(DEFAULT_CONFIG.pvp),
    mc: { ...structuredClone(RANKED_MC_RULES), questionCount: 10 },
    text: { ...structuredClone(RANKED_TEXT_RULES), questionCount: 10 },
  },
};
delete cfg.ranked.scoringVersion;
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const MATCH = '00000000-0000-4000-8000-0000000000ff';

function plan(n = 10, mode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY' = 'MULTIPLE_CHOICE'): MatchPlan {
  return {
    matchId: MATCH,
    releaseId: 'r1',
    limitMs: 15_000,
    rules: cfg.pvp.mc,
    textLimits: { maxScalars: 64, maxBytes: 256 },
    questions: Array.from({ length: n }, (_, i) => ({
      index: i,
      public: { questionId: `q${i}`, answerMode: mode, options: [{ id: 'a' }, { id: 'b' }] },
      key: {
        answerMode: mode,
        correctOptionId: mode === 'MULTIPLE_CHOICE' ? 'a' : null,
        optionIds: ['a', 'b', 'c', 'd'],
        canonical: mode === 'TEXT_ENTRY' ? '台北' : null,
        aliases: [],
        negatives: [],
        profile: mode === 'TEXT_ENTRY' ? 'default-v1' : null,
      },
    })),
  };
}

const ans = (i: number, optionId: string): Extract<ClientMessage, { type: 'ANSWER' }> => ({
  v: 1,
  type: 'ANSWER',
  requestId: `req-${i}-${optionId}-xx`,
  payload: { questionIndex: i, answerMode: 'MULTIPLE_CHOICE', optionId },
});

function ranked(now = 0): RoomState {
  const s = createRoomState({
    roomId: 'room1',
    code: null,
    kind: 'RANKED',
    hostId: null,
    settings: {
      answerMode: 'MULTIPLE_CHOICE',
      topicIds: [],
      difficulty: 'MIXED',
      questionCount: 10,
      timeLimitMs: 15_000,
      maxPlayers: 2,
      comboClimax: true,
      speedEnabled: true,
      pressureTrial: false,
    },
    releaseId: 'r1',
    configHash: 'h',
    seasonId: 's1',
    expected: [A, B],
    matchId: MATCH,
    now,
    cfg,
  });
  let st = join(cfg, s, { userId: A, nickname: 'A' }, now).state;
  const r = join(cfg, st, { userId: B, nickname: 'B' }, now);
  expect(r.effects).toContainEqual({ kind: 'REQUEST_PLAN', matchId: MATCH, userIds: [A, B] });
  st = planLoaded(cfg, r.state, plan(), now).state;
  return st;
}

describe('ranked match flow', () => {
  it('ranks the player who stayed first when the leader walks out', () => {
    let s = tick(cfg, ranked(0), RANKED_INTRO_MS).state;
    s = answer(cfg, s, A, ans(0, 'a'), RANKED_INTRO_MS + 500).state;
    s = answer(cfg, s, B, ans(0, 'b'), RANKED_INTRO_MS + 600).state;
    s = leave(cfg, s, A, RANKED_INTRO_MS + 800).state;
    const st = standings(s);
    expect(st.map((x) => [x.userId, x.rank, x.abandoned])).toEqual([
      [B, 1, false],
      [A, 2, true],
    ]);
    expect(st[1]!.total).toBeGreaterThan(st[0]!.total);
  });

  it('plays 10 questions, scores server-side, answers hidden until reveal, ties are draws', () => {
    let s = ranked(0);
    let now = RANKED_INTRO_MS;
    s = tick(cfg, s, now).state;
    expect(s.phase).toBe('QUESTION');
    for (let i = 0; i < 10; i++) {
      now += 1000;
      const r1 = answer(cfg, s, A, ans(i, 'a'), now);
      // lock notification carries no answer content
      expect(JSON.stringify(r1.out.filter((o) => o.to === 'all'))).not.toMatch(/optionId|correct/);
      s = r1.state;
      const r2 = answer(cfg, s, B, ans(i, i < 5 ? 'a' : 'b'), now);
      expect(r2.state.phase).toBe('REVEAL');
      expect(r2.out.some((o) => o.type === 'REVEAL')).toBe(true);
      s = r2.state;
      // the call for the last question gets its own second, outside every clock
      expect(s.phaseEndsAt).toBe(now + cfg.room.revealMs + (i === 8 ? FINALE_INTRO_MS : 0));
      now = s.phaseEndsAt;
      const t = tick(cfg, s, now);
      s = t.state;
      if (i === 9) {
        expect(s.phase).toBe('FINISHED');
        expect(t.effects).toContainEqual({ kind: 'SETTLE', matchId: MATCH });
      }
    }
    const st = standings(s);
    expect(st[0]!.userId).toBe(A);
    expect(st[0]!.total).toBeGreaterThan(st[1]!.total);
    const sp = settlementPayload(s);
    expect(sp).toMatchObject({ kind: 'RANKED', status: 'COMPLETED', questionCount: 10, seasonId: 's1' });
    expect(sp.players.find((p) => p.userId === A)).toMatchObject({ correct: 10, accuracyPct: 100, fastPct: 100 });
    expect(sp.players.find((p) => p.userId === B)).toMatchObject({ correct: 5, accuracyPct: 50, fastPct: 100 });
    expect(snapshotFor(s, A).result).toMatchObject({ status: 'COMPLETED', standings: st });
  });

  it('resumes with public speed thresholds and shows awarded bonuses and broken streaks only at reveal', () => {
    let s = tick(cfg, ranked(), RANKED_INTRO_MS).state;
    for (let i = 0; i < 4; i++) {
      const first = answer(cfg, s, A, ans(i, 'a'), s.qOpenedAt + 1000);
      expect(snapshotFor(first.state, A).myAnswer).toEqual({ locked: true, optionId: 'a' });
      const during = snapshotFor(first.state, B);
      expect(during.myStreak).toBe(i);
      expect(during.question).toMatchObject({
        questionIndex: i,
        opensAt: s.qOpenedAt,
        deadlineAt: s.qDeadline,
        limitMs: s.rules!.answerTimeMs,
      });
      expect(during.myAnswer).toEqual({ locked: false });
      // the bar's colours cover finished questions only, so a lock never tells right from wrong early
      expect(snapshotFor(first.state, A).myMarks).toEqual(Array(i).fill(true));
      expect(during).toMatchObject({ rules: { speedEnabled: true, speedThresholdsMs: [3000, 7000] }, reveal: null });
      expect(JSON.stringify(first.out.filter((o) => o.to === 'all'))).not.toMatch(/optionId|speedBonus|previousStreak/);
      const last = answer(cfg, first.state, B, ans(i, i < 3 ? 'a' : 'b'), s.qOpenedAt + 4000);
      const reveal = last.out.find((o) => o.type === 'REVEAL')?.payload;
      expect(reveal).toMatchObject({
        results: [
          { userId: A, optionId: 'a', points: last.state.players[A]!.answers[i]!.points, speedBonus: 200 },
          i < 3
            ? { userId: B, optionId: 'a', points: last.state.players[B]!.answers[i]!.points, speedBonus: 100 }
            : { userId: B, optionId: 'b', points: 0, previousStreak: 3 },
        ],
      });
      expect(snapshotFor(last.state, A).reveal).toEqual(reveal);
      expect(snapshotFor(last.state, B).myMarks).toEqual([0, 1, 2, 3].slice(0, i + 1).map((n) => n < 3));
      expect(snapshotFor(last.state, A).reveal?.results[0]?.comboBonus ?? 0).toBe(i >= 2 ? 200 : 0);
      s = tick(cfg, last.state, last.state.phaseEndsAt).state;
    }
  });

  it('duplicate answers keep the first; late answers are rejected; timeouts score 0', () => {
    let s = tick(cfg, ranked(0), RANKED_INTRO_MS).state;
    const t0 = s.qOpenedAt;
    expect(() => answer(cfg, s, A, ans(0, 'a'), t0 - 1)).toThrow(RoomError);
    s = answer(cfg, s, A, ans(0, 'b'), t0 + 500).state;
    const dup = answer(cfg, s, A, ans(0, 'a'), t0 + 600);
    expect(dup.state.players[A]!.answers[0]!.optionId).toBe('b');
    expect(() => answer(cfg, s, B, ans(0, 'a'), s.qDeadline + 1)).toThrow(RoomError);
    s = tick(cfg, s, s.qDeadline).state;
    expect(s.phase).toBe('REVEAL');
    expect(s.players[B]!.answers[0]!.kind).toBe('TIMEOUT');
    expect(s.players[B]!.total).toBe(0);
  });

  it('equal totals share rank 1 (draw)', () => {
    let s = tick(cfg, ranked(0), RANKED_INTRO_MS).state;
    const t0 = s.qOpenedAt;
    s = answer(cfg, s, A, ans(0, 'a'), t0 + 1000).state;
    s = answer(cfg, s, B, ans(0, 'a'), t0 + 1000).state;
    expect(standings(s).map((x) => x.rank)).toEqual([1, 1]);
  });

  it('a player who leaves mid-match forfeits and the match completes', () => {
    let s = tick(cfg, ranked(0), RANKED_INTRO_MS).state;
    const r = leave(cfg, s, B, s.qOpenedAt + 100);
    s = r.state;
    expect(s.phase).toBe('FINISHED');
    expect(settlementPayload(s).players.find((p) => p.userId === B)!.abandoned).toBe(true);
  });

  it('disconnect beyond the grace period counts as abandonment', () => {
    let s = tick(cfg, ranked(0), RANKED_INTRO_MS).state;
    s = disconnect(s, B, s.qOpenedAt).state;
    expect(nextAlarm(cfg, s)).toBe(Math.min(s.qDeadline, s.qOpenedAt + cfg.room.reconnectGraceMs));
    // reconnect within grace: fine
    const back = join(cfg, s, { userId: B, nickname: 'B' }, s.qOpenedAt + 1000).state;
    expect(back.players[B]!.connected).toBe(true);
    // never reconnects: abandoned after grace
    let t = s;
    let now = s.qOpenedAt;
    while (t.phase !== 'FINISHED' && now < s.qOpenedAt + 120_000) {
      now = nextAlarm(cfg, t) ?? now + 1000;
      t = tick(cfg, t, now).state;
    }
    expect(t.phase).toBe('FINISHED');
    expect(t.players[B]!.abandoned).toBe(true);
  });

  it('no-show within the accept window → NO_CONTEST without settlement of ratings', () => {
    const s0 = createRoomState({
      roomId: 'r',
      code: null,
      kind: 'RANKED',
      hostId: null,
      settings: ranked().settings,
      releaseId: 'r1',
      configHash: 'h',
      seasonId: 's1',
      expected: [A, B],
      matchId: MATCH,
      now: 0,
      cfg,
    });
    const s1 = join(cfg, s0, { userId: A, nickname: 'A' }, 0).state;
    const r = tick(cfg, s1, cfg.matchmaking.acceptWindowMs);
    expect(r.state.endStatus).toBe('NO_CONTEST');
    expect(r.effects.some((e) => e.kind === 'SETTLE')).toBe(false); // no plan was drawn → nothing to settle
  });

  it('binds ranked tickets to the lock used in the handoff', () => {
    const s = ranked();
    s.expectedLocks = { [A]: 'match-lock-a', [B]: 'match-lock-b' };
    s.players[A]!.lockId = 'match-lock-a';
    expect(() => join(cfg, s, { userId: A, nickname: 'A', lockId: 'other-lock' }, 1)).toThrow(RoomError);
    expect(join(cfg, s, { userId: A, nickname: 'A', lockId: 'match-lock-a' }, 1).state.players[A]!.connected).toBe(
      true,
    );
  });

  it('keeps the original reconnect cutoff when a close and error both arrive', () => {
    const s = ranked();
    const lost = disconnect(s, B, 1).state;
    const repeated = disconnect(lost, B, 2);
    expect(repeated.state.players[B]!.disconnectedAt).toBe(1);
    expect(repeated.effects).toEqual([]);
    expect(() => join(cfg, lost, { userId: B, nickname: 'B' }, 1 + cfg.room.reconnectGraceMs)).toThrow(RoomError);
  });
});

describe('friend room', () => {
  const settings = {
    answerMode: 'MULTIPLE_CHOICE' as const,
    topicIds: ['t'],
    difficulty: 'MIXED',
    questionCount: 10,
    timeLimitMs: 15_000,
    maxPlayers: 3,
    comboClimax: false,
    speedEnabled: true,
    pressureTrial: false,
  };
  const room = () =>
    createRoomState({
      roomId: 'r',
      code: 'ABCDEF',
      kind: 'ROOM',
      hostId: A,
      settings,
      releaseId: 'r1',
      configHash: 'h',
      now: 0,
      cfg,
    });

  it('host-only start, all ready, capacity enforced, emote cooldown & cap', () => {
    let s = join(cfg, room(), { userId: A, nickname: 'A' }, 0).state;
    s = join(cfg, s, { userId: B, nickname: 'B' }, 0).state;
    expect(() => start(cfg, s, B, MATCH)).toThrow(/host/);
    expect(() => start(cfg, s, A, MATCH)).toThrow(/ready/);
    s = setReady(s, B, true).state;
    s = join(cfg, s, { userId: C, nickname: 'C' }, 0).state;
    expect(() => join(cfg, s, { userId: 'x', nickname: 'X' }, 0)).toThrow(/full/);
    s = emote(cfg, s, A, cfg.emotes.defaultIds[0]!, 1000).state;
    expect(() => emote(cfg, s, A, cfg.emotes.defaultIds[0]!, 1500)).toThrow(/cooldown/);
    s = setReady(s, C, true).state;
    const r = start(cfg, s, A, MATCH);
    expect(r.effects.map((e) => e.kind)).toEqual(['ROOM_STATUS', 'REQUEST_PLAN']);
    const loaded = planLoaded(cfg, r.state, plan(), 0);
    expect(loaded.effects).toContainEqual({
      kind: 'LOCKS',
      changes: [A, B, C].map((userId) => ({
        userId,
        lockId: null,
        refId: 'r',
        to: 'IN_MATCH',
        reason: 'match started',
        matchId: MATCH,
      })),
    });
    const p = loaded.state;
    expect(p.rules!.climaxTenths).toEqual([]); // combo/climax disabled by host
    expect(() => emote(cfg, tick(cfg, p, cfg.room.countdownMs).state, A, cfg.emotes.defaultIds[0]!, 99_999)).toThrow(
      /not allowed/,
    );
  });

  it('host leaving the lobby transfers host; last player leaving closes the room', () => {
    let s = join(cfg, room(), { userId: A, nickname: 'A' }, 0).state;
    s = join(cfg, s, { userId: B, nickname: 'B' }, 0).state;
    s = leave(cfg, s, A, 10).state;
    expect(s.hostId).toBe(B);
    const r = leave(cfg, s, B, 20);
    expect(r.state.phase).toBe('FINISHED');
    expect(r.effects).toContainEqual({ kind: 'ROOM_STATUS', status: 'CLOSED' });
  });

  it('lobby expires after lobbyTtlMs', () => {
    const s = join(cfg, room(), { userId: A, nickname: 'A' }, 0).state;
    expect(tick(cfg, s, cfg.room.lobbyTtlMs).state.phase).toBe('FINISHED');
  });

  it('keeps a disconnected friend in the lobby reservation until the plan activates', () => {
    let s = join(cfg, room(), { userId: A, nickname: 'A', lockId: 'host-lock' }, 0).state;
    s = join(cfg, s, { userId: B, nickname: 'B', lockId: 'guest-lock' }, 0).state;
    s = start(cfg, setReady(s, B, true).state, A, MATCH, 1).state;
    const lost = disconnect(s, B, 2);
    expect(lost.effects).toEqual([]);
    expect(join(cfg, lost.state, { userId: B, nickname: 'B', lockId: 'guest-lock' }, 3).effects).toEqual([]);
    const loaded = planLoaded(cfg, lost.state, plan(), 3);
    const changes = loaded.effects.flatMap((e) => (e.kind === 'LOCKS' ? e.changes : []));
    expect(changes.filter((effect) => effect.userId === B).map((effect) => effect.to)).toEqual([
      'IN_MATCH',
      'DISCONNECTED',
    ]);
    const cancelled = leave(cfg, s, B, 2);
    expect(cancelled.effects.flatMap((e) => (e.kind === 'LOCKS' ? e.changes.map((effect) => effect.to) : []))).toEqual([
      'CANCELLED',
      'CANCELLED',
    ]);
  });

  it('cancels and revokes a reservation that leaves before connecting', () => {
    const r = leave(cfg, room(), B, 10, 'pre-connection-lock');
    expect(ticketRevoked(r.state, B, 9, 'pre-connection-lock')).toBe(true);
    expect(r.effects).toContainEqual({
      kind: 'LOCKS',
      changes: [
        {
          userId: B,
          lockId: 'pre-connection-lock',
          refId: 'r',
          to: 'CANCELLED',
          reason: 'left before connecting',
        },
      ],
    });
  });

  it('text answers: empty input is not a submission', () => {
    let s = join(
      cfg,
      createRoomState({
        roomId: 'r',
        code: 'ABCDEF',
        kind: 'ROOM',
        hostId: A,
        settings: { ...settings, answerMode: 'TEXT_ENTRY', timeLimitMs: 25_000 },
        releaseId: 'r1',
        configHash: 'h',
        now: 0,
        cfg,
      }),
      { userId: A, nickname: 'A' },
      0,
    ).state;
    s = setReady(join(cfg, s, { userId: B, nickname: 'B' }, 0).state, B, true).state;
    s = planLoaded(cfg, start(cfg, s, A, MATCH).state, plan(10, 'TEXT_ENTRY'), 0).state;
    s = tick(cfg, s, cfg.room.countdownMs).state;
    const msg = (text: string): Extract<ClientMessage, { type: 'ANSWER' }> => ({
      v: 1,
      type: 'ANSWER',
      requestId: 'req-text-xxxx',
      payload: { questionIndex: 0, answerMode: 'TEXT_ENTRY', action: 'SUBMIT', answerText: text },
    });
    expect(() => answer(cfg, s, A, msg('   '), s.qOpenedAt + 10)).toThrow(/empty/);
    s = answer(cfg, s, A, msg(' 臺北 '), s.qOpenedAt + 2000).state;
    expect(s.players[A]!.answers[0]!.correct).toBe(true);
  });

  it('revokes the lock that left and allows a new reservation to rejoin immediately', () => {
    let s = join(cfg, room(), { userId: A, nickname: 'A' }, 0).state;
    s = join(cfg, s, { userId: B, nickname: 'B', lockId: 'old-lock' }, 0).state;
    s = leave(cfg, s, B, 1).state;
    expect(ticketRevoked(s, B, 2, 'old-lock')).toBe(true);
    expect(ticketRevoked(s, B, 2, 'new-lock')).toBe(false);
    s = join(cfg, s, { userId: B, nickname: 'B', lockId: 'new-lock' }, 2).state;
    expect(leave(cfg, s, B, 3, 'old-lock').state.players[B]!.connected).toBe(true);
    expect(ticketRevoked(s, B, 4, 'old-lock')).toBe(true);
  });
});

describe('envelope sequence numbers', () => {
  it('ordered broadcasts consume a seq; PONG, ERROR and SNAPSHOT replies carry the current one', () => {
    const s = { seq: 4 };
    expect(envelopeSeq(s, 'LOBBY')).toBe(5);
    expect(envelopeSeq(s, 'PONG')).toBe(5);
    expect(envelopeSeq(s, 'ERROR')).toBe(5);
    expect(envelopeSeq(s, 'SNAPSHOT')).toBe(5);
    expect(s.seq).toBe(5); // replies are never saved, so they must not move the persisted counter
    expect(envelopeSeq(s, 'QUESTION')).toBe(6);
    expect(envelopeSeq(null, 'PONG')).toBe(0); // no state loaded (room gone): no crash
  });
});

describe('reconnect tickets', () => {
  it('renew only for current players or expected ranked participants, never after the room closes', () => {
    const s0 = createRoomState({
      roomId: 'r',
      code: null,
      kind: 'RANKED',
      hostId: null,
      settings: ranked().settings,
      releaseId: 'r1',
      configHash: 'h',
      seasonId: 's1',
      expected: [A, B],
      matchId: MATCH,
      now: 0,
      cfg,
    });
    expect(canRenewTicket(s0, B)).toBe(true); // expected but not yet connected
    expect(canRenewTicket(s0, C)).toBe(false);
    const s1 = join(cfg, s0, { userId: A, nickname: 'A' }, 0).state;
    expect(canRenewTicket(s1, A)).toBe(true);
    const closed = tick(cfg, s1, cfg.matchmaking.acceptWindowMs).state; // no-show → NO_CONTEST, room finished
    expect(canRenewTicket(closed, A)).toBe(false);
  });
});

describe('v1.5 friend-room rules (§19.2, KI-RULE-01)', () => {
  const pcfg: GameConfig = structuredClone(DEFAULT_CONFIG);
  pcfg.room.pressure = { ...pcfg.room.pressure, enabled: true };

  function textRoom(o: { timeLimitMs?: number; players?: string[]; pressureTrial?: boolean; c?: GameConfig } = {}) {
    const c = o.c ?? pcfg;
    const players = o.players ?? [A, B];
    let s = join(
      c,
      createRoomState({
        roomId: 'r',
        code: 'ABCDEF',
        kind: 'ROOM',
        hostId: A,
        settings: {
          answerMode: 'TEXT_ENTRY',
          topicIds: ['t'],
          difficulty: 'MIXED',
          questionCount: 10,
          timeLimitMs: o.timeLimitMs ?? 20_000,
          maxPlayers: 12,
          comboClimax: false,
          speedEnabled: true,
          pressureTrial: o.pressureTrial ?? true,
        },
        releaseId: 'r1',
        configHash: 'h',
        now: 0,
        cfg: c,
      }),
      { userId: A, nickname: 'A' },
      0,
    ).state;
    for (const id of players.slice(1))
      s = setReady(join(c, s, { userId: id, nickname: id.slice(-1) }, 0).state, id, true).state;
    s = planLoaded(c, start(c, s, A, MATCH).state, plan(10, 'TEXT_ENTRY'), 0).state;
    return tick(c, s, c.room.countdownMs).state;
  }
  const submit = (text: string, action: 'SUBMIT' | 'PASS' = 'SUBMIT'): Extract<ClientMessage, { type: 'ANSWER' }> => ({
    v: 1,
    type: 'ANSWER',
    requestId: `req-${action}-${text}-xx`,
    payload: {
      questionIndex: 0,
      answerMode: 'TEXT_ENTRY',
      action,
      ...(action === 'SUBMIT' ? { answerText: text } : {}),
    },
  });
  const revisions = (out: { type: string }[]) => out.filter((o) => o.type === 'DEADLINE_REVISION');

  it('TEXT rooms put the speed buckets at 32% / 64% of the chosen time', () => {
    expect(textRoom({ timeLimitMs: 25_000 }).rules!.speedThresholdsMs).toEqual([8_000, 16_000]);
    expect(textRoom({ timeLimitMs: 20_000 }).rules!.speedThresholdsMs).toEqual([6_400, 12_800]);
    expect(textRoom({ timeLimitMs: 40_000 }).rules!.speedThresholdsMs).toEqual([12_800, 25_600]);
    // ranked TEXT keeps 8 s / 16 s of 20 s
    expect(effectiveRules(cfg, ranked(0)).speedThresholdsMs).toEqual(cfg.pvp.mc.speedThresholdsMs);
  });

  it('a submission at 3 s cuts a 20 s question to 12 s; at 14 s the original 20 s stays', () => {
    let s = textRoom();
    const t0 = s.qOpenedAt;
    const early = answer(pcfg, s, A, submit('台北'), t0 + 3_000);
    expect(revisions(early.out)).toEqual([
      { to: 'all', type: 'DEADLINE_REVISION', payload: { questionIndex: 0, deadlineAt: t0 + 12_000 } },
    ]);
    expect(early.state.qDeadline).toBe(t0 + 12_000);
    s = textRoom();
    const late = answer(pcfg, s, A, submit('台北'), s.qOpenedAt + 14_000);
    expect(revisions(late.out)).toEqual([]);
    expect(late.state.qDeadline).toBe(s.qOpenedAt + 20_000);
  });

  it('a wrong answer cuts the time too, so the cut never tells the other player it was right', () => {
    const s = textRoom();
    const r = answer(pcfg, s, A, submit('高雄'), s.qOpenedAt + 3_000);
    expect(r.state.players[A]!.answers[0]!.correct).toBe(false);
    expect(r.state.qDeadline).toBe(s.qOpenedAt + 12_000);
  });

  it('PASS never cuts the time', () => {
    const s = textRoom();
    const r = answer(pcfg, s, A, submit('', 'PASS'), s.qOpenedAt + 3_000);
    expect(revisions(r.out)).toEqual([]);
    expect(r.state.qDeadline).toBe(s.qOpenedAt + 20_000);
  });

  it('the cut keeps the original speed buckets', () => {
    let s = textRoom();
    const t0 = s.qOpenedAt;
    s = answer(pcfg, s, A, submit('台北'), t0 + 3_000).state;
    const r = answer(pcfg, s, B, submit('台北'), t0 + 11_000);
    // 11 s < 12.8 s (64 % of the original 20 s) → second bucket, as without the cut
    expect(r.state.players[B]!.answers[0]!.points).toBe(1000 + pcfg.pvp.text.speedBonuses[1]!);
  });

  it('only 1v1 rooms that chose the trial, and only when the ruleset enables it', () => {
    const three = textRoom({ players: [A, B, C] });
    expect(revisions(answer(pcfg, three, A, submit('台北'), three.qOpenedAt + 3_000).out)).toEqual([]);
    const notChosen = textRoom({ pressureTrial: false });
    expect(revisions(answer(pcfg, notChosen, A, submit('台北'), notChosen.qOpenedAt + 3_000).out)).toEqual([]);
    const off = textRoom({ c: cfg });
    expect(revisions(answer(cfg, off, A, submit('台北'), off.qOpenedAt + 3_000).out)).toEqual([]);
  });

  it('a submission after the cut deadline is refused', () => {
    let s = textRoom();
    const t0 = s.qOpenedAt;
    s = answer(pcfg, s, A, submit('台北'), t0 + 3_000).state;
    expect(() => answer(pcfg, s, B, submit('台北'), t0 + 12_001)).toThrow(RoomError);
    s = tick(pcfg, s, t0 + 12_000).state;
    expect(s.phase).toBe('REVEAL');
    expect(s.players[B]!.answers[0]!.kind).toBe('TIMEOUT');
  });
});

describe('lock marks (T04-10: 1v1 at once, larger rooms in short batches)', () => {
  const D = '00000000-0000-4000-8000-00000000000d';
  function mcRoom(players: string[]) {
    let s = join(
      cfg,
      createRoomState({
        roomId: 'r',
        code: 'ABCDEF',
        kind: 'ROOM',
        hostId: A,
        settings: {
          answerMode: 'MULTIPLE_CHOICE',
          topicIds: ['t'],
          difficulty: 'MIXED',
          questionCount: 10,
          timeLimitMs: 15_000,
          maxPlayers: 12,
          comboClimax: false,
          speedEnabled: true,
          pressureTrial: false,
        },
        releaseId: 'r1',
        configHash: 'h',
        now: 0,
        cfg,
      }),
      { userId: A, nickname: 'A' },
      0,
    ).state;
    for (const id of players.slice(1))
      s = setReady(join(cfg, s, { userId: id, nickname: id.slice(-1) }, 0).state, id, true).state;
    s = planLoaded(cfg, start(cfg, s, A, MATCH).state, plan(), 0).state;
    return tick(cfg, s, cfg.room.countdownMs).state;
  }
  const locks = (out: { type: string; payload: unknown }[]) =>
    out.filter((o) => o.type === 'PLAYER_LOCKED').map((o) => o.payload);

  it('a 1v1 room shows the opponent at once', () => {
    const s = mcRoom([A, B]);
    const r = answer(cfg, s, A, ans(0, 'a'), s.qOpenedAt + 1000);
    expect(locks(r.out)).toEqual([{ questionIndex: 0, userIds: [A] }]);
    expect(r.state.lockFlushAt).toBeUndefined();
  });

  it('a larger room sends the locks of one window as one message, without moving the deadline', () => {
    const s0 = mcRoom([A, B, C, D]);
    const t0 = s0.qOpenedAt + 1000;
    const r1 = answer(cfg, s0, A, ans(0, 'a'), t0);
    expect(locks(r1.out)).toEqual([]);
    expect(r1.out).toContainEqual(expect.objectContaining({ to: A, type: 'ANSWER_ACK' }));
    expect(nextAlarm(cfg, r1.state)).toBe(t0 + WS_LOCK_BATCH_MS);
    const r2 = answer(cfg, r1.state, B, ans(0, 'b'), t0 + 50);
    expect(locks(r2.out)).toEqual([]);
    expect(nextAlarm(cfg, r2.state)).toBe(t0 + WS_LOCK_BATCH_MS); // the window does not slide
    expect(tick(cfg, r2.state, t0 + WS_LOCK_BATCH_MS - 1).out).toEqual([]);
    const f = tick(cfg, r2.state, t0 + WS_LOCK_BATCH_MS);
    expect(locks(f.out)).toEqual([{ questionIndex: 0, userIds: [A, B] }]);
    expect(JSON.stringify(f.out)).not.toMatch(/optionId|correct|elapsed/);
    expect(f.state.qDeadline).toBe(s0.qDeadline);
    expect(f.state.phase).toBe('QUESTION');
    expect(nextAlarm(cfg, f.state)).toBe(s0.qDeadline);
    // the next lock opens a new window
    const r3 = answer(cfg, f.state, C, ans(0, 'a'), t0 + 400);
    expect(nextAlarm(cfg, r3.state)).toBe(t0 + 400 + WS_LOCK_BATCH_MS);
  });

  it('waiting locks go out before the reveal, and a reconnect sees every lock', () => {
    const s0 = mcRoom([A, B, C]);
    const t0 = s0.qOpenedAt + 1000;
    const r1 = answer(cfg, s0, A, ans(0, 'a'), t0);
    const r2 = answer(cfg, r1.state, B, ans(0, 'a'), t0 + 10);
    expect(snapshotFor(r2.state, C).lockedUserIds).toEqual([A, B]);
    const r3 = answer(cfg, r2.state, C, ans(0, 'b'), t0 + 20);
    const types = r3.out.filter((o) => o.to === 'all').map((o) => o.type);
    expect(types).toEqual(['PLAYER_LOCKED', 'REVEAL']);
    expect(locks(r3.out)).toEqual([{ questionIndex: 0, userIds: [A, B, C] }]);
    expect(r3.state.pendingLocks).toBeUndefined();
    expect(snapshotFor(r3.state, C).lockedUserIds).toEqual([]);
  });

  it('a deadline with locks still waiting sends them, then the reveal', () => {
    const s0 = mcRoom([A, B, C]);
    const r1 = answer(cfg, s0, A, ans(0, 'a'), s0.qDeadline - 10);
    const t = tick(cfg, r1.state, s0.qDeadline);
    expect(t.out.filter((o) => o.to === 'all').map((o) => o.type)).toEqual(['PLAYER_LOCKED', 'REVEAL']);
  });
});

describe('friend room shared entry (Owner policy P3)', () => {
  const entryCfg: GameConfig = structuredClone(DEFAULT_CONFIG);
  entryCfg.flags.roomSharedEntry = true;
  const Q = '00000000-0000-4000-8000-0000000000e1';
  const R1 = '00000000-0000-4000-8000-0000000000f1';
  const R2 = '00000000-0000-4000-8000-0000000000f2';
  const lobby = (c: GameConfig = entryCfg) => {
    let s = createRoomState({
      roomId: 'r',
      code: 'ABCDEF',
      kind: 'ROOM',
      hostId: A,
      settings: {
        answerMode: 'MULTIPLE_CHOICE',
        topicIds: ['t'],
        difficulty: 'MIXED',
        questionCount: 10,
        timeLimitMs: 15_000,
        maxPlayers: 3,
        comboClimax: false,
        speedEnabled: true,
        pressureTrial: false,
      },
      releaseId: 'r1',
      configHash: 'h',
      now: 0,
      cfg: c,
    });
    s = join(c, s, { userId: A, nickname: 'A' }, 0).state;
    s = join(c, s, { userId: B, nickname: 'B' }, 0).state;
    return setReady(s, B, true).state;
  };

  it('is absent when the flag is off, so rooms start as before', () => {
    const s = lobby(cfg);
    expect(s.entry).toBeUndefined();
    expect(() => claimEntry(s, A, Q, R1)).toThrow(/no shared entry/);
    expect(start(cfg, s, A, MATCH).state.phase).toBe('WAITING');
  });

  it('needs one consenting payer before start; the charge stays once the match starts', () => {
    let s = lobby();
    expect(s.entry).toMatchObject({ required: true, status: 'OPEN', cost: entryCfg.credits.entryCost.TOPIC });
    expect(() => start(entryCfg, s, A, MATCH)).toThrow(RoomError);
    const claim = claimEntry(s, B, Q, R1); // a guest may cover it; the host is never charged automatically
    expect(claim.effects).toEqual([{ kind: 'ENTRY_RESERVE', userId: B, quoteId: Q, reservationId: R1 }]);
    s = claim.state;
    expect(() => claimEntry(s, A, Q, R2)).toThrow(/already covered/);
    expect(() => start(entryCfg, s, A, MATCH)).toThrow(/cover the room entry/); // still CLAIMING
    expect(entryReserved(s, R2).state).toBe(s); // unknown reservation: ignored
    s = entryReserved(s, R1).state;
    expect(s.entry!.status).toBe('HELD');
    expect(snapshotFor(s, A)).toBeDefined();
    const started = start(entryCfg, s, A, MATCH);
    expect(started.effects.some((e) => e.kind === 'ENTRY_RELEASE')).toBe(false);
    const loaded = planLoaded(entryCfg, started.state, plan(), 0);
    expect(loaded.state.entry!.status).toBe('COMMITTED');
    // leaving a started match forfeits but never refunds the room entry
    expect(leave(entryCfg, loaded.state, B, 10).effects.some((e) => e.kind === 'ENTRY_RELEASE')).toBe(false);
  });

  it('回到房間: only the host of an ended friend room points everyone to the next room', () => {
    const open = lobby();
    expect(() => announceNextRoom(open, A, 'ABC234')).toThrow(/still running/);
    const ended: RoomState = { ...open, phase: 'FINISHED' };
    expect(() => announceNextRoom(ended, B, 'ABC234')).toThrow(/only the host/);
    expect(() => announceNextRoom({ ...ended, kind: 'RANKED' }, A, 'ABC234')).toThrow(RoomError);
    const resumed = announceNextRoom({ ...ended, code: 'ABC234' }, A, 'ABC234', 'new-id');
    expect(snapshotFor(resumed.state, B)).toMatchObject({ nextCode: 'ABC234', nextRoomId: 'new-id' });
    expect(() => announceNextRoom({ ...ended, code: 'ABC234' }, A, 'XYZ234', 'new-id')).toThrow(RoomError);
    const told = announceNextRoom(ended, A, 'ABC234');
    expect(told.out).toEqual([{ to: 'all', type: 'ROOM_NEXT', payload: { code: 'ABC234' } }]);
    expect(snapshotFor(told.state, B)).toMatchObject({ nextCode: 'ABC234' });
  });

  it('a refused reservation reopens the entry and tells only the claimant', () => {
    const s = claimEntry(lobby(), A, Q, R1).state;
    const r = entryRejected(s, R1, 'INSUFFICIENT_PLAY_CREDIT', 'not enough');
    expect(r.state.entry).toMatchObject({ status: 'OPEN', payerId: null, reservationId: null, round: 1 });
    expect(r.out[0]).toMatchObject({ to: A, type: 'ERROR', payload: { code: 'INSUFFICIENT_PLAY_CREDIT' } });
    expect(r.effects).toEqual([]);
    expect(entryRejected(r.state, R1, 'X', 'late').state).toBe(r.state);
  });

  it('refunds when the payer leaves, the start fails or the room closes before the match starts', () => {
    const held = entryReserved(claimEntry(lobby(), B, Q, R1).state, R1).state;
    const left = leave(entryCfg, held, B, 10);
    expect(left.effects).toContainEqual({ kind: 'ENTRY_RELEASE', userId: B, reservationId: R1, reason: 'PAYER_LEFT' });
    expect(left.state.entry).toMatchObject({ status: 'OPEN', payerId: null });

    const failed = planFailed(start(entryCfg, held, A, MATCH).state, 'no questions', 5);
    expect(failed.state.phase).toBe('LOBBY');
    expect(failed.effects).toContainEqual({
      kind: 'ENTRY_RELEASE',
      userId: B,
      reservationId: R1,
      reason: 'START_FAILED',
    });
    expect(() => start(entryCfg, failed.state, A, MATCH)).toThrow(/cover the room entry/); // a new payer is needed

    const expired = tick(entryCfg, held, entryCfg.room.lobbyTtlMs);
    expect(expired.state.phase).toBe('FINISHED');
    expect(expired.effects).toContainEqual({
      kind: 'ENTRY_RELEASE',
      userId: B,
      reservationId: R1,
      reason: 'ROOM_EXPIRED',
    });

    // a claim still in flight is released too (the API answers NOT_CHARGED if the reservation never landed)
    const claiming = claimEntry(lobby(), A, Q, R2).state;
    const closed = leave(entryCfg, leave(entryCfg, claiming, B, 1).state, A, 2);
    expect(closed.state.phase).toBe('FINISHED');
    expect(closed.effects.filter((e) => e.kind === 'ENTRY_RELEASE')).toEqual([
      { kind: 'ENTRY_RELEASE', userId: A, reservationId: R2, reason: 'PAYER_LEFT' },
    ]);
    expect(entryReserved(closed.state, R2).state).toBe(closed.state); // late success after release: ignored
  });

  it('refunds when a payer disconnects past the lobby grace, and when the match never starts', () => {
    const held = entryReserved(claimEntry(lobby(), B, Q, R1).state, R1).state;
    const gone = disconnect(held, B, 100).state;
    const r = tick(entryCfg, gone, 100 + entryCfg.room.reconnectGraceMs);
    expect(r.effects).toContainEqual({ kind: 'ENTRY_RELEASE', userId: B, reservationId: R1, reason: 'PAYER_LEFT' });

    const waiting = start(entryCfg, held, A, MATCH).state;
    const abandoned = leave(entryCfg, waiting, B, 50);
    expect(abandoned.state.endStatus).toBe('NO_CONTEST');
    expect(abandoned.effects).toContainEqual({
      kind: 'ENTRY_RELEASE',
      userId: B,
      reservationId: R1,
      reason: 'START_FAILED',
    });
  });
});

describe('Category Survival rooms (spec §23)', () => {
  const csCfg: GameConfig = structuredClone(DEFAULT_CONFIG);
  csCfg.flags.categorySurvival = true;
  const names = ['蘋果', '香蕉', '芒果', '鳳梨', '西瓜', '葡萄', '草莓', '橘子', '檸檬', '芭樂', '木瓜', '荔枝'];
  const bank: CategoryBank = {
    schemaVersion: 1,
    id: 'fruits',
    nameZhTW: '水果',
    nameEn: 'Fruits',
    boundaryZhTW: 'test',
    difficulty: 'EASY',
    ageRating: 'ALL',
    coverAssetId: null,
    iconAssetId: null,
    profile: 'default-v1',
    closedSet: null,
    volatile: false,
    sources: [{ text: 'test' }],
    license: 'test',
    origin: 'HUMAN',
    isTestData: true,
    review: { status: 'APPROVED', reviewer: 'tester', reviewedAt: '2026-12-12' },
    publishStatus: 'DRAFT',
    enabled: false,
    version: 2,
    answers: names.map((n, i) => ({ id: `fruits.${i}`, canonical: n })),
    confusables: [],
    banned: [],
  };
  const index = buildCategoryIndex(bank);
  const lobby = (c: GameConfig = csCfg, players = [A, B]) => {
    let s = createRoomState({
      roomId: 'r',
      code: 'ABCDEF',
      kind: 'ROOM',
      hostId: A,
      settings: {
        answerMode: 'TEXT_ENTRY',
        topicIds: [],
        difficulty: 'MIXED',
        questionCount: 0,
        timeLimitMs: 15_000,
        maxPlayers: 4,
        comboClimax: false,
        speedEnabled: false,
        pressureTrial: false,
        mode: 'CATEGORY_SURVIVAL',
        survival: { categoryId: 'fruits', outcome: 'LAST_SURVIVOR', turnSeconds: 15, allowSpectators: true },
      },
      releaseId: 'r1',
      configHash: 'h',
      now: 0,
      cfg: c,
    });
    for (const u of players) {
      s = join(c, s, { userId: u, nickname: u.slice(-1).toUpperCase() }, 0).state;
      if (u !== A) s = setReady(s, u, true).state;
    }
    return s;
  };
  /** started and past the category reveal; returns the state at the first turn */
  const running = (players = [A, B]) => {
    const started = start(csCfg, lobby(csCfg, players), A, MATCH, 0).state;
    const loaded = survivalLoaded(csCfg, started, MATCH, index, 1_000, seededRng(7)).state;
    return tick(csCfg, loaded, loaded.cs!.revealUntil).state;
  };
  const current = (s: RoomState) => s.cs!.order[s.cs!.turnIndex]!;

  it('cannot start while the flag is off', () => {
    expect(() => start(cfg, lobby(cfg), A, MATCH, 0)).toThrow(/disabled/);
  });

  it.each([
    ['csCoopMode', { subMode: 'COOP', coopTarget: 10 }],
    ['csWordChainMode', { subMode: 'WORD_CHAIN', wordChainLang: 'zh' }],
  ] as const)('gates the deferred %s engine path without changing the public room contract', (flag, settings) => {
    for (const enabled of [false, true]) {
      const local = { ...csCfg, flags: { ...csCfg.flags, [flag]: enabled } };
      const before = lobby(local);
      Object.assign(before.settings.survival!, settings);
      const waiting = start(local, before, A, MATCH, 0).state;
      const loaded = survivalLoaded(local, waiting, MATCH, index, 1_000, seededRng(7)).state;
      expect(loaded.cs?.settings.subMode).toBe(enabled ? settings.subMode : 'CLASSIC');
      const playing = tick(local, loaded, loaded.cs!.revealUntil).state;
      const played = survivalSubmit(local, playing, current(playing), '蘋果', index, loaded.cs!.revealUntil + 1);
      expect(played.state.cs?.accepted).toHaveLength(1);
      expect(played.out.some((message) => message.type === (enabled ? 'CS_DELTA' : 'CS_UPDATE'))).toBe(true);
    }
  });

  it('asks for the bank at start, then starts the game, the match locks and the reveal clock', () => {
    const r = start(csCfg, lobby(), A, MATCH, 0);
    expect(r.effects.map((e) => e.kind)).toEqual(['ROOM_STATUS', 'REQUEST_PLAN']);
    expect(survivalLoaded(csCfg, r.state, 'other-match', index, 1_000, seededRng(1)).state).toBe(r.state);
    const loaded = survivalLoaded(csCfg, r.state, MATCH, index, 1_000, seededRng(1));
    expect(loaded.state.phase).toBe('SURVIVAL');
    expect(loaded.state.cs!.phase).toBe('CATEGORY_REVEAL');
    expect(loaded.out.map((o) => o.type)).toEqual(['MATCH_START', 'CS_UPDATE']);
    expect(loaded.effects).toContainEqual({
      kind: 'LOCKS',
      changes: [A, B].map((u) => expect.objectContaining({ userId: u, to: 'IN_MATCH', matchId: MATCH })),
    });
    expect(nextAlarm(csCfg, loaded.state)).toBe(loaded.state.cs!.revealUntil);
    // clients see the public view only: never the bank
    const snap = JSON.stringify(snapshotFor(loaded.state, A));
    expect(snap).toContain('"survival"');
    expect(snap).not.toContain('香蕉');
  });

  it('judges on the server: only the current player, rate and length limits, accepted answers broadcast', () => {
    let s = running();
    expect(s.cs!.phase).toBe('TURN');
    expect(nextAlarm(csCfg, s)).toBe(s.cs!.turnDeadline);
    const me = current(s);
    const other = me === A ? B : A;
    const t = s.cs!.turnDeadline - 14_000;
    expect(() => survivalSubmit(csCfg, s, other, '蘋果', index, t)).toThrow(/not your turn/);
    expect(() => survivalSubmit(csCfg, s, me, 'x'.repeat(csCfg.survival.maxAnswerChars + 1), index, t)).toThrow(
      /too long/,
    );
    const r = survivalSubmit(csCfg, s, me, '蘋果', index, t);
    expect(r.out).toEqual([expect.objectContaining({ type: 'CS_UPDATE' })]);
    expect(JSON.stringify(r.out[0]!.payload)).toContain('accepted');
    s = r.state;
    expect(current(s)).toBe(other);
    expect(() => survivalSubmit(csCfg, s, other, '香蕉', index, t + 1)).not.toThrow();
  });

  it('ends without a settlement or reward: locks end, the room closes, the entry stays spent', () => {
    const s = running();
    const r = survivalPass(csCfg, s, current(s), s.cs!.turnDeadline - 1_000);
    expect(r.state.phase).toBe('FINISHED');
    expect(r.state.endStatus).toBe('COMPLETED');
    const end = r.out.find((o) => o.type === 'MATCH_END')!;
    expect(end.payload).toMatchObject({ mode: 'CATEGORY_SURVIVAL', status: 'COMPLETED' });
    expect(snapshotFor(r.state, A).result).toEqual(end.payload);
    expect(snapshotFor(s, A)).not.toHaveProperty('result');
    const winner = current(s) === A ? B : A;
    expect((end.payload as { standings: { userId: string; won: boolean; rank: number }[] }).standings).toContainEqual(
      expect.objectContaining({ userId: winner, won: true, rank: 1 }),
    );
    expect(r.effects.map((e) => e.kind)).toEqual(['LOCKS', 'ROOM_STATUS']);
    expect(r.effects).toContainEqual({
      kind: 'LOCKS',
      changes: [A, B].map((u) => expect.objectContaining({ userId: u, to: 'CANCELLED' })),
    });
    expect(r.effects.some((e) => e.kind === 'SETTLE' || e.kind === 'ENTRY_RELEASE')).toBe(false);
  });

  it('a timeout eliminates the current player; with three players the game goes on', () => {
    const s = running([A, B, C]);
    const first = current(s);
    const r = tick(csCfg, s, s.cs!.turnDeadline);
    expect(r.state.phase).toBe('SURVIVAL');
    expect(r.state.cs!.players.find((p) => p.id === first)).toMatchObject({
      alive: false,
      eliminatedReason: 'TIMEOUT',
    });
    expect(current(r.state)).not.toBe(first);
  });

  it('leaving forfeits the lock and eliminates the player; a lost connection does after the grace period', () => {
    let s = running([A, B, C]);
    const leaver = s.cs!.order[2]!;
    const r = leave(csCfg, s, leaver, s.cs!.turnDeadline - 10_000);
    expect(r.effects).toContainEqual({
      kind: 'LOCKS',
      changes: [expect.objectContaining({ userId: leaver, to: 'FORFEITED' })],
    });
    expect(r.state.cs!.players.find((p) => p.id === leaver)).toMatchObject({ alive: false, eliminatedReason: 'LEFT' });
    s = r.state;
    const dropped = current(s);
    const d = disconnect(s, dropped, s.cs!.turnDeadline - 9_000).state;
    const after = tick(csCfg, d, s.cs!.turnDeadline - 9_000 + csCfg.room.reconnectGraceMs);
    // two of three are out: the last survivor wins and the room closes
    expect(after.state.phase).toBe('FINISHED');
    expect(after.effects).toContainEqual({
      kind: 'LOCKS',
      changes: [expect.objectContaining({ userId: dropped, to: 'FORFEITED' })],
    });
  });

  it('commits a held shared entry when the game starts, like a quiz match', () => {
    const c: GameConfig = structuredClone(csCfg);
    c.flags.roomSharedEntry = true;
    let s = lobby(c);
    s = claimEntry(s, B, '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000f1').state;
    s = entryReserved(s, '00000000-0000-4000-8000-0000000000f1').state;
    s = start(c, s, A, MATCH, 0).state;
    const loaded = survivalLoaded(c, s, MATCH, index, 1_000, seededRng(1)).state;
    expect(loaded.entry?.status).toBe('COMMITTED');
  });
});

describe('isolated ranked fairness candidate config', () => {
  it.each([
    ['MULTIPLE_CHOICE', 1000, 200, 150],
    ['TEXT_ENTRY', 10000, 50, 100],
  ] as const)(
    'uses isolated %s scoring and preserves the baseline config',
    async (mode, elapsed, baseSpeed, newSpeed) => {
      const { GameConfigSchema } = await import('@ka/shared');
      const independent = structuredClone(cfg);
      independent.pvp.mc.speedBonuses = [150, 75, 0];
      independent.pvp.text.speedThresholdsMs = [12000, 17000];
      const releaseCfg = GameConfigSchema.parse(independent);
      const original = (selected: GameConfig) => {
        const started = ranked(0);
        const waiting: RoomState = {
          ...started,
          phase: 'WAITING',
          plan: null,
          rules: null,
          settings: { ...started.settings, answerMode: mode, timeLimitMs: mode === 'MULTIPLE_CHOICE' ? 15000 : 20000 },
        };
        const loaded = planLoaded(selected, waiting, plan(10, mode), 0).state;
        return tick(selected, loaded, RANKED_INTRO_MS).state;
      };
      const submit: Extract<ClientMessage, { type: 'ANSWER' }> =
        mode === 'MULTIPLE_CHOICE'
          ? ans(0, 'a')
          : {
              v: 1,
              type: 'ANSWER',
              requestId: 'text-candidate',
              payload: { questionIndex: 0, answerMode: 'TEXT_ENTRY', action: 'SUBMIT', answerText: '台北' },
            };
      const baseRoom = original(cfg);
      const newRoom = original(releaseCfg);
      // Exercise actual authoritative room scoring with mismatched call-time config to verify
      // both rooms preserve the scoring snapshot chosen at plan load.
      expect(
        answer(releaseCfg, baseRoom, A, submit, baseRoom.qOpenedAt + elapsed).state.players[A]!.answers[0]!.points,
      ).toBe(1000 + baseSpeed);
      expect(answer(cfg, newRoom, A, submit, newRoom.qOpenedAt + elapsed).state.players[A]!.answers[0]!.points).toBe(
        1000 + newSpeed,
      );
      expect(() => answer(cfg, newRoom, A, submit, newRoom.qDeadline + 1)).toThrow(RoomError);
      expect(snapshotFor(newRoom, A).rules?.speedBonuses).toEqual(
        mode === 'MULTIPLE_CHOICE' ? [150, 75, 0] : [100, 50, 0],
      );
      expect(cfg.pvp.mc.speedBonuses).toEqual([200, 100, 0]);
      expect(cfg.pvp.text.speedThresholdsMs).toEqual([8000, 16000]);
    },
  );
});

it('selects the named ranked fairness version without changing friend rooms or legacy releases', async () => {
  const { GameConfigSchema } = await import('@ka/shared');
  const candidate = GameConfigSchema.parse({
    ...cfg,
    ranked: { ...cfg.ranked, scoringVersion: 'fairness-v1' },
  });
  const mc = ranked();
  const text: RoomState = {
    ...mc,
    settings: { ...mc.settings, answerMode: 'TEXT_ENTRY', timeLimitMs: 20_000 },
  };
  expect(effectiveRules(candidate, mc).speedBonuses).toEqual([150, 75, 0]);
  expect(effectiveRules(candidate, text).speedThresholdsMs).toEqual([12000, 17000]);
  expect(effectiveRules(cfg, mc)).toEqual(cfg.pvp.mc);
  expect(effectiveRules(cfg, text)).toEqual(cfg.pvp.text);
  for (const state of [mc, text]) {
    const friend: RoomState = { ...state, kind: 'ROOM' };
    expect(effectiveRules(candidate, friend)).toEqual(effectiveRules(cfg, friend));
  }
  expect(() =>
    GameConfigSchema.parse({
      ...cfg,
      ranked: { ...cfg.ranked, scoringVersion: 'typo' },
    }),
  ).toThrow();
});

describe('opponent cosmetic sync', () => {
  const room = () =>
    createRoomState({
      roomId: 'r',
      code: 'ABCDEF',
      kind: 'ROOM',
      hostId: A,
      settings: {
        answerMode: 'MULTIPLE_CHOICE' as const,
        topicIds: ['t'],
        difficulty: 'MIXED',
        questionCount: 10,
        timeLimitMs: 15_000,
        maxPlayers: 3,
        comboClimax: false,
        speedEnabled: true,
        pressureTrial: false,
      },
      releaseId: 'r1',
      configHash: 'h',
      now: 0,
      cfg,
    });

  it('shares the looks from each ticket in LOBBY and leaves players without looks plain', () => {
    const looks = { frame: 'frame-geo-neon-corgi', title: 'title-quiz-buddy', emote_pack: 'emote-pack-corgi-daily' };
    let s = join(cfg, room(), { userId: A, nickname: 'A', looks }, 0).state;
    const r = join(cfg, s, { userId: B, nickname: 'B' }, 0);
    s = r.state;
    const lobby = r.out.find((o) => o.type === 'LOBBY')!.payload as ReturnType<typeof lobbyView>;
    expect(lobby.players.find((p) => p.userId === A)).toMatchObject({ nickname: 'A', looks });
    expect(lobby.players.find((p) => p.userId === B)).not.toHaveProperty('looks');
  });

  it('a reconnect carries the current outfit, and a ticket without looks clears it', () => {
    let s = join(cfg, room(), { userId: A, nickname: 'A', looks: { frame: 'frame-a' } }, 0).state;
    s = disconnect(s, A, 1).state;
    s = join(cfg, s, { userId: A, nickname: 'A', looks: { frame: 'frame-b' } }, 2).state;
    expect(lobbyView(s).players[0]!.looks).toEqual({ frame: 'frame-b' });
    s = disconnect(s, A, 3).state;
    s = join(cfg, s, { userId: A, nickname: 'A' }, 4).state;
    expect(lobbyView(s).players[0]).not.toHaveProperty('looks');
  });
});

it('persists the rival decision before human input and runs an entire match without leaking it', async () => {
  const { drawRival, schedule, rivalTick } = await import('./rival');
  const rng = seededRng('mc-rival');
  const bot = { ...drawRival(cfg.matchmaking.rivals!, 1170, rng), userId: B };
  let s = ranked();
  for (let i = 0; i < 10; i++) {
    s = tick(cfg, s, s.phaseEndsAt).state;
    const move = schedule(s, bot, s.qOpenedAt, rng)!;
    expect(move.at).toBeGreaterThan(s.qOpenedAt);
    expect(JSON.stringify(snapshotFor(s, A))).not.toContain('"move"');
    const saved = structuredClone({ ...bot, move });
    s = answer(cfg, s, A, ans(i, i % 2 ? 'a' : 'b'), s.qOpenedAt + 100).state;
    expect(schedule(s, saved, s.qOpenedAt + 200, rng)).toEqual(move);
    s = rivalTick(cfg, s, saved, Math.min(s.qDeadline, move.at)).state;
    expect(s.phase).toBe('REVEAL');
    expect(s.players[B]!.answers[i]?.optionId).toBe(move.value);
  }
  expect(tick(cfg, s, s.phaseEndsAt).state.phase).toBe('FINISHED');
});

it('launch room settings independently apply combo and final points, with the same ranked defaults', () => {
  const state = ranked();
  const launch = structuredClone(DEFAULT_CONFIG);
  const rank = effectiveRules(launch, state);
  expect(rank).toMatchObject({
    climaxTenths: [],
    finalBonusPoints: 1000,
    comboBonuses: [100, 200],
    speedBonuses: [125, 100, 50, 0],
  });
  const onlyFinal: RoomState = {
    ...state,
    kind: 'ROOM',
    settings: { ...state.settings, comboClimax: false, finalBonusEnabled: true },
  };
  const onlyCombo: RoomState = {
    ...state,
    kind: 'ROOM',
    settings: { ...state.settings, comboClimax: true, finalBonusEnabled: false },
  };
  expect(effectiveRules(launch, onlyFinal)).toMatchObject({ finalBonusPoints: 1000, comboBonuses: [] });
  expect(effectiveRules(launch, onlyCombo)).toMatchObject({ finalBonusPoints: 0, comboBonuses: [100, 200] });
});

it('server settles the approved 7 vs 8 last-question comeback using the pinned launch rules', () => {
  const launch = structuredClone(DEFAULT_CONFIG);
  const start = ranked();
  const waiting: RoomState = { ...start, phase: 'WAITING', plan: null, rules: null };
  let state = planLoaded(launch, waiting, plan(), 0).state;
  state = tick(launch, state, RANKED_INTRO_MS).state;
  expect(snapshotFor(state, A).rules).toMatchObject({ finalBonusPoints: 1000, climax: [] });
  for (let i = 0; i < 10; i++) {
    const first = answer(launch, state, B, ans(i, i >= 3 ? 'a' : 'b'), state.qOpenedAt + 1000);
    state = answer(launch, first.state, A, ans(i, i < 8 ? 'a' : 'b'), state.qOpenedAt + (i === 0 ? 5000 : 14000)).state;
    if (i === 8) expect(standings(state).map((x) => x.total)).toEqual([9100, 7350]);
    if (i === 9)
      expect(snapshotFor(state, B).reveal?.results.find((p) => p.userId === B)).toMatchObject({
        points: 2325,
        total: 9675,
      });
    state = tick(launch, state, state.phaseEndsAt).state;
  }
  expect(standings(state).map((x) => x.total)).toEqual([9675, 9100]);
});

describe('the host changes the settings of an open lobby', () => {
  const settings = {
    answerMode: 'MULTIPLE_CHOICE' as const,
    topicIds: ['t1'],
    difficulty: 'MIXED',
    questionCount: 10,
    timeLimitMs: 15_000,
    maxPlayers: 4,
    comboClimax: true,
    speedEnabled: true,
    pressureTrial: false,
  };
  const lobby = () => {
    let s = createRoomState({
      roomId: 'room1',
      code: 'ABCDEF',
      kind: 'ROOM',
      hostId: A,
      settings,
      releaseId: 'r1',
      configHash: 'h',
      now: 0,
      cfg,
    });
    for (const userId of [A, B, C]) s = join(cfg, s, { userId, nickname: userId }, 1).state;
    return setReady(s, B, true).state;
  };

  it('tells everyone, keeps them seated and asks the others for 準備 again', () => {
    const before = lobby();
    const r = changeSettings(before, A, { ...settings, answerMode: 'TEXT_ENTRY', questionCount: 20, maxPlayers: 3 });
    expect(r.state.settings).toMatchObject({ answerMode: 'TEXT_ENTRY', questionCount: 20, maxPlayers: 3 });
    expect(Object.keys(r.state.players)).toHaveLength(3);
    expect(r.state.players[B]!.ready).toBe(false);
    expect(r.out).toMatchObject([{ to: 'all', type: 'LOBBY', payload: { settings: { questionCount: 20 } } }]);
    expect(before.settings.questionCount).toBe(10);
  });

  it('refuses other players, too few seats and a match that has started', () => {
    expect(() => changeSettings(lobby(), B, settings)).toThrow(/only the host/);
    expect(() => changeSettings(lobby(), A, { ...settings, maxPlayers: 2 })).toThrow(/too many players/);
    let s = lobby();
    s = setReady(s, C, true).state;
    s = start(cfg, s, A, MATCH).state;
    expect(() => changeSettings(s, A, settings)).toThrow(/not in lobby/);
  });
});
