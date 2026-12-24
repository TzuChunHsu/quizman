import { describe, expect, it } from 'vitest';
import {
  chaseText,
  earnedRankings,
  ownStanding,
  playersOn,
  ratingLine,
  topNameLeast,
  topStrips,
  type Ladder,
} from './leaderboard.logic';

describe('rank badges', () => {
  it('uses earned, known rank badges only, never a guest or unplayed rating', () => {
    expect(
      earnedRankings(
        [
          { tier: 'BRONZE', games: 0 },
          { tier: 'UNKNOWN', games: 3 },
        ],
        false,
      ),
    ).toEqual([]);
    expect(earnedRankings([{ tier: 'BRONZE', games: 5 }], true)).toEqual([]);
    expect(earnedRankings([{ tier: 'SILVER', games: 1 }], false)).toEqual([{ tier: 'SILVER', games: 1 }]);
  });
});

describe('the own place, worked out on the phone', () => {
  const ladder: Ladder = [
    [1950, 1],
    [1730, 2],
    [1400, 1],
    [1042, 30],
    [990, 5],
  ];
  const entries = [
    { rank: 1, name: '小籠包王', rating: 1950 },
    { rank: 2, name: '阿哲', rating: 1730 },
    { rank: 3, name: '夜貓考官', rating: 1730 },
    { rank: 4, name: '柯基隊長', rating: 1400 },
  ];
  const board = { entries, ladder };
  const place = (rating: number, name = '柯基隊長') => ownStanding({ rating, games: 5 }, name, board)?.rank;

  it('counts who is above, and takes the row with their name when ratings are equal', () => {
    expect(place(1950, '小籠包王')).toBe(1);
    expect(place(1730, '阿哲')).toBe(2);
    expect(place(1730, '夜貓考官')).toBe(3);
    expect(place(1042)).toBe(5);
    // a rating the board does not know yet: the match ended after it was read
    expect(place(1000)).toBe(35);
    expect(place(2000)).toBe(1);
    expect(playersOn(ladder)).toBe(39);
  });

  it('has no place before the first ranked game or without the numbers', () => {
    expect(ownStanding(undefined, 'a', board)).toBeNull();
    expect(ownStanding({ rating: 1000, games: 0 }, 'a', board)).toBeNull();
    expect(ownStanding({ rating: 1000, games: 3 }, 'a', { entries })).toBeNull();
    expect(ownStanding({ rating: 1000, games: 3 }, 'a', undefined)).toBeNull();
  });

  it('names the points to the next place above', () => {
    expect(chaseText({ rank: 1, rating: 1950 }, ladder)).toBe('榜首是你，守住這一席');
    expect(chaseText({ rank: 2, rating: 1730 }, ladder)).toBe('再 220 分追上第 1 名');
    expect(chaseText({ rank: 3, rating: 1730 }, ladder)).toBe('和第 2 名同分，再贏就超車');
    expect(chaseText({ rank: 5, rating: 1042 }, ladder)).toBe('再 358 分追上第 4 名');
    expect(chaseText({ rank: 35, rating: 1000 }, ladder)).toBe('再 42 分追上第 5 名');
    expect(chaseText({ rank: 1, rating: 2000 }, ladder)).toBe('榜首是你，守住這一席');
  });
});

describe('the first three plates', () => {
  it('get smaller from one to the next, and what stands on each fits between its lines', () => {
    for (const [w, h] of [
      [390, 844],
      [360, 640],
      [320, 568],
    ] as const) {
      const strips = topStrips(w, h);
      strips.forEach((x, i) => {
        if (i) expect(x.height).toBeLessThan(strips[i - 1]!.height);
        const title = i ? 18 : 22;
        const least = topNameLeast(x, title);
        const room = x.height - 6;
        expect(Math.ceil(x.name * 1.22) + title + ratingLine(x.rating)).toBeLessThanOrEqual(room);
        expect(2 * Math.ceil(least * 1.22) + title + ratingLine(x.rating)).toBeLessThanOrEqual(room);
      });
    }
  });
});
