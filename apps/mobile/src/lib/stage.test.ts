import { describe, it, expect } from 'vitest';
import { countdownCue, stageTime, cardCopy, sameBeat, stageBeat } from './stage.logic';
describe('battle stage', () => {
  it('clamps network skew, expiry and fractional seconds', () => {
    expect(stageTime(15000, 10500)).toEqual({ fraction: 1, max: 11, seconds: 11, urgent: false });
    expect(stageTime(-1, 10000).seconds).toBe(0);
    expect(stageTime(1, 0).fraction).toBe(0);
    expect(stageTime(5000, 10000)).toMatchObject({ fraction: 0.5, urgent: true });
  });
  it('plays the closing beats once, skips missed seconds and silences locked answers', () => {
    expect([5, 4, 3, 2, 1, 0].map((s) => countdownCue(s + 1, s, false))).toEqual([
      null,
      null,
      'countdown_tick',
      'countdown_tick',
      'countdown_tick',
      'timeout',
    ]);
    expect(countdownCue(2, 2, false)).toBeNull();
    expect(countdownCue(1, 2, false)).toBeNull();
    expect(countdownCue(1, 0, true)).toBeNull();
    expect(countdownCue(5, 1, false)).toBe('countdown_tick');
  });
  it('shares only public result numbers and distinguishes revives and ties', () => {
    const stats = { mode: 'classic' as const, score: 987, levels: 2, revives: 1, secret: 'PRIVATE' };
    expect(JSON.stringify(cardCopy(stats))).not.toContain(stats.secret);
    expect(cardCopy(stats).detail).toContain('使用復活');
    expect(cardCopy({ ...stats, revives: 0 }).detail).toContain('零復活');
    expect(cardCopy({ mode: 'topic', correct: 3, total: 8, stars: 1 }).value).toBe('3 / 8');
    expect(cardCopy({ mode: 'friends', players: 4, tied: true, rank: 1, score: 50 }).detail).toContain('和局');
    expect(cardCopy({ mode: 'ranked', players: 2, tied: false, rank: 2, score: 100 }).detail).toContain('第 2 名');
  });
});

describe('question beat', () => {
  it('changes once per whole second and when time runs out', () => {
    expect(stageBeat(4_950, 10_000)).toEqual({ seconds: 5, expired: false });
    expect(sameBeat(stageBeat(4_950, 10_000), stageBeat(4_050, 10_000))).toBe(true);
    expect(sameBeat(stageBeat(4_050, 10_000), stageBeat(3_950, 10_000))).toBe(false);
    expect(stageBeat(0, 10_000)).toEqual({ seconds: 0, expired: true });
    expect(stageBeat(Number.NaN, 10_000).expired).toBe(true);
    // an invalid limit still lets the answer through until the deadline passes
    expect(stageBeat(2_000, 0)).toEqual({ seconds: 0, expired: false });
  });
});
