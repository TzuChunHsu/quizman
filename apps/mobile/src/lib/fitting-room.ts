import type { Wardrobe, WardrobeItem } from './experience';

export type FittingState = 'equipped' | 'locked' | 'preview' | 'default';

export function stageSelection(
  w: Wardrobe,
  slot: string,
  trying: Record<string, string | null>,
): {
  item?: WardrobeItem;
  state: FittingState;
} {
  const id = Object.hasOwn(trying, slot) ? trying[slot] : w.equipped[slot];
  const item = id ? w.items.find((i) => i.itemId === id && i.type === slot) : undefined;
  if (!item) return { state: Object.hasOwn(trying, slot) && !!w.equipped[slot] ? 'preview' : 'default' };
  return { item, state: id === w.equipped[slot] ? 'equipped' : item.owned ? 'preview' : 'locked' };
}

export function setFittingItem(w: Wardrobe, trying: Record<string, string | null>, slot: string, id: string | null) {
  if (!w.slots.includes(slot) || (id && !w.items.some((item) => item.itemId === id && item.type === slot)))
    return trying;
  const next = { ...trying };
  if ((w.equipped[slot] ?? null) === id) delete next[slot];
  else next[slot] = id;
  return next;
}
