import { describe, expect, it } from 'vitest';
import {
  MissionDefZ,
  dailyPeriodKey,
  dealMissions,
  missionCounts,
  missionDoable,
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
