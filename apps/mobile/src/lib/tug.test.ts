import { describe, expect, it } from 'vitest';
import { heaveBeat, hitTug, ropeSegments, stepTug, TUG_START, tugPose, type TugWorld } from './tug.logic';

const run = (w: TugWorld, seconds: number, rest: number, phase: 'heave' | 'result') => {
  for (let i = 0; i < seconds * 24; i++) w = stepTug(w, 1 / 24, rest, phase, false);
  return w;
};

describe('tug of war', () => {
  it('settles where the scores are', () => {
    expect(run(TUG_START, 4, -30, 'result').x).toBeCloseTo(-30, 0);
  });
  it('a reveal drags the rope to the winner and the loser is the one pulled off balance', () => {
    const hit = hitTug(TUG_START, 'mine', 3);
    expect(stepTug(hit, 1 / 24, 0, 'result', false).x).toBeLessThan(-5);
    expect([3, 4]).toContain(tugPose('mine', hit, 'result', false));
    expect(tugPose('theirs', hit, 'result', false)).toBe(5);
  });
  it('the animals take turns heaving, and the one heaving is the one the rope moves to', () => {
    for (let t = 0; t < 4; t += 0.05) {
      const w = { ...TUG_START, t };
      const mine = tugPose('mine', w, 'heave', false);
      const theirs = tugPose('theirs', w, 'heave', false);
      expect(mine >= 3 && mine <= 4 && theirs >= 3 && theirs <= 4).toBe(false);
      if (heaveBeat(t, false) === -1) expect(mine).toBeGreaterThanOrEqual(3);
    }
  });
  it('never breaks: every piece starts where the last one ended and both ends stay at the grips', () => {
    const s = ropeSegments({ x: 40, y: 50 }, { x: 200, y: 64 }, { shake: 4, sag: 3, t: 1.23 });
    const end = (p: (typeof s)[number], way: 1 | -1) => {
      const r = (p.turn * Math.PI) / 180;
      const mid = p.left + p.length / 2;
      return [mid + (way * p.length * Math.cos(r)) / 2, p.top + (way * p.length * Math.sin(r)) / 2] as const;
    };
    expect(end(s[0]!, -1)[0]).toBeCloseTo(40);
    expect(end(s.at(-1)!, 1)[1]).toBeCloseTo(64);
    for (let i = 1; i < s.length; i++) expect(end(s[i]!, -1)[1]).toBeCloseTo(end(s[i - 1]!, 1)[1]);
  });
});
