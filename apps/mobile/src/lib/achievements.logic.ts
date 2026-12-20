/** Achievement list, categories and showcase picking (NEW-PROF-06). Pure, unit-tested in achievements.test.ts. */
import { sortAchievements, type AchievementView, type AwardsView } from './record.logic';

export const CATEGORY_LABEL: Record<string, string> = {
  NEWCOMER: '新手',
  KNOWLEDGE: '知識',
  CLASSIC: '經典',
  TOPIC: '主題',
  RANKED: '排位',
  SOCIAL: '好友房',
  GROWTH: '長期成長',
  COLLECTION: '收藏',
};

export const STATE_LABEL: Record<AchievementView['state'], string> = {
  UNLOCKED: '已解鎖',
  IN_PROGRESS: '進行中',
  LOCKED: '未開始',
};

export interface CategorySummary {
  category: string;
  label: string;
  unlocked: number;
  total: number;
}

/** Categories in the order the server lists achievements, with unlocked / total for each. */
export function categorySummaries(list: AchievementView[]): CategorySummary[] {
  const out = new Map<string, CategorySummary>();
  for (const a of list) {
    const c = out.get(a.category) ?? {
      category: a.category,
      label: CATEGORY_LABEL[a.category] ?? a.category,
      unlocked: 0,
      total: 0,
    };
    c.total++;
    if (a.state === 'UNLOCKED') c.unlocked++;
    out.set(a.category, c);
  }
  return [...out.values()];
}

export function inCategory(list: AchievementView[], category: string | null): AchievementView[] {
  return category === null ? list : list.filter((a) => a.category === category);
}

/** Tap on an unlocked achievement: take it out if shown, add it at the end if a slot is free, else no change. */
export function toggleShowcase(selected: string[], id: string, slots: number): string[] {
  if (selected.includes(id)) return selected.filter((x) => x !== id);
  return selected.length < slots ? [...selected, id] : selected;
}

/** The showcase as achievements, in the player's order; ids the list does not have (or not unlocked) drop out. */
export function showcaseItems(list: AchievementView[], ids: string[] | undefined): AchievementView[] {
  const byId = new Map(list.map((a) => [a.id, a]));
  return (ids ?? []).flatMap((id) => {
    const a = byId.get(id);
    return a && a.state === 'UNLOCKED' ? [a] : [];
  });
}

export const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Lock account-only gifts without taking ordinary earned rewards away from guests. */
export const needsAchievementLink = (a: AchievementView, guest: boolean) => guest && (a.reward?.gems ?? 0) > 0;

export type AchievementStatusFilter = 'all' | 'unlocked' | 'locked';

export function listedAchievements(
  list: AchievementView[],
  category: string | null,
  limit: number,
  guest: boolean,
  status: AchievementStatusFilter = 'all',
) {
  const matching = inCategory(list, category);
  const sorted = sortAchievements(
    status === 'all' ? matching : matching.filter((a) => (a.state === 'UNLOCKED') === (status === 'unlocked')),
  );
  const actionable = (a: AchievementView) => Number(!!a.claimable && !needsAchievementLink(a, guest));
  sorted.sort((a, b) => actionable(b) - actionable(a));
  return { items: sorted.slice(0, limit), total: sorted.length };
}

/** Apply only confirmed claims to the local view while the authoritative refresh runs. */
export function claimConfirmed(view: AwardsView, ids: readonly string[], at: string): AwardsView {
  const paid = new Set(ids);
  const achievements = view.achievements.map((a) =>
    paid.has(a.id) && (a.claimable || !a.claimedAt) ? { ...a, claimable: false, claimedAt: a.claimedAt ?? at } : a,
  );
  return { ...view, achievements, claimableCount: achievements.filter((a) => a.claimable).length };
}
