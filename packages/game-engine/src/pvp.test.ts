import { describe, expect, it } from 'vitest';
import {
  RANKED_MC_RULES as MC,
  RANKED_TEXT_RULES as TX,
  LAUNCH_MC_RULES as LAUNCH,
  maxMatchScore,
  outcomeFor,
  rankScores,
  scaleRules,
  scoreMatch,
  scoreQuestion,
  speedBonus,
  validatePvpRules,
} from './pvp';
import type { JudgedAnswer } from './types';

const ans = (elapsedMs: number, correct = true, limitMs = 15_000): JudgedAnswer => ({
  correct,
  kind: 'OPTION',
  elapsedMs,
  limitMs,
});

describe('MC ranked golden fixtures (plan §03, §03.2)', () => {
  it('max per question 2,900 on Q10 and 17,200 per match', () => {
    expect(validatePvpRules(MC)).toEqual([]);
    expect(maxMatchScore(MC)).toBe(17_200);
    const perfect = scoreMatch(MC, Array(10).fill(ans(0)));
    expect(perfect.perQuestion.map((q) => q.total)).toEqual([
      1200, 1200, 1400, 1400, 1700, 1700, 1700, 1700, 2300, 2900,
    ]);
  });

  it('speed bucket boundaries 2999/3000/6999/7000/15000/15001', () => {
    expect(speedBonus(MC, 2999)).toBe(200);
    expect(speedBonus(MC, 3000)).toBe(100);
    expect(speedBonus(MC, 6999)).toBe(100);
    expect(speedBonus(MC, 7000)).toBe(0);
    expect(speedBonus(MC, 15000)).toBe(0);
    expect(scoreQuestion(MC, 0, ans(15000), 0).total).toBe(1000);
    expect(scoreQuestion(MC, 0, ans(15001), 0).total).toBe(0);
  });

  it('combo 2→3 and 4→5 transitions, wrong resets', () => {
    expect(scoreQuestion(MC, 2, ans(5000), 1).combo).toBe(0);
    expect(scoreQuestion(MC, 2, ans(5000), 2).combo).toBe(200);
    expect(scoreQuestion(MC, 4, ans(5000), 3).combo).toBe(200);
    expect(scoreQuestion(MC, 4, ans(5000), 4).combo).toBe(500);
    expect(scoreQuestion(MC, 4, ans(5000, false), 4)).toMatchObject({ total: 0, streak: 0 });
  });

  it('fastest normal 5-streak = 1,700; climax not multiplied with combo', () => {
    expect(scoreQuestion(MC, 4, ans(0), 4).total).toBe(1700);
    expect(scoreQuestion(MC, 9, ans(0), 9).total).toBe(2900);
    expect(scoreQuestion(MC, 8, ans(8000), 0).total).toBe(1500); // Q9 slow no-combo: 1000×1.5
  });

  it('friend room thresholds scale proportionally (20% / 46.67%)', () => {
    const r30 = scaleRules(MC, 30_000, 10);
    expect(r30.speedThresholdsMs).toEqual([6000, 14000]);
    const r10 = scaleRules(MC, 10_000, 10);
    expect(r10.speedThresholdsMs).toEqual([2000, 4667]);
    expect(validatePvpRules(r10)).toEqual([]);
  });
});

describe('TEXT ranked fixtures (plan §03.3, §19.2)', () => {
  it('max 1,600 last question, 11,500 per match', () => {
    expect(validatePvpRules(TX)).toEqual([]);
    expect(maxMatchScore(TX)).toBe(11_500);
    const last = scoreQuestion(TX, 9, { correct: true, kind: 'TEXT', elapsedMs: 0, limitMs: 20_000 }, 9);
    expect(last).toMatchObject({ total: 1600, combo: 0 });
  });

  it('speed buckets 8s/16s/20s', () => {
    expect(speedBonus(TX, 7999)).toBe(100);
    expect(speedBonus(TX, 8000)).toBe(50);
    expect(speedBonus(TX, 15999)).toBe(50);
    expect(speedBonus(TX, 16000)).toBe(0);
    expect(speedBonus(TX, 20000)).toBe(0);
    expect(scoreQuestion(TX, 0, { correct: true, kind: 'TEXT', elapsedMs: 20001, limitMs: 20_000 }, 0).total).toBe(0);
  });

  it('PASS scores 0; last-question speed not multiplied', () => {
    expect(scoreQuestion(TX, 3, { correct: false, kind: 'PASS', elapsedMs: 100, limitMs: 20_000 }, 2).total).toBe(0);
    expect(scoreQuestion(TX, 9, { correct: true, kind: 'TEXT', elapsedMs: 9000, limitMs: 20_000 }, 0).total).toBe(1550);
  });

  it('friend text room at 25s uses 32%/64%', () => {
    expect(scaleRules(TX, 25_000, 10).speedThresholdsMs).toEqual([10000, 20000]);
  });
});

describe('outcomes', () => {
  it('equal totals are a draw — never ms tie-break', () => {
    expect(outcomeFor(5000, 5000)).toBe('DRAW');
    expect(outcomeFor(5001, 5000)).toBe('WIN');
  });
  it('room ranks share ties', () => {
    const r = rankScores([{ total: 10 }, { total: 30 }, { total: 30 }, { total: 5 }]);
    expect(r.map((x) => x.rank)).toEqual([1, 1, 3, 4]);
  });
});

describe('launch MC balance', () => {
  it('awards fixed points only and keeps Q9 ordinary, with maximum 13,200', () => {
    expect(validatePvpRules(LAUNCH)).toEqual([]);
    expect([2499, 2500, 9999, 10000, 12999, 13000].map((ms) => speedBonus(LAUNCH, ms))).toEqual([
      150, 100, 100, 50, 50, 0,
    ]);
    expect(scoreQuestion(LAUNCH, 8, ans(0), 8).total).toBe(1250);
    expect(scoreQuestion(LAUNCH, 9, ans(0), 9).total).toBe(2250);
    expect(scoreQuestion(LAUNCH, 9, ans(0, false), 9)).toMatchObject({ total: 0, streak: 0 });
    expect(maxMatchScore(LAUNCH)).toBe(13200);
    expect(scoreQuestion({ ...LAUNCH, baseScore: 2000 }, 9, ans(0), 9).total).toBe(3250);
  });
  it('allows the agreed 7 versus 8 comeback but two fewer cannot win', () => {
    const a = scoreMatch(
      LAUNCH,
      Array.from({ length: 10 }, (_, i) => ans(i === 0 ? 5000 : 14000, i < 8)),
    );
    const b = scoreMatch(
      LAUNCH,
      Array.from({ length: 10 }, (_, i) => ans(1000, i >= 3)),
    );
    expect([a.total, b.total]).toEqual([8600, 9450]);
    const min = Array(11).fill(Infinity);
    const max = Array(11).fill(0);
    for (let mask = 0; mask < 1024; mask++) {
      const correct = Array.from({ length: 10 }, (_, i) => Boolean(mask & (1 << i)));
      const n = correct.filter(Boolean).length;
      min[n] = Math.min(
        min[n],
        scoreMatch(
          LAUNCH,
          correct.map((c) => ans(15000, c)),
        ).total,
      );
      max[n] = Math.max(
        max[n],
        scoreMatch(
          LAUNCH,
          correct.map((c) => ans(0, c)),
        ).total,
      );
    }
    for (let n = 0; n <= 8; n++) expect(max[n]).toBeLessThanOrEqual(min[n + 2]);
    expect(max[6]).toBe(8200);
    expect(min[8]).toBe(8200);
  });
});
