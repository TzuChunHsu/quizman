/**
 * 造型館 sections and purchase helpers (operations-ready §5, §6). Pure; unit-tested in shop-sections.test.ts.
 * Rotation shelves come from GET /v1/shop/rotation; the permanent, event and bundle shelves from each catalog item's
 * shopSection. Prices, discounts and ownership are always the server's; nothing here invents a sale or a countdown.
 */

import type { SetItem } from './shop-catalog-query';
import { isArtType, type EquipmentArt, type CosmeticArt } from './cosmetics.logic';

export interface SectionItem {
  itemId: string;
  type: string;
  owned: boolean;
  price: number | null;
  currency: 'coins' | 'gems' | null;
  unlockOnly?: boolean;
  shopSection?: string | null;
}

/** A storefront view, not a sale/ownership rule. Filtering preserves the authoritative catalog order. */
export function currencyShelf<T extends SectionItem>(items: readonly T[], currency: SectionItem['currency']) {
  return currency === null
    ? items
    : items.filter((item) => item.currency === currency && item.price !== null && !item.unlockOnly);
}

/** The catalog shelves beside the rotation: limited events first, then bundles, then the permanent range. */
export function catalogSections<T extends SectionItem>(items: readonly T[]) {
  const by = (s: string) => items.filter((i) => i.shopSection === s && (i.price !== null || i.owned));
  return [
    { key: 'event', title: '限時活動', items: by('EVENT') },
    { key: 'bundle', title: '組合包', items: by('BUNDLE') },
    { key: 'permanent', title: '常駐商品', items: by('PERMANENT') },
  ].filter((s) => s.items.length > 0);
}

const CHANNEL: Record<string, string> = {
  SHOP: '造型館',
  DEFAULT: '預設擁有',
  ACHIEVEMENT: '成就獎勵',
  MISSION: '任務寶箱',
  EVENT: '活動',
  REDEEM: '兌換碼',
  MAIL: '官方信件',
  REFERRAL: '好友邀請',
  // the channel covers every store product with a look of its own: 首儲大禮包, 月卡, 典藏箱
  STARTER_PACK: '儲值與禮包',
  BUNDLE: '組合包',
  SEASON: '賽季獎勵',
  LEVEL: '升級獎勵',
};

/** "取得方式：商店購買、成就獎勵". Unknown channels are skipped; nothing when the server sent none. */
export function acquisitionText(channels: readonly string[] | null | undefined): string {
  const words = [...new Set((channels ?? []).map((c) => CHANNEL[c]).filter((w): w is string => !!w))];
  return words.length ? `取得方式：${words.join('、')}` : '';
}

/** The same channels as a short note under a locked item: "成就獎勵". */
export function sourceText(channels: readonly string[] | null | undefined): string {
  const word = (channels ?? []).filter((c) => c !== 'SHOP').map((c) => CHANNEL[c]);
  return word.find((w) => !!w) ?? '';
}

export type PriceState =
  | { kind: 'owned' }
  | { kind: 'unlock_only' }
  | { kind: 'not_for_sale' }
  | { kind: 'price'; price: number; currency: 'coins' | 'gems'; originalPrice?: number; pct?: number };

/** What the price corner shows. A discount is shown only when the server's rotation says so for that item today. */
export function priceState(
  i: SectionItem,
  discount?: { pct: number; price: number; originalPrice: number } | undefined,
  ownedIds?: readonly string[],
): PriceState {
  if (i.owned || ownedIds?.includes(i.itemId)) return { kind: 'owned' };
  if (i.unlockOnly) return { kind: 'unlock_only' };
  if (i.price === null || i.currency === null) return { kind: 'not_for_sale' };
  if (discount && discount.pct > 0 && discount.price < discount.originalPrice)
    return {
      kind: 'price',
      price: discount.price,
      currency: i.currency,
      originalPrice: discount.originalPrice,
      pct: discount.pct,
    };
  return { kind: 'price', price: i.price, currency: i.currency };
}

/** How short the wallet is for a price (0 when enough or unknown). */
export function shortfall(balance: number | undefined, price: number): number {
  return balance === undefined ? 0 : Math.max(0, price - balance);
}

/** Where to go when the wallet is short: 汪鑽 from the store, 柯基幣 from missions and play. */
export function lowBalanceRoute(currency: 'coins' | 'gems'): { label: string; route: '/store' | '/missions' } {
  return currency === 'gems' ? { label: '前往儲值', route: '/store' } : { label: '去做任務賺', route: '/missions' };
}

/** List and detail send disjoint variants for the same asset (e.g. still and sprite). Never mix versions. */
export function artworkForPreview(detail?: CosmeticArt, list?: CosmeticArt): CosmeticArt | undefined {
  if (!detail) return list;
  return list?.av === detail.av ? { ...detail, f: { ...list.f, ...detail.f } } : detail;
}

/** Rotation cards stay browseable without scanning the catalog. A loaded card wins if both sources have it. */
export function rotationShelfItems<T extends SectionItem>(
  catalog: readonly T[],
  rotation: readonly T[] | undefined,
  type: string | null,
): T[] {
  const result = new Map(catalog.map((item) => [item.itemId, item]));
  for (const item of rotation ?? [])
    if ((!type || item.type === type) && !result.has(item.itemId)) result.set(item.itemId, item);
  return [...result.values()];
}

/** Tell buyers where the item is worn, not just what the file looks like. */
const USE_HINT: Record<string, string> = {
  avatar: '出場、對戰計分板、好友房、玩家名片與分享圖卡。',
  frame: '跟著你的頭像，在對戰、玩家名片與分享圖卡亮相。',
  title: '在玩家名稱旁展示你獲得的稱號。',
  nameplate: '對戰雙方名牌、對決出場與戰績回顧。',
  tug_pet: '選擇題對戰拔河時，替你衝鋒的夥伴。',
  emote_pack: '對戰時傳送你的專屬表情，讓對手看見。',
  profile_background: '玩家頁和分享出去的玩家名片都會換上這張背景。',
  battle_background: '經典、主題及競技作答時的舞台，也會出現在對局分享卡。',
  vs_banner: '雙人對決進場時的專屬橫幅。',
  answer_effect: '每次答對都有專屬特效；雙人對戰可展示給對手。',
  victory_animation: '勝利結算時播放你的專屬慶祝動畫。',
  bundle: '點選單品試穿。套用整組時，同類造型只穿上最後選的一件，其餘留在衣櫃。',
};
export function cosmeticUseHint(type: string) {
  return USE_HINT[type] ?? '';
}

/** Each slot takes one item. Ignore stale choices after a catalog refresh and never send the bundle ID as equipment. */
export function bundleSelection(contents: readonly SetItem[], choices: Record<string, string>) {
  const items: Record<string, string> = {};
  for (const part of contents) {
    if (!isArtType(part.type) || part.type === 'bundle') return null;
    if (!items[part.type] || choices[part.type] === part.itemId) items[part.type] = part.itemId;
  }
  return contents.length ? items : null;
}

/** Layer a set on top of the player's current look. Only the focused item needs a detail request. */
export function tryShopLook(
  current: EquipmentArt | undefined,
  contents: readonly SetItem[],
  choices: Record<string, string>,
  focus: SetItem | undefined,
  detail: CosmeticArt | undefined,
  cdn: string | undefined,
) {
  const out: EquipmentArt = { ...current, cdn: cdn ?? current?.cdn };
  const items = bundleSelection(contents, choices);
  for (const item of focus ? [...contents, focus] : contents) {
    const { type, assetId, itemId, name } = item;
    if (!isArtType(type) || type === 'bundle' || (item !== focus && items?.[type] !== itemId)) continue;
    out[type] = { assetId: assetId ?? itemId, itemId, name, art: item === focus ? (detail ?? item.art) : item.art };
  }
  return out;
}
