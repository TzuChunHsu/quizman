import { describe, expect, it } from 'vitest';
import {
  boardTitle,
  endsInText,
  homeLine,
  missionFraction,
  missionsBadge,
  missionState,
  sortMissions,
  type BoardView,
  type MissionView,
} from './missions.logic';

const m = (id: string, p: Partial<MissionView> = {}): MissionView => ({
  missionId: id,
  title: id,
  description: '',
  metric: 'games',
  scope: 'ALL',
  target: 3,
  progress: 0,
  completed: false,
  claimed: false,
  claimable: false,
  reward: { coins: 50 },
  ...p,
});
const board = (missions: MissionView[], periodKey = 'D:2026-12-18'): BoardView => ({
  periodKey,
  endsAt: '2026-12-18T16:00:00.000Z',
  missions,
  chest: { reward: { coins: 100, gems: 3 }, designatedItem: null, unlocked: false, claimed: false, claimable: false },
  gemsLinkedOnly: false,
});

describe('missions view', () => {
  it('names boards', () => {
    expect(boardTitle(board([]), true)).toBe('今日任務');
    expect(boardTitle(board([], 'W:2026-W51'), true)).toBe('本週任務');
    expect(boardTitle(board([], 'W:2026-W50'), false)).toContain('上週');
  });
  it('says time left', () => {
    const now = Date.parse('2026-12-18T10:48:00.000Z');
    expect(endsInText('2026-12-18T16:00:00.000Z', now)).toBe('還有 5 小時 12 分');
    expect(endsInText('2026-12-20T13:00:00.000Z', now)).toBe('還有 2 天 2 小時');
    expect(endsInText('2026-12-18T10:48:30.000Z', now)).toBe('即將重置');
  });
  it('clamps progress and states', () => {
    expect(missionFraction({ progress: 5, target: 3 })).toBe(1);
    expect(missionState(m('a', { progress: 1 }))).toBe('1 / 3');
    expect(missionState(m('a', { claimable: true }))).toBe('可領取');
    expect(missionState(m('a', { claimed: true }))).toBe('已領取');
  });
  it('sorts claimable first and claimed last', () => {
    const out = sortMissions([m('c', { claimed: true }), m('u'), m('k', { claimable: true })]);
    expect(out.map((x) => x.missionId)).toEqual(['k', 'u', 'c']);
  });
  it('badge and home line', () => {
    expect(missionsBadge({ enabled: false })).toBeNull();
    expect(missionsBadge({ enabled: true, daily: null, weekly: null, previous: [], claimable: 12 })).toBe('9+');
    expect(
      homeLine({
        enabled: true,
        daily: board([m('a', { completed: true }), m('b')]),
        weekly: null,
        previous: [],
        claimable: 0,
      }),
    ).toBe('今日任務 1/2');
    expect(homeLine({ enabled: true, daily: null, weekly: null, previous: [], claimable: 2 })).toBe('2 份獎勵可以領');
  });
});
