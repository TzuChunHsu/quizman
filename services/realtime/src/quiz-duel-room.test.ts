import { DEFAULT_CONFIG, type ClientMessage, type GameConfig } from '@ka/shared';
import { seededRng } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';
import {
  createRoomState,
  duelAnswer,
  duelSkip,
  join,
  leave,
  nextAlarm,
  planLoaded,
  RoomError,
  setReady,
  settlementPayload,
  snapshotFor,
  start,
  tick,
  type MatchPlan,
  type RoomSettings,
  type RoomState,
} from './room-core';

const cfg: GameConfig = structuredClone(DEFAULT_CONFIG);
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const MATCH = '00000000-0000-4000-8000-0000000000ff';
const ANSWERS = ['台北', '高雄', '台中', '台南', '新竹', '嘉義'];

function plan(n = 40): MatchPlan {
  return {
    matchId: MATCH,
    releaseId: 'r1',
    limitMs: 20_000,
    rules: cfg.pvp.text,
    textLimits: { maxScalars: 64, maxBytes: 256 },
    questions: Array.from({ length: n }, (_, i) => ({
      index: i,
      public: { questionId: `q${i}`, answerMode: 'TEXT_ENTRY' as const, prompt: `題目 ${i}` },
      key: {
        answerMode: 'TEXT_ENTRY' as const,
        correctOptionId: null,
        optionIds: [],
        canonical: ANSWERS[i % ANSWERS.length]!,
        aliases: [],
        negatives: [],
        profile: 'default-v1',
      },
      difficulty: ['EASY', 'NORMAL', 'HARD'][i % 3]!,
    })),
  };
}

const textSettings: RoomSettings = {
  answerMode: 'TEXT_ENTRY',
  topicIds: [],
  difficulty: 'MIXED',
  questionCount: 10,
  timeLimitMs: 20_000,
  maxPlayers: 2,
  comboClimax: true,
  speedEnabled: true,
  pressureTrial: false,
};

function rankedDuel(c: GameConfig = cfg, now = 0): RoomState {
  const s = createRoomState({
    roomId: 'room1',
    code: null,
    kind: 'RANKED',
    hostId: null,
    settings: textSettings,
    releaseId: 'r1',
    configHash: 'h',
    seasonId: 's1',
    expected: [A, B],
    matchId: MATCH,
    now,
    cfg: c,
  });
  let st = join(c, s, { userId: A, nickname: 'A' }, now).state;
  st = join(c, st, { userId: B, nickname: 'B' }, now).state;
  return planLoaded(c, st, plan(), now, seededRng('duel-room')).state;
}

const answerMsg = (rev: number, answerText: string): Extract<ClientMessage, { type: 'DUEL_ANSWER' }> => ({
  v: 1,
  type: 'DUEL_ANSWER',
  requestId: `duel-${rev}-${answerText}-req`,
  payload: { rev, answerText },
});
const skipMsg = (rev: number): Extract<ClientMessage, { type: 'DUEL_SKIP' }> => ({
  v: 1,
  type: 'DUEL_SKIP',
  requestId: `skip-${rev}-request`,
  payload: { rev },
});

/** Runs the countdown and the opening hand-over; returns the room with the first turn running. */
function firstTurn(s: RoomState): { s: RoomState; now: number } {
  let now = cfg.room.countdownMs;
  s = tick(cfg, s, now).state;
  expect(s.phase).toBe('DUEL');
  now += cfg.quizDuel.handoffMs;
  s = tick(cfg, s, now).state;
  expect(s.duel!.phase).toBe('TURN');
  return { s, now };
}

const keyOf = (s: RoomState, userId: string) => s.plan!.questions[s.duel!.current[userId]!]!.key.canonical!;

describe('極限攻防 in the room', () => {
  it('turns typed ranked into a duel only while flags.quizDuel is on', () => {
    expect(rankedDuel().settings.mode).toBe('QUIZ_DUEL');
    expect(rankedDuel().duel).toBeDefined();
    const off = structuredClone(cfg);
    off.flags.quizDuel = false;
    const s = createRoomState({
      roomId: 'r',
      code: null,
      kind: 'RANKED',
      hostId: null,
      settings: textSettings,
      releaseId: 'r1',
      configHash: 'h',
      expected: [A, B],
      matchId: MATCH,
      now: 0,
      cfg: off,
    });
    expect(s.settings.mode).toBeUndefined();
    // multiple choice ranked is untouched
    const mc = createRoomState({
      roomId: 'r',
      code: null,
      kind: 'RANKED',
      hostId: null,
      settings: { ...textSettings, answerMode: 'MULTIPLE_CHOICE' },
      releaseId: 'r1',
      configHash: 'h',
      expected: [A, B],
      matchId: MATCH,
      now: 0,
      cfg,
    });
    expect(mc.settings.mode).toBeUndefined();
  });

  it('uses the configured clock (default one minute) and pins it for the match', () => {
    const s = rankedDuel();
    expect(s.duel!.rules.initialMs).toBe(60_000);
    expect(s.duel!.clocks[A]).toBe(60_000);
    expect(s.duel!.rules.wrongPenaltyMs).toBe(2_000);
    expect(s.duel!.rules.skipPenaltyMs).toBe(4_000);
  });

  it('plays a correct answer, a wrong answer and a skip with server judging and hidden answers', () => {
    let { s, now } = firstTurn(rankedDuel());
    const first = s.duel!.active;
    const second = first === A ? B : A;
    // the opening update shows the question but never its answer
    const snap = JSON.stringify(snapshotFor(s, second));
    expect(snap).not.toContain(keyOf(s, first));
    // wrong: −2 s, same question, still my turn
    now += 3_000;
    let r = duelAnswer(s, first, answerMsg(s.duel!.rev, '不是答案'), now);
    s = r.state;
    expect(s.duel!.active).toBe(first);
    expect(s.duel!.clocks[first]).toBe(60_000 - 3_000 - 2_000);
    const upd = r.out.find((o) => o.type === 'DUEL_UPDATE')!;
    expect(JSON.stringify(upd.payload)).not.toContain(keyOf(s, first));
    // skip: −4 s, new question, turn stays; the skipped answer is revealed
    const skipped = keyOf(s, first);
    now += 1_000;
    r = duelSkip(s, first, skipMsg(s.duel!.rev), now);
    s = r.state;
    expect(s.duel!.active).toBe(first);
    expect(s.duel!.clocks[first]).toBe(60_000 - 4_000 - 2_000 - 4_000);
    expect(JSON.stringify(r.out.find((o) => o.type === 'DUEL_UPDATE')!.payload)).toContain(skipped);
    // correct: hand over to the opponent with a paused hand-over
    now += 1_000;
    r = duelAnswer(s, first, answerMsg(s.duel!.rev, keyOf(s, first)), now);
    s = r.state;
    expect(s.duel!.phase).toBe('HANDOFF');
    expect(s.duel!.active).toBe(second);
    expect(r.out.find((o) => o.type === 'ANSWER_ACK')?.to).toBe(first);
    // the opponent may not answer during the pause, and a stale revision is refused
    expect(() => duelAnswer(s, second, answerMsg(s.duel!.rev, 'x'), now + 10)).toThrow(RoomError);
    expect(() => duelAnswer(s, first, answerMsg(0, 'x'), now + 10)).toThrow(RoomError);
  });

  it('refuses empty input without charging the clock', () => {
    const { s, now } = firstTurn(rankedDuel());
    const first = s.duel!.active;
    expect(() => duelAnswer(s, first, answerMsg(s.duel!.rev, '   '), now + 500)).toThrow(/empty/);
  });

  it('ends a leg on the clock, swaps the first move, and breaks a 1–1 tie with a pinned 30 second coin toss leg', () => {
    let { s, now } = firstTurn(rankedDuel());
    const first = s.duel!.active;
    const second = first === A ? B : A;
    // leg 1: the first player lets the clock run out
    expect(nextAlarm(cfg, s)).toBe(now + 60_000);
    now += 60_000;
    s = tick(cfg, s, now).state;
    expect(s.duel!.phase).toBe('LEG_BREAK');
    expect(s.duel!.legWinners).toEqual([second]);
    expect(s.duel!.active).toBe(second);
    now = s.duel!.phaseEndsAt;
    s = tick(cfg, s, now).state;
    expect(s.duel!.phase).toBe('TURN');
    // leg 2: the second player (moving first now) runs out
    now += 60_000;
    s = tick(cfg, s, now).state;
    expect(s.duel!.leg).toBe(2);
    expect(s.duel!.active).toBe(s.duel!.coin === 'HEADS' ? first : second);
    expect(s.duel!.clocks).toEqual({ [A]: 30000, [B]: 30000 });
    now = s.duel!.phaseEndsAt;
    s = tick(cfg, s, now).state;
    now += 30000;
    const r = tick(cfg, s, now);
    s = r.state;
    expect(s.phase).toBe('FINISHED');
    expect(r.effects).toContainEqual({ kind: 'SETTLE', matchId: MATCH });
    const pay = settlementPayload(s);
    expect(pay.players.map((p) => p.total).sort()).toEqual([1, 2]);
    expect(pay.questionCount).toBeGreaterThanOrEqual(2);
    expect(pay.exposedQuestions![A]).toBeGreaterThan(0);
    expect(pay.exposedQuestions![A]).toBeLessThanOrEqual(pay.questionCount + 8);
  });

  it('does not pause the clock for a disconnect, and a leaver forfeits every remaining leg', () => {
    let { s, now } = firstTurn(rankedDuel());
    const first = s.duel!.active;
    const second = first === A ? B : A;
    now += 5_000;
    const r = leave(cfg, s, first, now);
    s = r.state;
    expect(s.phase).toBe('FINISHED');
    expect(s.duel!.winner).toBe(second);
    const pay = settlementPayload(s);
    expect(pay.players.find((p) => p.userId === second)!.total).toBe(2);
    expect(pay.players.find((p) => p.userId === first)!.abandoned).toBe(true);
  });

  it('friend rooms: a two-player 極限攻防 room starts only with exactly two players', () => {
    let s = createRoomState({
      roomId: 'fr',
      code: 'ABCDEF',
      kind: 'ROOM',
      hostId: A,
      settings: { ...textSettings, mode: 'QUIZ_DUEL', topicIds: ['t1'], maxPlayers: 2 },
      releaseId: 'r1',
      configHash: 'h',
      now: 0,
      cfg: { ...cfg, flags: { ...cfg.flags, roomSharedEntry: false } },
    });
    s = join(cfg, s, { userId: A, nickname: 'A' }, 0).state;
    expect(() => start(cfg, s, A, MATCH, 0)).toThrow(/at least|exactly/);
    s = join(cfg, s, { userId: B, nickname: 'B' }, 0).state;
    expect(() => join(cfg, s, { userId: C, nickname: 'C' }, 0)).toThrow(/full/);
    s = setReady(s, B, true).state;
    const off = structuredClone(cfg);
    off.quizDuel.friendRooms = false;
    expect(() => start(off, s, A, MATCH, 0)).toThrow(/disabled/);
    const st = start(cfg, s, A, MATCH, 0);
    expect(st.effects).toContainEqual({ kind: 'REQUEST_PLAN', matchId: MATCH, userIds: [A, B] });
    const loaded = planLoaded(cfg, st.state, plan(), 0, seededRng('fr')).state;
    expect(loaded.duel).toBeDefined();
    expect(loaded.phase).toBe('COUNTDOWN');
  });
});
