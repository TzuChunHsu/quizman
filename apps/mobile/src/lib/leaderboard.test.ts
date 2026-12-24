import { describe, expect, it } from 'vitest';
import {
  chaseText,
  earnedRankings,
  myRankPath,
  myRankUpdatedText,
  placeLabel,
  PURE_NOTE,
  ratingLine,
  topNameLeast,
  topStrips,
} from './leaderboard.logic';

describe('own leaderboard rank (NEW-UI-10)', () => {
  it('builds the path for each board (no public topic board since 2026Q4)', () => {
    expect(myRankPath('ranked', 'TEXT_ENTRY')).toBe(
      '/v1/me/leaderboard-rank?board=ranked&answerMode=TEXT_ENTRY&precision=bounded',
    );
    expect(myRankPath('classic', 'MULTIPLE_CHOICE')).toBe(
      '/v1/me/leaderboard-rank?board=classic&answerMode=MULTIPLE_CHOICE',
    );
  });

  it('explains the PURE rule in the new currency name', () => {
    expect(PURE_NOTE).toContain('PURE');
    expect(PURE_NOTE).toContain('汪鑽');
  });
});

describe('when a place was last updated', () => {
  it('shows the snapshot time for places below the top 1,000 and nothing for live places', () => {
    const asOf = '2026-12-11T06:05:00.000Z';
    const d = new Date(asOf);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    expect(myRankUpdatedText({ rank: 1500, rankAsOf: asOf, rankRealtime: false })).toBe(
      `名次更新於 ${hhmm}（前 1,000 名即時更新，其他每 5 分鐘更新）`,
    );
    expect(myRankUpdatedText({ rank: 12, rankAsOf: asOf, rankRealtime: true })).toBeNull();
    expect(myRankUpdatedText({ rank: 12 })).toBeNull();
    expect(myRankUpdatedText(null)).toBeNull();
    expect(myRankUpdatedText({ rank: 1500, rankAsOf: 'nope', rankRealtime: false })).toBeNull();
  });
});

describe('bounded rank presentation', () => {
  it('never presents a rank floor as an exact place', () => {
    expect(placeLabel(1001, true)).toBe('1,000+');
    expect(placeLabel(1316)).toBe('1,316');
  });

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

describe('the bar with the own place', () => {
  const board = Array.from({ length: 100 }, (_, i) => ({ rank: i + 1, rating: 2000 - i * 10 }));
  it('names the points to the place above', () => {
    expect(chaseText({ rank: 9, rating: 1912 }, board)).toBe('再 18 分追上第 8 名');
    expect(chaseText({ rank: 9, rating: 1930 }, board)).toBe('和第 8 名同分，再贏就超車');
    expect(chaseText({ rank: 1, rating: 2000 }, board)).toBe('榜首是你，守住這一席');
  });
  it('names the way into the top 100 only when it is near', () => {
    expect(chaseText({ rank: 130, rating: 960, topPct: 12 }, board)).toBe('再 51 分進前 100 名');
    expect(chaseText({ rank: 900, rating: 700, topPct: 48 }, board)).toBe('約前 48%');
    expect(chaseText({ rank: 1001, rankFloor: true, rating: 700 }, board)).toBe('再打幾場，往上衝');
  });
  it('never promises a wrong gap when the board is older than the own place', () => {
    expect(chaseText({ rank: 9, rating: 1960, topPct: 1 }, board)).toBe('約前 1%');
    expect(chaseText({ rank: 9, rating: 1912, topPct: 1 }, [])).toBe('約前 1%');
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
