import { describe, it, expect } from 'vitest';
import {
  bestRun,
  countdownCue,
  stageTime,
  cardCopy,
  matchFacts,
  playerCardCopy,
  sameBeat,
  soloFacts,
  stageBeat,
} from './stage.logic';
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
    expect(cardCopy({ ...stats, ten: true }).detail).toBe('');
    expect(cardCopy({ mode: 'topic', correct: 3, total: 8, stars: 1 }).value).toBe('3 / 8');
    expect(cardCopy({ mode: 'topic', score: 980, correct: 7, total: 8, stars: 2 })).toEqual({
      title: '主題挑戰',
      value: '980',
      unit: '分',
      detail: '獲得 2 顆星',
    });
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

it('shares the friend code with permitted stats and never hides them behind ranked participation', () => {
  const profile = {
    nickname: '柯基王',
    friendCode: 'ABCD-EFGH',
    level: 20,
    rank: '黃金 · 12 勝 3 敗',
    stats: { correct: 215, bestStreak: 0 },
    achievements: 7,
    collection: { owned: 3, total: 10 },
    title: '快答王',
  };
  const publicCard = playerCardCopy(['nickname', 'level', 'rank', 'achievements'], profile);
  expect(publicCard).toEqual({
    title: '柯基王',
    value: 'ABCD-EFGH',
    unit: '好友碼',
    detail: 'Lv.20 · 黃金 · 12 勝 3 敗\n答對 215 題 · 最高連對 0\n已解鎖 7 個成就',
  });
  expect(playerCardCopy([], profile)).toEqual({ title: '玩家名片', value: 'ABCD-EFGH', unit: '好友碼', detail: '' });
});

describe('what the share card says beside the score', () => {
  const marks = [true, true, true, false, true, false, false, true, true, true];
  it('tells a solo game by its answers', () => {
    const f = soloFacts({ tag: '經典十題', won: true, right: 7, total: 10, marks, coins: 34 });
    expect(f).toEqual({
      tag: '經典十題',
      headline: '表現亮眼',
      marks,
      stats: [
        { label: '答對', value: '7 / 10' },
        { label: '正確率', value: '70%' },
        { label: '最高連對', value: '3 題' },
        { label: '賺到', value: '34 幣' },
      ],
    });
    expect(soloFacts({ tag: 'x', won: true, right: 10, total: 10 }).headline).toBe('全部答對！');
    // a reopened result does not know every answer: no half bar
    expect(soloFacts({ tag: 'x', won: false, right: 3, total: 10, marks: [true] }).marks).toBeUndefined();
    expect(soloFacts({ tag: 'x', won: false, right: 0, total: 0 }).stats[1]!.value).toBe('0%');
  });
  it('puts both sides on a match card, and never the name of the other', () => {
    const f = matchFacts({
      tag: '排位競技',
      ranked: true,
      outcome: 'win',
      rank: 1,
      players: 2,
      marks,
      theirs: { score: '4100', marks: marks.map((m) => !m) },
      moment: '第 9 題反超，領先 200 分',
      rating: { after: 1018, delta: 18, tier: '銀牌 II' },
    });
    expect(f).toMatchObject({ headline: '勝利！', moment: '第 9 題反超，領先 200 分' });
    expect(f.versus).toEqual({ score: '4100', marks: marks.map((m) => !m) });
    expect(f.stats.map((x) => x.value)).toEqual(['70%', '3 題', '銀牌 II', '1018 +18']);
    const room = matchFacts({ tag: '好友對戰', ranked: false, outcome: null, rank: 2, players: 5 });
    expect(room).toEqual({ tag: '好友對戰', headline: '第 2 名', stats: [{ label: '參賽', value: '5 人' }] });
  });
  it('counts the longest run', () => {
    expect([bestRun([]), bestRun([false]), bestRun(marks)]).toEqual([0, 0, 3]);
  });
});
