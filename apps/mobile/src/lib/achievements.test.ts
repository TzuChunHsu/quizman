import { describe, expect, it } from 'vitest';
import { categorySummaries, inCategory, sameOrder, showcaseItems, toggleShowcase } from './achievements.logic';
import type { AchievementView } from './record.logic';

const a = (id: string, category: string, state: AchievementView['state']): AchievementView => ({
  id,
  category,
  rarity: 'common',
  hidden: false,
  title: id,
  description: '',
  state,
  progress: null,
  unlockedAt: state === 'UNLOCKED' ? '2026-12-01T00:00:00Z' : null,
});
const list = [
  a('first_exam', 'NEWCOMER', 'UNLOCKED'),
  a('first_ten_right', 'NEWCOMER', 'IN_PROGRESS'),
  a('right_100', 'KNOWLEDGE', 'UNLOCKED'),
  a('room_first', 'SOCIAL', 'LOCKED'),
];

describe('achievement categories and showcase (NEW-PROF-06)', () => {
  it('summarises categories in server order with unlocked / total', () => {
    expect(categorySummaries(list)).toEqual([
      { category: 'NEWCOMER', label: '新手', unlocked: 1, total: 2 },
      { category: 'KNOWLEDGE', label: '知識', unlocked: 1, total: 1 },
      { category: 'SOCIAL', label: '好友房', unlocked: 0, total: 1 },
    ]);
    expect(inCategory(list, 'NEWCOMER').map((x) => x.id)).toEqual(['first_exam', 'first_ten_right']);
    expect(inCategory(list, null)).toHaveLength(4);
  });

  it('toggles a pick in and out and never goes past the slot count', () => {
    expect(toggleShowcase([], 'a', 3)).toEqual(['a']);
    expect(toggleShowcase(['a', 'b'], 'a', 3)).toEqual(['b']);
    expect(toggleShowcase(['a', 'b', 'c'], 'd', 3)).toEqual(['a', 'b', 'c']);
    expect(sameOrder(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameOrder(['a', 'b'], ['b', 'a'])).toBe(false);
  });

  it('shows only unlocked achievements the list knows, in the chosen order', () => {
    expect(showcaseItems(list, ['right_100', 'room_first', 'gone', 'first_exam']).map((x) => x.id)).toEqual([
      'right_100',
      'first_exam',
    ]);
    expect(showcaseItems(list, undefined)).toEqual([]);
  });
});
