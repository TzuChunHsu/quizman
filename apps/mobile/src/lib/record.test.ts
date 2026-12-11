import { describe, expect, it } from 'vitest';
import {
  collectionText,
  milestoneText,
  orderedScopes,
  pctText,
  scopeLabel,
  sortAchievements,
  type AchievementView,
} from './record.logic';

const labels = { MULTIPLE_CHOICE: '選擇題', TEXT_ENTRY: '打字' };
const s = (scope: string) => ({
  scope,
  games: 1,
  questions: 1,
  correct: 1,
  accuracyPct: 100,
  playMinutes: 0,
  bestScore: null,
  bestLevels: null,
  bestStreak: null,
});
const ach = (
  id: string,
  state: AchievementView['state'],
  value = 0,
  unlockedAt: string | null = null,
): AchievementView => ({
  id,
  category: 'NEWCOMER',
  rarity: 'common',
  hidden: false,
  title: id,
  description: '',
  state,
  progress: { value, target: 10 },
  unlockedAt,
});

describe('profile record formatting', () => {
  it('labels scopes and shows no record instead of 0 %', () => {
    expect(scopeLabel('ALL', labels)).toBe('全部');
    expect(scopeLabel('TOPIC:TEXT_ENTRY', labels)).toBe('主題考試・打字');
    expect(pctText(null)).toBe('尚無紀錄');
    expect(pctText(0)).toBe('0%');
  });
  it('orders scopes by mode then answer mode', () => {
    const out = orderedScopes(['RANKED', 'TOPIC:TEXT_ENTRY', 'ALL', 'TOPIC', 'TOPIC:MULTIPLE_CHOICE'].map(s));
    expect(out.map((x) => x.scope)).toEqual(['ALL', 'TOPIC', 'TOPIC:MULTIPLE_CHOICE', 'TOPIC:TEXT_ENTRY', 'RANKED']);
  });
  it('puts unlocked achievements first, newest first, then progress', () => {
    const out = sortAchievements([
      ach('locked', 'LOCKED'),
      ach('half', 'IN_PROGRESS', 5),
      ach('old', 'UNLOCKED', 10, '2026-01-01T00:00:00Z'),
      ach('new', 'UNLOCKED', 10, '2026-02-01T00:00:00Z'),
      ach('near', 'IN_PROGRESS', 9),
    ]);
    expect(out.map((a) => a.id)).toEqual(['new', 'old', 'near', 'half', 'locked']);
  });
  it('describes the next milestone tier', () => {
    expect(
      milestoneText({
        id: 'answered',
        title: '累計作答',
        value: 40,
        tiersReached: 0,
        tiers: [100],
        next: { tier: 1, target: 100, remaining: 60 },
      }),
    ).toBe('累計作答：40 / 100（第 1 階）');
    expect(
      milestoneText({ id: 'answered', title: '累計作答', value: 120, tiersReached: 1, tiers: [100], next: null }),
    ).toBe('累計作答：已全部達成（120）');
  });
});

describe('collection progress', () => {
  it('lists owned out of total per cosmetic type, and hides when there is nothing to collect', () => {
    expect(
      collectionText({
        owned: 1,
        total: 3,
        byType: [
          { type: 'frame', owned: 1, total: 2 },
          { type: 'title', owned: 0, total: 1 },
        ],
      }),
    ).toBe('收藏：1 / 3（邊框 1/2、稱號 0/1）');
    expect(collectionText(undefined)).toBeNull();
    expect(collectionText({ owned: 0, total: 0, byType: [] })).toBeNull();
  });
});
