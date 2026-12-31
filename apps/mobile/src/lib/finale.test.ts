import { describe, expect, it } from 'vitest';
import { duelComeback, finaleDelay, FINALE_MS, quizComeback, soloFinish } from './finale.logic';
import { closeLossReason, rankedReason, soloReason } from './one-more.logic';
import { countdownCue } from './stage.logic';
import { audioScene } from './music-scenes.logic';
import type { RevealedPlayer } from './gameplay-feedback.logic';
import type { RatingReceipt } from './ranked-result.logic';

const p = (userId: string, points: number, total: number): RevealedPlayer => ({
  userId,
  points,
  total,
  streak: 0,
  correct: points > 0,
});

describe('the call for the last question', () => {
  it('ends exactly when the server opens it', () => {
    expect(finaleDelay(10_000, 14_000)).toBe(4_000 - FINALE_MS);
    expect(finaleDelay(10_000, 10_800)).toBe(0);
  });
  it('is left out when the question is already due or the time is unknown', () => {
    expect(finaleDelay(10_000, 10_200)).toBeNull();
    expect(finaleDelay(10_000, 9_000)).toBeNull();
    expect(finaleDelay(10_000, undefined)).toBeNull();
  });
  it('turns the closing ticks into a heartbeat', () => {
    expect(countdownCue(4, 3, false, true)).toBe('heartbeat');
    expect(countdownCue(4, 3, false)).toBe('countdown_tick');
    expect(countdownCue(1, 0, false, true)).toBe('timeout');
    expect(countdownCue(4, 3, true, true)).toBeNull();
  });
  it('plays the final score in a solo game too', () => {
    expect(audioScene('run', '/run/1', null, null, { path: '/run/1', phase: 'final' })).toBe('final');
    expect(audioScene('run', '/run/1', null, null, null)).toBe('solo');
    expect(audioScene('run', '/run/1', null, '/run/1', { path: '/run/1', phase: 'final' })).toBe('results');
  });
});

describe('a comeback', () => {
  it('needs to have been behind before the last question and alone in front after it', () => {
    expect(quizComeback([p('me', 2000, 6000), p('a', 0, 5000)], 'me')).toBe(true);
    expect(quizComeback([p('me', 1000, 6000), p('a', 0, 5000)], 'me')).toBe(false); // level before
    expect(quizComeback([p('me', 1000, 5000), p('a', 0, 5000)], 'me')).toBe(false); // a tie is no win
    expect(quizComeback([p('me', 2000, 6000), p('a', 0, 5000), p('b', 2000, 6500)], 'me')).toBe(false);
    expect(quizComeback([p('me', 2000, 6000), p('a', 0, 5000)], 'a')).toBe(false);
    expect(quizComeback([p('me', 2000, 6000)], 'me')).toBe(false);
  });
  it('in 極限攻防 means losing the first round and winning the match by playing', () => {
    const d = { winner: 'me', endReason: 'LEGS', legWinners: ['a', 'me', 'me'] };
    expect(duelComeback(d, 'me')).toBe(true);
    expect(duelComeback({ ...d, legWinners: ['me', 'a', 'me'] }, 'me')).toBe(false);
    expect(duelComeback({ ...d, endReason: 'FORFEIT' }, 'me')).toBe(false);
    expect(duelComeback({ ...d, winner: 'a' }, 'me')).toBe(false);
  });
});

describe('a solo finish', () => {
  it('celebrates a clean sheet or a star won on the last answer', () => {
    expect(soloFinish(true, 10, 10, [6, 8, 10])).toBe('全部答對！');
    expect(soloFinish(true, 6, 10, [6, 8, 10])).toBe('壓線過關！');
    expect(soloFinish(true, 8, 10, [6, 8, 10])).toBe('壓線 2 星！');
    expect(soloFinish(true, 7, 10, [6, 8, 10])).toBeNull();
    expect(soloFinish(false, 8, 10, [6, 8, 10])).toBeNull();
  });
});

describe('the reason for one more game', () => {
  const place = (tier: string, pointsToNext: number | null) => ({ rating: 1190, tier, progressPct: 90, pointsToNext });
  const receipt = (over: Partial<RatingReceipt> = {}): RatingReceipt => ({
    before: place('SILVER', 26),
    after: place('SILVER', 10),
    parts: [{ code: 'BASE', points: 16 }],
    streak: 0,
    winPoints: 16,
    ...over,
  });
  it('counts the wins to the next tier and never promises one', () => {
    expect(rankedReason(receipt())).toMatch(/^再贏一場就有機會升/);
    expect(rankedReason(receipt({ streak: 3 }))).toMatch(/^3 連勝中，再贏一場就有機會升/);
    expect(rankedReason(receipt({ after: place('SILVER', 40) }))).toMatch(/^大約再贏 3 場升/);
  });
  it('falls back to the streak, a lost tier or a close game, and otherwise says nothing', () => {
    const far = place('SILVER', 200);
    expect(rankedReason(receipt({ after: far, streak: 4 }))).toBe('4 連勝中，再贏一場！');
    expect(rankedReason(receipt({ after: far, streak: 2 }))).toBe('2 連勝中，再贏一場開始有連勝加分');
    expect(rankedReason(receipt({ before: place('GOLD', 90), after: far }))).toBe('贏回來，段位就回來');
    expect(rankedReason(receipt({ after: far, parts: [{ code: 'CLOSE', points: 2 }] }))).toBe('只差一點就贏了');
    expect(rankedReason(receipt({ after: far }))).toBeNull();
    expect(rankedReason(receipt({ after: place('LEGEND', null) }))).toBeNull();
  });
  it('names a close friend-room loss and the next star', () => {
    expect(closeLossReason(4200, 5000, 1000)).toBe('只差 800 分');
    expect(closeLossReason(3000, 5000, 1000)).toBeNull();
    expect(closeLossReason(5000, 5000, 1000)).toBeNull();
    expect(soloReason(5, 10, [6, 8, 10])).toBe('再多對 1 題就有 1 星');
    expect(soloReason(8, 10, [6, 8, 10])).toBe('再多對 2 題就有 3 星');
    expect(soloReason(3, 10, [6, 8, 10])).toBeNull();
    expect(soloReason(9, 10, [])).toBe('再多對 1 題就全對');
    expect(soloReason(10, 10, [])).toBeNull();
  });
});
