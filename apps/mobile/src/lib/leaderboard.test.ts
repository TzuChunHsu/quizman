import { describe, expect, it } from 'vitest';
import { earnedRankings, myRankPath, myRankUpdatedText, placeLabel, PURE_NOTE } from './leaderboard.logic';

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
