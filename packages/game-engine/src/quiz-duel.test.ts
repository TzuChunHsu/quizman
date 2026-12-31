import { describe, expect, it } from 'vitest';
import {
  answerDuel,
  buildDuelStreams,
  createDuelState,
  duelClock,
  duelExposure,
  duelShownCount,
  DuelError,
  forfeitDuel,
  nextDuelAlarm,
  publicDuelView,
  skipDuel,
  tickDuel,
  validateDuelRules,
  type DuelRules,
  type DuelState,
} from './quiz-duel';
import { seededRng } from './rng';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const rules: DuelRules = {
  initialMs: 40_000,
  wrongPenaltyMs: 2_000,
  skipPenaltyMs: 4_000,
  maxWrongPerQuestion: 3,
  legs: 2,
  handoffMs: 1_000,
  legBreakMs: 3_000,
};
const streams = (n = 30) => ({
  [A]: Array.from({ length: n }, (_, i) => i * 2),
  [B]: Array.from({ length: n }, (_, i) => i * 2 + 1),
});

/** Start a duel and run past the opening hand-over; returns the state and the time the first turn started. */
function started(r: DuelRules = rules, n = 30): { s: DuelState; t: number } {
  const c = createDuelState({ rules: r, players: [A, B], streams: streams(n), now: 0 });
  const t = r.handoffMs;
  return { s: tickDuel(c.state, t).state, t };
}

/** Play out a hand-over pause for the player who just received the turn. */
const resume = (s: DuelState) => tickDuel(s, s.phaseEndsAt).state;

describe('quiz duel rules', () => {
  it('reproduces the plan example: only the active clock runs and correct answers hand over', () => {
    const start = started();
    let t = start.t;
    let s = start.s;
    expect(s.phase).toBe('TURN');
    expect(s.active).toBe(A);
    // A answers correctly after 5 s
    s = answerDuel(s, A, s.rev, true, t + 5_000).state;
    expect(s.clocks[A]).toBe(35_000);
    expect(s.phase).toBe('HANDOFF');
    expect(duelClock(s, B, s.phaseEndsAt - 1)).toBe(40_000); // paused during the hand-over
    s = resume(s);
    t = s.turnStartedAt;
    // B answers correctly after 11 s
    s = answerDuel(s, B, s.rev, true, t + 11_000).state;
    expect([s.clocks[A], s.clocks[B]]).toEqual([35_000, 29_000]);
    s = resume(s);
    t = s.turnStartedAt;
    s = answerDuel(s, A, s.rev, true, t + 4_000).state;
    expect(s.clocks[A]).toBe(31_000);
    s = resume(s);
    t = s.turnStartedAt;
    // B: one wrong answer at 4 s (−2 s), then correct at 8 s → 29 − 8 − 2 = 19
    s = answerDuel(s, B, s.rev, false, t + 4_000).state;
    expect(s.active).toBe(B);
    s = answerDuel(s, B, s.rev, true, t + 8_000).state;
    expect([s.clocks[A], s.clocks[B]]).toEqual([31_000, 19_000]);
  });

  it('a wrong answer keeps the same question; three wrong answers replace it at no extra cost', () => {
    const start = started();
    const t = start.t;
    let s = start.s;
    const q0 = s.current[A];
    s = answerDuel(s, A, s.rev, false, t + 1_000).state;
    s = answerDuel(s, A, s.rev, false, t + 2_000).state;
    expect(s.current[A]).toBe(q0);
    const third = answerDuel(s, A, s.rev, false, t + 3_000);
    s = third.state;
    expect(s.current[A]).not.toBe(q0);
    expect(s.active).toBe(A);
    expect(s.wrongOnCurrent).toBe(0);
    // 3 s elapsed + 3 × 2 s penalties, nothing for the replacement
    expect(s.clocks[A]).toBe(40_000 - 3_000 - 6_000);
    expect(third.events.map((e) => e.type)).toEqual(['WRONG', 'SKIPPED']);
    expect(third.events[1]).toMatchObject({ reason: 'MAX_WRONG', penaltyMs: 0 });
  });

  it('a skip costs the skip penalty, shows a new question and keeps the turn', () => {
    const start = started();
    const t = start.t;
    let s = start.s;
    const q0 = s.current[A];
    s = skipDuel(s, A, s.rev, t + 2_000).state;
    expect(s.active).toBe(A);
    expect(s.phase).toBe('TURN');
    expect(s.current[A]).not.toBe(q0);
    expect(s.clocks[A]).toBe(40_000 - 2_000 - 4_000);
    expect(s.stats[A]!.skips).toBe(1);
  });

  it('a player whose clock runs out loses the leg; legs swap the first move and are scored by count', () => {
    let { s } = started();
    // A never answers: the alarm fires when A's clock is empty
    expect(nextDuelAlarm(s)).toBe(s.turnStartedAt + 40_000);
    const out = tickDuel(s, s.turnStartedAt + 40_000);
    s = out.state;
    expect(out.events[0]).toMatchObject({ type: 'LEG_END', leg: 0, winner: B, reason: 'CLOCK' });
    expect(s.phase).toBe('LEG_BREAK');
    expect(s.active).toBe(B); // second leg: B moves first
    expect([s.clocks[A], s.clocks[B]]).toEqual([40_000, 40_000]);
    s = resume(s);
    expect(s.active).toBe(B);
    const end = tickDuel(s, s.turnStartedAt + 40_000);
    expect(end.state.phase).toBe('SETTLED');
    expect(end.state.winner).toBeNull(); // one leg each = draw
    expect(end.events.at(-1)).toMatchObject({ type: 'MATCH_END', winner: null, legsWon: { [A]: 1, [B]: 1 } });
  });

  it('a late correct answer cannot save an empty clock', () => {
    const { s, t } = started();
    const r = answerDuel(s, A, s.rev, true, t + 41_000);
    expect(r.events[0]).toMatchObject({ type: 'LEG_END', winner: B, reason: 'CLOCK' });
    expect(r.state.stats[A]!.correct).toBe(0);
  });

  it('a wrong-answer penalty can end the leg', () => {
    const { s, t } = started();
    const r = answerDuel(s, A, s.rev, false, t + 39_000);
    expect(r.events.map((e) => e.type)).toEqual(['WRONG', 'LEG_END', 'LEG_BREAK']);
    expect(r.state.legWinners).toEqual([B]);
  });

  it('refuses actions out of turn, during pauses and with a stale revision', () => {
    const { s, t } = started();
    expect(() => answerDuel(s, B, s.rev, true, t + 1)).toThrow(DuelError);
    expect(() => answerDuel(s, A, s.rev - 1, true, t + 1)).toThrow(/stale/);
    expect(() => answerDuel(s, 'someone-else', s.rev, true, t + 1)).toThrow(/not in this duel/);
    const handed = answerDuel(s, A, s.rev, true, t + 1_000).state;
    expect(() => answerDuel(handed, B, handed.rev, true, t + 1_100)).toThrow(/no turn/);
  });

  it('forfeit gives every remaining leg to the opponent', () => {
    const { s, t } = started();
    const r = forfeitDuel(s, A, t + 500);
    expect(r.state.winner).toBe(B);
    expect(r.state.stats[B]!.legsWon).toBe(2);
    expect(r.state.endReason).toBe('FORFEIT');
    expect(forfeitDuel(r.state, B, t + 600).events).toEqual([]);
  });

  it('a used-up stream ends the match on the remaining clocks', () => {
    const start = started(rules, 1);
    const t = start.t;
    let s = start.s;
    s = answerDuel(s, A, s.rev, true, t + 3_000).state;
    s = resume(s);
    const r = answerDuel(s, B, s.rev, true, s.turnStartedAt + 1_000);
    // A has no second question: A 37 s left, B 39 s left → B wins the leg, match ends
    expect(r.state.phase).toBe('SETTLED');
    expect(r.state.endReason).toBe('OUT_OF_QUESTIONS');
    expect(r.state.winner).toBe(B);
  });

  it('ticks are idempotent and the view never carries answer keys', () => {
    const { s, t } = started();
    expect(tickDuel(s, t + 10).state).toBe(s);
    const view = publicDuelView(s, t + 2_500);
    expect(view.clocks[A]).toBe(37_500);
    expect(JSON.stringify(view)).not.toMatch(/canonical|alias/);
  });

  it('validates rules', () => {
    expect(validateDuelRules(rules)).toBeNull();
    expect(validateDuelRules({ ...rules, legs: 0 })).toMatch(/legs/);
    expect(validateDuelRules({ ...rules, initialMs: 1_000 })).toMatch(/initialMs/);
    expect(validateDuelRules({ ...rules, wrongPenaltyMs: 40_000 })).toMatch(/wrongPenaltyMs/);
  });
});

describe('quiz duel streams', () => {
  it('pairs questions of the same difficulty and similar answer length, one of each pair per player', () => {
    const pool = [
      { index: 0, difficulty: 'EASY', answerLength: 2 },
      { index: 1, difficulty: 'EASY', answerLength: 12 },
      { index: 2, difficulty: 'EASY', answerLength: 3 },
      { index: 3, difficulty: 'EASY', answerLength: 11 },
      { index: 4, difficulty: 'HARD', answerLength: 5 },
      { index: 5, difficulty: 'HARD', answerLength: 6 },
      { index: 6, difficulty: 'HARD', answerLength: 40 },
    ];
    const st = buildDuelStreams(pool, [A, B], seededRng('duel'));
    expect(st[A]).toHaveLength(3);
    expect(st[B]).toHaveLength(3);
    const len = new Map(pool.map((q) => [q.index, q]));
    for (let i = 0; i < 3; i++) {
      const qa = len.get(st[A]![i]!)!;
      const qb = len.get(st[B]![i]!)!;
      expect(qa.difficulty).toBe(qb.difficulty);
      expect(Math.abs(qa.answerLength - qb.answerLength)).toBeLessThanOrEqual(1);
    }
    // the odd question out is never shown, and nothing is shown twice
    const all = [...st[A]!, ...st[B]!];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain(6);
  });

  it('is deterministic for a seed', () => {
    const pool = Array.from({ length: 20 }, (_, i) => ({ index: i, difficulty: 'NORMAL', answerLength: i % 7 }));
    expect(buildDuelStreams(pool, [A, B], seededRng(1))).toEqual(buildDuelStreams(pool, [A, B], seededRng(1)));
  });
});

describe('duel exposure', () => {
  it('reads the plan in windows, so the shown questions stay near a prefix', () => {
    const pool = Array.from({ length: 40 }, (_, i) => ({
      index: i,
      difficulty: ['EASY', 'NORMAL'][i % 2]!,
      answerLength: (i * 7) % 5,
    }));
    const st = buildDuelStreams(pool, [A, B], seededRng('window'));
    // the first four pairs come from the first window of eight
    const firstPairs = [...st[A]!.slice(0, 4), ...st[B]!.slice(0, 4)];
    expect(Math.max(...firstPairs)).toBeLessThan(8);
    const c = createDuelState({ rules, players: [A, B], streams: st, now: 0 });
    expect(duelExposure(c.state)).toBeLessThanOrEqual(8);
    expect(duelShownCount(c.state)).toBe(1);
  });
});

it.each(['HEADS', 'TAILS'] as const)('reveals %s only at 1–1 and resets both clocks', (coin) => {
  const c = createDuelState({
    rules: { ...rules, legs: 3, deciderMs: 17000, coinFlipMs: 5000 },
    players: [A, B],
    streams: streams(),
    coin,
    now: 0,
  });
  let s = resume(c.state);
  for (let i = 0; i < 2; i++) {
    expect(publicDuelView(s, s.turnStartedAt)).not.toHaveProperty('coin');
    s = tickDuel(s, s.turnStartedAt + 40000).state;
    if (i === 0) s = resume(s);
  }
  expect(publicDuelView(s, 0)).toMatchObject({
    coin,
    active: coin === 'HEADS' ? A : B,
    clocks: { [A]: 17000, [B]: 17000 },
  });
  expect(s.phaseEndsAt).toBe(92000); // with the second that announces the deciding leg
  s = resume(s);
  expect(nextDuelAlarm(s)).toBe(s.turnStartedAt + 17000);
});
it('ends a sweep without a third leg', () => {
  const { s: opening, t } = started({ ...rules, legs: 3 });
  let s = resume(tickDuel(opening, t + 40000).state);
  s = resume(answerDuel(s, B, s.rev, true, s.turnStartedAt + 1000).state);
  s = tickDuel(s, s.turnStartedAt + 40000).state;
  expect(s).toMatchObject({ phase: 'SETTLED', winner: B, legWinners: [B, B] });
});

describe('quiz duel topic legs (ADR 0037)', () => {
  const legStreams = (legs: number, n = 4) =>
    Array.from({ length: legs }, (_, leg) => ({
      [A]: Array.from({ length: n }, (_, i) => leg * 100 + i * 2),
      [B]: Array.from({ length: n }, (_, i) => leg * 100 + i * 2 + 1),
    }));

  it('plays every leg on its own streams and keeps the exposure across legs', () => {
    const r: DuelRules = { ...rules, initialMs: 10_000, legs: 3, deciderMs: 10_000 };
    let s = createDuelState({ rules: r, players: [A, B], legStreams: legStreams(3), now: 0, coin: 'HEADS' }).state;
    s = tickDuel(s, r.handoffMs).state;
    expect(s.current[A]).toBe(0);
    // A's clock runs out: B wins leg 1
    s = tickDuel(s, s.turnStartedAt + 10_000).state;
    expect(s.phase).toBe('LEG_BREAK');
    expect(s.streams[A]).toEqual(legStreams(3)[1]![A]);
    s = tickDuel(s, s.phaseEndsAt).state;
    expect(s.active).toBe(B);
    expect(s.current[B]).toBe(101);
    expect(duelExposure(s)).toBe(102);
    // B runs out: one leg each, the deciding leg starts on the third topic
    s = tickDuel(s, s.turnStartedAt + 10_000).state;
    s = tickDuel(s, s.phaseEndsAt).state;
    expect(s.leg).toBe(2);
    expect(s.current[s.active]! >= 200).toBe(true);
  });

  it('ends a leg whose streams run out on the clocks and goes on to the next leg', () => {
    const r: DuelRules = { ...rules, legs: 2 };
    let s = createDuelState({ rules: r, players: [A, B], legStreams: legStreams(2, 1), now: 0 }).state;
    s = tickDuel(s, r.handoffMs).state;
    s = answerDuel(s, A, s.rev, true, s.turnStartedAt + 1_000).state;
    s = tickDuel(s, s.phaseEndsAt).state;
    // B answers; A has no question left in leg 1: the larger clock (B's) wins the leg
    const step = answerDuel(s, B, s.rev, true, s.turnStartedAt + 500);
    expect(step.events.find((e) => e.type === 'LEG_END')).toMatchObject({ reason: 'POOL', winner: B });
    expect(step.state.phase).toBe('LEG_BREAK');
    expect(step.state.streams[A]).toEqual([100]);
  });

  it('needs one pair of streams per leg', () => {
    expect(() => createDuelState({ rules, players: [A, B], legStreams: legStreams(1), now: 0 })).toThrow(DuelError);
  });
});
