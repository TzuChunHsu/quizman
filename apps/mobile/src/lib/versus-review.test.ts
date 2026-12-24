import { describe, expect, it } from 'vitest';
import { reviewOrder, reviewRows } from './versus-review.logic';

const p = { userId: 'a', nickname: 'a', total: 0, rank: 1 };

describe('reviewRows', () => {
  it('lights the better number, and the faster average wins', () => {
    const rows = reviewRows(
      { ...p, correct: 8, bestStreak: 4, avgMs: 5200, marks: Array(10).fill(true) as boolean[] },
      { ...p, correct: 6, bestStreak: 4, avgMs: 3100 },
    );
    expect(rows).toEqual([
      { label: '答對', mine: '8/10', theirs: '6/10', better: 'mine' },
      { label: '最長連對', mine: '4', theirs: '4', better: null },
      { label: '平均作答', mine: '5.2 秒', theirs: '3.1 秒', better: 'theirs' },
    ]);
  });
  it('shows nothing for a mode that sends no detail and a dash for one missing side', () => {
    expect(reviewRows(p, p)).toEqual([]);
    expect(reviewRows({ ...p, avgMs: null }, { ...p, avgMs: 900 })[0]).toMatchObject({ mine: '—', better: null });
  });
});

describe('reviewOrder', () => {
  it('puts the winner on top, and me after a draw', () => {
    const me = { ...p, userId: 'me' };
    const rival = { ...p, userId: 'rival' };
    const ids = (a: number, b: number) => reviewOrder({ ...me, rank: a }, { ...rival, rank: b }).map((x) => x.userId);
    expect(ids(1, 2)).toEqual(['me', 'rival']);
    expect(ids(2, 1)).toEqual(['rival', 'me']);
    expect(ids(1, 1)).toEqual(['me', 'rival']);
  });
});
