import { describe, expect, it } from 'vitest';
import { myRankPath, myRankText, myRankUpdatedText } from './leaderboard.logic';

describe('own leaderboard rank (NEW-UI-10)', () => {
  it('builds the path for each board and waits for a topic', () => {
    expect(myRankPath('ranked', 'TEXT_ENTRY', null, 'EASY')).toBe(
      '/v1/me/leaderboard-rank?board=ranked&answerMode=TEXT_ENTRY',
    );
    expect(myRankPath('topic', 'MULTIPLE_CHOICE', null, 'EASY')).toBeNull();
    expect(myRankPath('topic', 'MULTIPLE_CHOICE', 't1', 'HARD')).toBe(
      '/v1/me/leaderboard-rank?board=topic&answerMode=MULTIPLE_CHOICE&topicId=t1&difficulty=HARD',
    );
  });

  it('says where the player stands, or that they are not on the board yet', () => {
    expect(myRankText('ranked', { rank: 12, rating: 1050, games: 3 })).toBe('你的名次：第 12 名・1050 分');
    expect(myRankText('classic', { rank: 2, score: 900, levels: 4 })).toBe('你的名次：第 2 名・900 分・4 關');
    expect(myRankText('topic', { rank: 1, correct: 9, stars: 2 })).toBe('你的名次：第 1 名・答對 9 題');
    expect(myRankText('ranked', null)).toBe('你本季還沒有上榜');
    expect(myRankText('topic', undefined)).toBe('你還沒有上榜');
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
