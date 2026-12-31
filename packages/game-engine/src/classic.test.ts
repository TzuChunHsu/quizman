import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CLASSIC_RULES as R,
  applyClassicAnswer,
  applyClassicAdRevive,
  applyClassicRevive,
  canAdRevive,
  cappedCheckpointAward,
  isPureRun,
  classicAnswerPoints,
  initClassicState,
  stageForLevel,
  tenPay,
  type ClassicState,
  type TenRules,
} from './classic';
import type { JudgedAnswer } from './types';

const ok = (elapsedMs = 1000, limitMs = 20_000): JudgedAnswer => ({
  correct: true,
  kind: 'OPTION',
  elapsedMs,
  limitMs,
});
const bad: JudgedAnswer = { correct: false, kind: 'OPTION', elapsedMs: 1000, limitMs: 20_000 };
const timeout: JudgedAnswer = { correct: false, kind: 'TIMEOUT', limitMs: 20_000 };

function play(s: ClassicState, answers: JudgedAnswer[], rules = R) {
  const events = [];
  for (const a of answers) {
    const r = applyClassicAnswer(rules, s, a);
    s = r.state;
    events.push(...r.events);
  }
  return { s, events };
}

describe('classic golden fixtures (plan §02)', () => {
  it('level 1 all correct = 118 (multipliers 1,1,1.2,1.2,1.5)', () => {
    const { s, events } = play(initClassicState(R, 'MULTIPLE_CHOICE'), Array(5).fill(ok(20_000)));
    expect(s.score).toBe(118);
    expect(s.level).toBe(2);
    expect(events.find((e) => e.type === 'LEVEL_CLEARED')).toMatchObject({ levelScore: 118 });
  });

  it('combo continues across levels; level 2 all correct at 1.5 = 300', () => {
    const { s } = play(initClassicState(R, 'MULTIPLE_CHOICE'), Array(10).fill(ok(20_000)));
    expect(s.score).toBe(118 + 300);
  });

  it('scores every correct answer at once, wrong answers earn nothing and reset the streak', () => {
    let s = initClassicState(R, 'MULTIPLE_CHOICE');
    const totals = [ok(20_000), bad, ok(20_000), ok(20_000), ok(20_000)].map((a) => {
      s = applyClassicAnswer(R, s, a).state;
      return s.score;
    });
    // 20, 0, 20, 20, then 20 × 1.2
    expect(totals).toEqual([20, 20, 40, 60, 84]);
    expect(s.lives).toBe(2);
  });

  it('adds up to half the base points for speed', () => {
    expect(classicAnswerPoints(R, 1, 10, 0, 20_000)).toEqual({ base: 20, multiplierTenths: 10, speed: 10, total: 30 });
    expect(classicAnswerPoints(R, 5, 15, 5_000, 10_000)).toEqual({
      base: 100,
      multiplierTenths: 15,
      speed: 25,
      total: 175,
    });
    // no receive time, or the last moment: no bonus
    expect(classicAnswerPoints(R, 1, 10, undefined, 20_000).speed).toBe(0);
    expect(classicAnswerPoints(R, 1, 10, 25_000, 20_000).speed).toBe(0);
  });

  it('TEXT_ENTRY classic = 100×L, combo presentation only', () => {
    const { s } = play(initClassicState(R, 'TEXT_ENTRY'), Array(10).fill(ok(20_000)));
    expect(s.score).toBe(100 + 200);
  });

  it('stage table quotas and times', () => {
    expect(stageForLevel(R, 1).timeMs.MULTIPLE_CHOICE).toBe(20_000);
    expect(stageForLevel(R, 2).timeMs.MULTIPLE_CHOICE).toBe(18_000);
    expect(stageForLevel(R, 4).quota).toEqual({ EASY: 2, NORMAL: 2, HARD: 1 });
    expect(stageForLevel(R, 5).timeMs.MULTIPLE_CHOICE).toBe(12_000);
    expect(stageForLevel(R, 6).timeMs.MULTIPLE_CHOICE).toBe(10_000);
    expect(stageForLevel(R, 40).quota).toEqual({ EASY: 0, NORMAL: 1, HARD: 4 });
    expect(stageForLevel(R, 2).timeMs.TEXT_ENTRY).toBe(25_000);
    expect(stageForLevel(R, 3).timeMs.TEXT_ENTRY).toBe(22_000);
    expect(stageForLevel(R, 9).timeMs.TEXT_ENTRY).toBe(20_000);
    for (const st of R.stages) expect(st.quota.EASY + st.quota.NORMAL + st.quota.HARD).toBe(R.questionsPerLevel);
  });
});

describe('lives, death and revive', () => {
  it('third wrong offers revive with price 30 (+2 lives), then 60 (full 3 lives), then dies', () => {
    let { s, events } = play(initClassicState(R, 'MULTIPLE_CHOICE'), [bad, bad, timeout]);
    expect(s.status).toBe('REVIVE_OFFER');
    expect(events.at(-1)).toMatchObject({ type: 'REVIVE_OFFER', price: 30, adAvailable: true });
    const r1 = applyClassicRevive(R, s);
    expect(r1.price).toBe(30);
    expect(r1.state.lives).toBe(2);
    expect(r1.state.streak).toBe(0);
    ({ s, events } = play(r1.state, [bad, bad]));
    expect(s.status).toBe('REVIVE_OFFER');
    // the ad revive is for the first death only
    expect(events.at(-1)).toMatchObject({ type: 'REVIVE_OFFER', price: 60, adAvailable: false });
    const r2 = applyClassicRevive(R, s);
    expect(r2.price).toBe(60);
    expect(r2.state.lives).toBe(3);
    ({ s, events } = play(r2.state, [bad, bad, bad]));
    expect(s.status).toBe('FINISHED');
    expect(s.finishReason).toBe('DIED');
    expect(() => applyClassicRevive(R, s)).toThrow();
  });

  it('paid revive keeps the streak from before the fatal miss; ad revive resets it', () => {
    const start = play(initClassicState(R, 'MULTIPLE_CHOICE'), [bad, bad, ok(), ok(), ok(), ok()]).s;
    expect(start.streak).toBe(4);
    const dead = play(start, [bad]).s;
    expect(dead.status).toBe('REVIVE_OFFER');
    expect(dead.streak).toBe(0);
    expect(applyClassicRevive(R, dead).state.streak).toBe(4);
    const ad = applyClassicAdRevive(R, dead).state;
    expect(ad.streak).toBe(0);
    expect(ad.lives).toBe(1);
    expect(ad.adRevivesUsed).toBe(1);
    expect(ad.revivesUsed).toBe(0);
  });

  it('legacy rules (keepStreak false, one lives value) behave as before', () => {
    const legacy = { ...R, revive: { ...R.revive, keepStreak: false, livesByUse: [] } };
    const s = play(initClassicState(legacy, 'MULTIPLE_CHOICE'), [ok(), ok(), bad, bad, bad], legacy).s;
    const r = applyClassicRevive(legacy, s);
    expect(r.state.streak).toBe(0);
    expect(r.state.lives).toBe(2);
  });

  it('ad revive only at the first death, and a revived run is never PURE', () => {
    const s = play(initClassicState(R, 'MULTIPLE_CHOICE'), [bad, bad, bad]).s;
    expect(isPureRun(s)).toBe(true);
    expect(canAdRevive(R, s)).toBe(true);
    const a = applyClassicAdRevive(R, s).state;
    expect(isPureRun(a)).toBe(false);
    const again = play(a, [bad]).s;
    expect(again.status).toBe('REVIVE_OFFER');
    expect(canAdRevive(R, again)).toBe(false);
    expect(() => applyClassicAdRevive(R, again)).toThrow();
    // the paid revive is still open after an ad revive
    expect(applyClassicRevive(R, again).price).toBe(30);
  });

  it('with paid revives off, the ad revive alone still makes an offer', () => {
    const adOnly = { ...R, revive: { ...R.revive, maxUses: 0 } };
    const r = play(initClassicState(adOnly, 'MULTIPLE_CHOICE'), [bad, bad, bad], adOnly);
    expect(r.s.status).toBe('REVIVE_OFFER');
    expect(r.events.at(-1)).toMatchObject({ price: null, adAvailable: true });
    const noAd = { ...adOnly, revive: { ...adOnly.revive, ad: { enabled: false, restoredLives: 1 } } };
    expect(play(initClassicState(noAd, 'MULTIPLE_CHOICE'), [bad, bad, bad], noAd).s.status).toBe('FINISHED');
  });

  it('dying on the 5th question then reviving completes the level', () => {
    const { s } = play(initClassicState(R, 'MULTIPLE_CHOICE'), [bad, bad, ok(20_000), ok(20_000), bad]);
    expect(s.status).toBe('REVIVE_OFFER');
    expect(s.pendingLevelClear).toBe(true);
    expect(s.score).toBe(40);
    const r = applyClassicRevive(R, s);
    expect(r.state.levelsCleared).toBe(1);
    expect(r.state.level).toBe(2);
    // clearing the level adds no second score
    expect(r.state.score).toBe(40);
    expect(r.events.some((e) => e.type === 'LEVEL_CLEARED')).toBe(true);
  });

  it('lives do not refill between levels', () => {
    const { s } = play(initClassicState(R, 'MULTIPLE_CHOICE'), [bad, ok(), ok(), ok(), ok(), ok(), ok()]);
    expect(s.lives).toBe(2);
    expect(s.levelsCleared).toBe(1);
  });

  it('counts unfinished-level correct answers for display, including plain ×1.0 answers', () => {
    // level 1 = bad + 4 ok (cleared, counter resets); level 2 so far = ok, bad, ok
    const mc = play(initClassicState(R, 'MULTIPLE_CHOICE'), [bad, ok(), ok(), ok(), ok(), ok(), bad, ok()]);
    expect(mc.s.level).toBe(2);
    expect(mc.s.levelCorrect).toBe(2);
    const text = play(initClassicState(R, 'TEXT_ENTRY'), [ok(), bad, ok()]);
    expect(text.s.levelCorrect).toBe(2);
  });

  it('safety cap ends normally at max questions', () => {
    const rules = { ...R, maxQuestions: 10 };
    let s = initClassicState(rules, 'TEXT_ENTRY');
    for (let i = 0; i < 10; i++) s = applyClassicAnswer(rules, s, ok(20_000)).state;
    expect(s.status).toBe('FINISHED');
    expect(s.finishReason).toBe('SAFETY_CAP');
    expect(s.score).toBe(300);
  });
});

describe('deterministic checkpoint rating (plan §19.4)', () => {
  it('perfect fast segment = 150', () => {
    const { events } = play(initClassicState(R, 'MULTIPLE_CHOICE'), Array(15).fill(ok(1000, 20_000)));
    const cp = events.find((e) => e.type === 'CHECKPOINT');
    expect(cp).toMatchObject({ breakdown: { base: 60, noDamage: 30, combo: 30, fast: 30, raw: 150 } });
  });

  it('fast boundary: exactly 40% of limit counts, 1ms more does not', () => {
    // level 1 limit 20s → 8000ms; levels 2–3 have other limits but we pass limitMs per answer
    const exact = play(initClassicState(R, 'MULTIPLE_CHOICE'), Array(15).fill(ok(8000, 20_000))).events.find(
      (e) => e.type === 'CHECKPOINT',
    );
    expect(exact).toMatchObject({ breakdown: { fast: 30 } });
    const answers = Array(15).fill(ok(8000, 20_000));
    answers[7] = ok(8001, 20_000);
    const late = play(initClassicState(R, 'MULTIPLE_CHOICE'), answers).events.find((e) => e.type === 'CHECKPOINT');
    expect(late).toMatchObject({ breakdown: { fast: 0, raw: 120 } });
  });

  it('one wrong: base + combo (5 in a row inside segment) = 90', () => {
    const answers = [bad, ...Array(14).fill(ok())];
    const cp = play(initClassicState(R, 'MULTIPLE_CHOICE'), answers).events.find((e) => e.type === 'CHECKPOINT');
    expect(cp).toMatchObject({ breakdown: { raw: 90, noDamage: 0, combo: 30, fast: 0 } });
  });

  it('no 5-streak inside segment and damaged = 60 (global streak from previous segment does not count)', () => {
    const rules = { ...R, initialLives: 5, lifeCap: 5 };
    const answers = [
      ...Array(15).fill(ok()),
      ...Array(3)
        .fill(0)
        .flatMap(() => [ok(), ok(), ok(), ok(), bad]),
    ];
    let s = initClassicState(rules, 'MULTIPLE_CHOICE');
    const cps = [];
    for (const a of answers) {
      const r = applyClassicAnswer(rules, s, a);
      s = r.state;
      cps.push(...r.events.filter((e) => e.type === 'CHECKPOINT'));
    }
    expect(cps[1]).toMatchObject({ breakdown: { raw: 60 } });
  });

  it('daily cap: 150,150,150 → 150,150,0', () => {
    const caps = { dailyChests: 3, dailyCoins: 300 };
    expect(cappedCheckpointAward(150, { chests: 0, coins: 0 }, caps)).toBe(150);
    expect(cappedCheckpointAward(150, { chests: 1, coins: 150 }, caps)).toBe(150);
    expect(cappedCheckpointAward(150, { chests: 2, coins: 300 }, caps)).toBe(0);
    expect(cappedCheckpointAward(90, { chests: 2, coins: 250 }, caps)).toBe(50);
    expect(cappedCheckpointAward(60, { chests: 3, coins: 180 }, caps)).toBe(0);
  });
});

it('ends TEN after two levels, even with repeated misses, without a revive or checkpoint', () => {
  let s = initClassicState(R, 'MULTIPLE_CHOICE', 'TEN');
  for (let i = 1; i <= 10; i++) {
    const r = applyClassicAnswer(R, s, { ...ok(), correct: i % 4 === 0 });
    s = r.state;
    expect(s.status).toBe(i === 10 ? 'FINISHED' : 'PLAYING');
    expect(r.events.some((e) => e.type === 'REVIVE_OFFER' || e.type === 'CHECKPOINT')).toBe(false);
  }
  expect(s.levelsCleared).toBe(2);
  expect(s.correctAnswers).toBe(2);
});

it('does not award points for ten misses in typed mode', () => {
  let s = initClassicState(R, 'TEXT_ENTRY', 'TEN');
  for (let i = 0; i < 10; i++) {
    const r = applyClassicAnswer(R, s, { ...ok(), correct: false });
    s = r.state;
    for (const e of r.events) if (e.type === 'LEVEL_CLEARED') expect(e.tenCorrect).toBe(0);
  }
  expect(s.status).toBe('FINISHED');
  expect(s.score).toBe(0);
});

describe('經典十題 pay (Owner 2026-12-31): right, fast and accurate', () => {
  const rules: TenRules = {
    perCorrect: 3,
    perFast: 2,
    accuracy: [
      { pct: 60, coins: 5 },
      { pct: 80, coins: 10 },
      { pct: 100, coins: 20 },
    ],
  };
  const play = (correct: number, fast: number) => {
    let s = initClassicState(R, 'MULTIPLE_CHOICE', 'TEN');
    const pay = { answers: 0, speed: 0, accuracy: 0 };
    for (let i = 0; i < 10; i++) {
      const limitMs = 20_000;
      const r = applyClassicAnswer(R, s, {
        ...ok(),
        correct: i < correct,
        limitMs,
        // the fast share is 40% of the limit
        elapsedMs: i < fast ? 8_000 : 8_001,
      });
      s = r.state;
      for (const e of r.events)
        if (e.type === 'LEVEL_CLEARED') {
          const p = tenPay(rules, e.tenCorrect!, e.tenFast!, e.tenTotal);
          pay.answers += p.answers;
          pay.speed += p.speed;
          pay.accuracy += p.accuracy;
        }
    }
    expect(s.status).toBe('FINISHED');
    return pay;
  };
  it.each([
    [10, 10, 30, 20, 20],
    [10, 0, 30, 0, 20],
    [9, 4, 27, 8, 10],
    [8, 8, 24, 16, 10],
    [6, 2, 18, 4, 5],
    [5, 5, 15, 10, 0],
    // a fast wrong answer earns nothing
    [2, 10, 6, 4, 0],
    [0, 10, 0, 0, 0],
  ])('%i right, %i fast', (correct, fast, answers, speed, accuracy) => {
    expect(play(correct, fast)).toEqual({ answers, speed, accuracy });
  });
  it('pays the accuracy reward only once the ten questions are over', () => {
    expect(tenPay(rules, 5, 0).accuracy).toBe(0);
    expect(tenPay({ ...rules, perFast: 0, accuracy: [] }, 5, 5, 10)).toEqual({ answers: 15, speed: 0, accuracy: 0 });
  });
});
