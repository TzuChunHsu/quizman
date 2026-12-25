import { describe, expect, it } from 'vitest';
import {
  MissionDefZ,
  dailyPeriodKey,
  dealMissions,
  luckyTimes,
  missionCounts,
  missionDoable,
  missionEffort,
  missionNeedsFriend,
  seededRandom,
  weeklyPeriodKey,
  type MissionDef,
} from './missions';

const def = (missionId: string, over: Partial<MissionDef> = {}): MissionDef =>
  MissionDefZ.parse({
    missionId,
    period: 'DAILY',
    title: missionId,
    metric: 'games',
    target: 1,
    reward: { coins: 10 },
    ...over,
  });

describe('missionCounts', () => {
  it('counts an ANY mission for every mode and a scoped mission only for its own mode', () => {
    const e = { mode: 'CLASSIC' as const, increments: { games: 1, correct: 7 } };
    expect(missionCounts({ metric: 'games', scope: 'ANY' }, e)).toBe(1);
    expect(missionCounts({ metric: 'correct', scope: 'CLASSIC' }, e)).toBe(7);
    expect(missionCounts({ metric: 'correct', scope: 'RANKED' }, e)).toBe(0);
    expect(missionCounts({ metric: 'rankedWins', scope: 'ANY' }, e)).toBe(0);
  });

  it('never counts a zero or negative increment', () => {
    expect(missionCounts({ metric: 'games', scope: 'ANY' }, { mode: null, increments: { games: 0 } })).toBe(0);
    expect(missionCounts({ metric: 'games', scope: 'ANY' }, { mode: null, increments: { games: -3 } })).toBe(0);
  });
});

describe('dealMissions', () => {
  const pool = [
    def('a', { metric: 'games' }),
    def('b', { metric: 'games' }),
    def('c', { metric: 'correct' }),
    def('d', { metric: 'topicStars', scope: 'TOPIC' }),
    def('e', { metric: 'rankedWins', scope: 'RANKED' }),
  ];

  it('deals the same board for the same seed, whatever order the pool comes in', () => {
    const one = dealMissions(pool, 3, seededRandom(42)).map((m) => m.missionId);
    const two = dealMissions([...pool].reverse(), 3, seededRandom(42)).map((m) => m.missionId);
    expect(one).toEqual(two);
    expect(one).toHaveLength(3);
  });

  it('never deals the same mission twice or two missions of the same metric and scope', () => {
    for (let seed = 1; seed < 200; seed++) {
      const board = dealMissions(pool, 4, seededRandom(seed));
      expect(new Set(board.map((m) => m.missionId)).size).toBe(board.length);
      expect(new Set(board.map((m) => `${m.metric}/${m.scope}`)).size).toBe(board.length);
    }
  });

  it('goes from easy to hard, so the first mission is done in a game or two', () => {
    const wide = [1, 2, 3, 5, 9].flatMap((target) =>
      (['ANY', 'CLASSIC', 'TOPIC'] as const).map((scope) =>
        def(`g-${scope.toLowerCase()}-${target}`, { scope, target }),
      ),
    );
    for (let seed = 1; seed < 200; seed++) {
      const [a, b, c] = dealMissions(wide, 3, seededRandom(seed)).map(missionEffort);
      expect(a).toBeLessThanOrEqual(1.5);
      expect(b).toBeLessThanOrEqual(3);
      expect(c).toBeLessThanOrEqual(4);
    }
    // a pool with nothing easy still fills the board
    expect(
      dealMissions([def('x', { target: 9 }), def('y', { target: 9, metric: 'correct' })], 2, seededRandom(3)),
    ).toHaveLength(2);
  });

  it('stops when the pool runs out', () => {
    expect(dealMissions([def('only')], 3, seededRandom(1))).toHaveLength(1);
    expect(dealMissions([], 3, seededRandom(1))).toEqual([]);
  });
});

describe('MissionDefZ', () => {
  it('rejects unknown metrics, extra fields and targets out of range', () => {
    expect(MissionDefZ.safeParse({ ...def('x'), metric: 'score' }).success).toBe(false);
    expect(MissionDefZ.safeParse({ ...def('x'), price: 1 }).success).toBe(false);
    expect(MissionDefZ.safeParse({ ...def('x'), target: 0 }).success).toBe(false);
  });

  it('fills defaults for scope, weight and guests', () => {
    expect(def('x')).toMatchObject({ scope: 'ANY', weight: 10, guests: true, description: '' });
  });
});

describe('period keys', () => {
  it('separates daily and weekly boards', () => {
    expect(dailyPeriodKey('2027-01-06')).toBe('D:2027-01-06');
    expect(weeklyPeriodKey('2027-W01')).toBe('W:2027-W01');
  });
});

describe('missionDoable', () => {
  const world = (over: Partial<{ provider: string; survival: boolean; ranked: boolean }> = {}) => ({
    global: { modeEnabled: { CLASSIC: true, TOPIC: true, ROOM: true, RANKED: over.ranked ?? true } },
    flags: { rewardedAds: true, categorySurvival: over.survival ?? true },
    shop: { ads: { provider: over.provider ?? 'admob' } },
  });
  it('drops what ads, a closed mode or a closed game would make impossible', () => {
    expect(missionDoable({ metric: 'rewardedAds', scope: 'ANY' }, world())).toBe(true);
    expect(missionDoable({ metric: 'rewardedAds', scope: 'ANY' }, world({ provider: 'none' }))).toBe(false);
    expect(missionDoable({ metric: 'freeRevives', scope: 'ANY' }, world({ provider: 'none' }))).toBe(false);
    expect(missionDoable({ metric: 'survivalGames', scope: 'ANY' }, world({ survival: false }))).toBe(false);
    expect(missionDoable({ metric: 'rankedWins', scope: 'ANY' }, world({ ranked: false }))).toBe(false);
    expect(missionDoable({ metric: 'games', scope: 'RANKED' }, world({ ranked: false }))).toBe(false);
    expect(missionDoable({ metric: 'games', scope: 'ANY' }, world({ ranked: false, provider: 'none' }))).toBe(true);
  });
});

describe('missions that depend on somebody else', () => {
  it('names the ones that need a friend, and never deals an opponent streak', () => {
    expect(missionNeedsFriend({ metric: 'roomGames', scope: 'ANY' })).toBe(true);
    expect(missionNeedsFriend({ metric: 'survivalGames', scope: 'ANY' })).toBe(true);
    expect(missionNeedsFriend({ metric: 'games', scope: 'ROOM' })).toBe(true);
    expect(missionNeedsFriend({ metric: 'rankedWins', scope: 'ANY' })).toBe(false);
    const world = {
      global: { modeEnabled: { CLASSIC: true, TOPIC: true, RANKED: true, ROOM: true } },
      flags: { categorySurvival: true, rewardedAds: true },
      shop: { ads: { provider: 'admob' } },
    };
    expect(missionDoable({ metric: 'streakBreaks', scope: 'ANY' }, world)).toBe(false);
    expect(missionDoable({ metric: 'rankedWins', scope: 'ANY' }, world)).toBe(true);
  });
});

describe('the luck of the daily chest', () => {
  it('pays as often as it says', () => {
    const luck = [
      { times: 5, pct: 5 },
      { times: 2, pct: 25 },
    ];
    const got = Array.from({ length: 100 }, (_, i) => luckyTimes(luck, i));
    expect(got.filter((t) => t === 5)).toHaveLength(5);
    expect(got.filter((t) => t === 2)).toHaveLength(25);
    expect(got.filter((t) => t === 1)).toHaveLength(70);
    expect(luckyTimes([], 3)).toBe(1);
    expect(luckyTimes(undefined, 3)).toBe(1);
  });
});
