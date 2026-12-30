import { describe, expect, it } from 'vitest';
import {
  canSendDuelAnswer,
  legDuration,
  duelEventLine,
  duelResultText,
  parseDuelResult,
  legTopicText,
  parseDuelLegs,
  parseDuelTopics,
  parseDuelUpdate,
  runningDeadline,
  isSpokenSkip,
  spokenAnswer,
} from './duel.logic';

const A = 'user-a';
const B = 'user-b';
const payload = {
  duel: {
    rev: 4,
    phase: 'TURN',
    leg: 0,
    legs: 2,
    active: A,
    phaseEndsAt: null,
    turnStartedAt: 10_000,
    clocks: { [A]: 55_000, [B]: 60_000 },
    current: { [A]: 3, [B]: null },
    wrongOnCurrent: 1,
    legWinners: [],
    legsWon: { [A]: 0, [B]: 0 },
    rules: { initialMs: 60_000, wrongPenaltyMs: 2_000, skipPenaltyMs: 4_000, maxWrongPerQuestion: 3 },
    winner: null,
    endReason: null,
    clocksAt: 10_000,
  },
  events: [{ type: 'WRONG', userId: A, questionIndex: 3, penaltyMs: 2000, clockMs: 55_000, attempts: 1 }],
  questions: { '3': { questionId: 'q3', promptText: '首都？' } },
  reveals: {},
};

describe('duel view', () => {
  it('parses the server view and ignores what is not a duel', () => {
    const u = parseDuelUpdate(payload)!;
    expect(u.view.active).toBe(A);
    expect(u.view.clocks[A]).toBe(55_000);
    expect(u.questions['3']!.questionId).toBe('q3');
    expect(parseDuelUpdate({ survival: {} })).toBeNull();
  });

  it('runs only the active clock, from the turn start', () => {
    const v = parseDuelUpdate(payload)!.view;
    expect(runningDeadline(v, A)).toBe(65_000);
    expect(runningDeadline(v, B)).toBeNull();
  });

  it('writes ticker lines from my point of view, with answers only once revealed', () => {
    const name = () => '小明';
    expect(duelEventLine(payload.events[0] as never, A, name)).toBe('你答錯，扣 2 秒');
    expect(duelEventLine(payload.events[0] as never, B, name)).toBe('小明答錯，扣 2 秒');
    expect(
      duelEventLine({ type: 'SKIPPED', userId: A, questionIndex: 3, penaltyMs: 4000, reason: 'SKIP' }, A, name, {
        '3': '台北',
      }),
    ).toBe('你跳過，扣 4 秒（答案：台北）');
    expect(duelEventLine({ type: 'TURN_START', userId: A, leg: 0 }, A, name)).toBeNull();
  });

  it('reads the rounds won out of the match result, which is no running view', () => {
    const r = parseDuelResult({
      winner: B,
      reason: 'LEGS',
      legWinners: [A, B, B],
      players: [
        { userId: A, correct: 3 },
        { userId: B, correct: 5 },
      ],
    });
    expect(r).toMatchObject({ winner: B, legsWon: { [A]: 1, [B]: 2 } });
    expect(duelResultText(r!, A)).toMatchObject({ score: '1 : 2', outcome: 'lose' });
    expect(parseDuelResult({ phase: 'TURN' })).toBeNull();
  });
  it('reads a 1–1 result as a draw', () => {
    const v = {
      ...parseDuelUpdate(payload)!.view,
      legsWon: { [A]: 1, [B]: 1 },
      winner: null,
      endReason: 'LEGS' as const,
    };
    expect(duelResultText(v, A)).toEqual({
      score: '1 : 1',
      outcome: 'draw',
      reason: '局數相同為和局，不以毫秒分勝負。',
    });
  });

  it('keeps empty or over-long answers from being sent', () => {
    expect(canSendDuelAnswer('  ')).toBe(false);
    expect(canSendDuelAnswer('台北')).toBe(true);
    expect(canSendDuelAnswer('字'.repeat(65))).toBe(false);
  });
});

it('restores the server coin and animation window after reconnect', () => {
  const duel = {
    ...payload.duel,
    leg: 2,
    phase: 'LEG_BREAK',
    coin: 'TAILS',
    rules: { coinFlipMs: 2500, legBreakMs: 1000 },
  };
  expect(parseDuelUpdate({ ...payload, duel })?.view).toMatchObject({
    coin: 'TAILS',
    coinFlipMs: 2500,
    rules: { legBreakMs: 4500 },
  });
});

describe('skipping by voice', () => {
  it('takes 「pass」 and 「跳過」 on their own, never an answer that contains them', () => {
    for (const t of [
      'pass',
      'Pass!',
      'ＰＡＳＳ',
      '跳過',
      '跳過。',
      '我要跳過',
      '跳過這題',
      'pass 掉',
      '下一題',
      '跳过',
    ])
      expect(isSpokenSkip(t), t).toBe(true);
    for (const t of ['', '跳過柵欄', 'passport', 'compass', '過', '跳', '我不想跳過'])
      expect(isSpokenSkip(t), t).toBe(false);
  });
});

describe('ranked topic pick and voice (ADR 0037)', () => {
  it('parses the topic pick and counts down from the time the server sent', () => {
    const p = parseDuelTopics(
      {
        options: [{ topicId: 't1', slug: 'fruit', name: '水果' }, { bad: 1 }],
        msLeft: 15_000,
        myPick: 't1',
        picked: { a: true, b: false },
        done: false,
      },
      1_000,
    )!;
    expect(p.options).toEqual([{ topicId: 't1', name: '水果' }]);
    expect(p.closesAt).toBe(16_000);
    expect(p.myPick).toBe('t1');
    expect(p.picked).toEqual({ a: true, b: false });
    expect(parseDuelTopics({ options: [] }, 0)).toBeNull();
  });

  it('names whose topic a leg plays', () => {
    const legs = parseDuelLegs([
      { topicId: 't1', name: '水果', ownerUserId: 'me' },
      { topicId: 't2', name: '國旗', ownerUserId: 'op' },
      { topicId: 't3', name: '地標', ownerUserId: null },
    ]);
    const name = () => '小明';
    expect(legTopicText(legs, 0, 'me', name)).toBe('水果（你選的）');
    expect(legTopicText(legs, 1, 'me', name)).toBe('國旗（小明選的）');
    expect(legTopicText(legs, 2, 'me', name)).toBe('地標（隨機抽出）');
    expect(legTopicText([], 0, 'me', name)).toBeNull();
  });

  it('turns a spoken transcript into a typed answer', () => {
    expect(spokenAnswer('蘋果。')).toBe('蘋果');
    expect(spokenAnswer('台 北 101')).toBe('台北 101');
    expect(spokenAnswer(' Eiffel Tower! ')).toBe('Eiffel Tower');
  });
});

it('scales the decider to its own published duration, including a resumed match', () => {
  const view = parseDuelUpdate({
    ...payload,
    duel: { ...payload.duel, legs: 3, leg: 2, rules: { ...payload.duel.rules, deciderMs: 17000 } },
  })!.view;
  expect(legDuration(view)).toBe(17000);
  expect(legDuration({ ...view, leg: 1 })).toBe(60000);
});
