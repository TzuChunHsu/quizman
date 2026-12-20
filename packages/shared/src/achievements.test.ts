import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENTS,
  LEGENDARY_ACHIEVEMENT_ITEMS,
  MILESTONES,
  catalogProblems,
  definitionProblems,
  milestoneAwardId,
} from './achievements';
import { REWARD_LIMITS } from './rewards';

describe('achievement and milestone definitions', () => {
  it('are well formed', () => {
    expect(definitionProblems()).toEqual([]);
  });
  it('protects all 120 distinct challenges and rejects stale definitions', () => {
    expect(ACHIEVEMENTS).toHaveLength(120);
    expect(new Set(ACHIEVEMENTS.map((a) => JSON.stringify(a.condition))).size).toBe(120);
    expect(catalogProblems(ACHIEVEMENTS.slice(0, -1))).toContain(
      'wardrobe_30: a published achievement cannot be removed',
    );
    expect(catalogProblems(ACHIEVEMENTS.map((a) => ({ ...a, version: 2 })))).toHaveLength(120);
  });
  it('keeps the 51 budgeted rewards', () => {
    expect(ACHIEVEMENTS.filter((a) => a.reward)).toHaveLength(51);
    for (const a of ACHIEVEMENTS.slice(0, 51)) {
      expect(a.reward, a.id).not.toBeNull();
      const r = a.reward!;
      if (a.rarity === 'common') {
        expect(r.coins ?? 0, a.id).toBeGreaterThanOrEqual(50);
        expect(r.coins ?? 0, a.id).toBeLessThanOrEqual(100);
        expect(r.gems ?? 0, a.id).toBe(0);
      }
      if (a.rarity === 'rare') expect((r.coins ?? 0) >= 200 || r.gems === 10, a.id).toBe(true);
      if (a.rarity === 'rare') expect(r.coins ?? 0, a.id).toBeLessThanOrEqual(300);
      if (a.rarity === 'epic') expect(r.gems === 30 || (r.items?.length ?? 0) > 0, a.id).toBe(true);
      expect(r.gems ?? 0).toBeLessThanOrEqual(REWARD_LIMITS.gems);
    }
  });
  it('give each legendary cosmetic only through its achievement', () => {
    for (const [id, item] of Object.entries(LEGENDARY_ACHIEVEMENT_ITEMS)) {
      const a = ACHIEVEMENTS.find((x) => x.id === id);
      expect(a?.rarity).toBe('legendary');
      expect(a?.reward?.items).toContain(item);
      expect(ACHIEVEMENTS.filter((x) => x.reward?.items?.includes(item)).length).toBe(1);
    }
  });
  it('reject a catalog that changes an original condition or names an unknown reward item', () => {
    const changed = ACHIEVEMENTS.map((a) =>
      a.id === 'first_ten_right' ? { ...a, condition: { ...a.condition, target: 11 } } : a,
    );
    expect(catalogProblems(changed).some((p) => p.includes('keeps its condition'))).toBe(true);
    expect(catalogProblems(ACHIEVEMENTS, { itemIds: new Set() }).some((p) => p.includes('not in the release'))).toBe(
      true,
    );
    const dropped = ACHIEVEMENTS.filter((a) => a.id !== 'room_first');
    expect(catalogProblems(dropped).some((p) => p.includes('cannot be removed'))).toBe(true);
  });
  it('milestone award ids are stable', () => {
    expect(milestoneAwardId('answered', 0)).toBe('ms:answered:1');
    expect(MILESTONES.map((m) => m.id)).toEqual(['answered', 'right', 'exams', 'ranked']);
  });
});
