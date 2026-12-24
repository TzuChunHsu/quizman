import { describe, expect, it } from 'vitest';
import {
  leftoverTitle,
  luckText,
  nextMission,
  endsInText,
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
  chest: {
    reward: { coins: 100, gems: 3 },
    designatedItem: null,
    needs: 2,
    luck: [],
    unlocked: false,
    claimed: false,
    claimable: false,
  },
  gemsLinkedOnly: false,
});

describe('missions view', () => {
  it('names what is left of the last period, and the chances of the chest', () => {
    expect(leftoverTitle(board([]))).toBe('昨天還沒領的');
    expect(leftoverTitle(board([], 'W:2026-W50'))).toBe('上週還沒領的');
    expect(
      luckText([
        { times: 5, pct: 5 },
        { times: 2, pct: 25 },
      ]),
    ).toBe('25% 變 2 倍，5% 變 5 倍');
    expect(luckText([])).toBe('');
  });
  it('points at the unfinished mission that is closest to done', () => {
    const far = m('far', { progress: 1, target: 10 });
    const near = m('near', { progress: 2, target: 3 });
    const done = m('done', { progress: 3, target: 3, completed: true });
    expect(nextMission(board([far, done, near]))?.missionId).toBe('near');
    expect(nextMission(board([done]))).toBeUndefined();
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
});

describe('the badge', () => {
  it('is empty without missions and stops at 9+', () => {
    expect(missionsBadge(0)).toBeNull();
    expect(missionsBadge(3)).toBe('3');
    expect(missionsBadge(12)).toBe('9+');
  });
});
