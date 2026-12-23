/**
 * 儲值與禮包 page (docs/MONETIZATION_PLAN.md): sorts what `GET /v1/shop` returned into 首儲大禮包, 俱樂部月卡, the
 * limited packs and the 汪鑽 packs. The 汪鑽 a product always grants come from the server's SKU mapping; the extras
 * from the published config. The reference price (NT$) shows until the store answers with its own localised price.
 */
import type { CosmeticArt } from './cosmetics.logic';

export interface StoreItem {
  itemId: string;
  type: string;
  name: string;
  assetId: string;
  art?: CosmeticArt | null;
  /** the buyer has it already; `pays` is what the pack gives instead */
  owned?: boolean;
  pays?: { currency: 'gems' | 'coins'; amount: number } | null;
}
export interface GemPackRow {
  platform: string;
  product_id: string;
  gems: number;
  recommended?: boolean;
  extras?: {
    kind: 'STARTER' | 'CLUB_PASS' | 'GEM_PACK' | 'BUNDLE';
    label: string;
    note?: string;
    credits: number;
    /** older servers leave these out */
    bonusGems?: number;
    coins?: number;
    refTwd?: number;
    itemIds: string[];
    items?: StoreItem[];
    cdn?: string;
    passDays: number;
    /** 0 = no limit */
    purchaseLimit?: number;
  } | null;
}

export function referencePrice(row: GemPackRow): string | null {
  return row.extras?.refTwd ? `NT$${row.extras.refTwd.toLocaleString('en-US')}` : null;
}

/** What one purchase puts in the wallet right away. */
export const gemsNow = (row: GemPackRow) => row.gems + (row.extras?.bonusGems ?? 0);

/** Everything a pass pays when each day is claimed. */
export function passTotal(row: GemPackRow, daily: { dailyGems: number; dailyCoins: number }) {
  const days = row.extras?.passDays ?? 0;
  return { gems: gemsNow(row) + daily.dailyGems * days, coins: daily.dailyCoins * days };
}

export function sortStore(rows: readonly GemPackRow[], platform: string) {
  const mine = rows.filter((r) => r.platform === platform);
  const kind = (r: GemPackRow) => r.extras?.kind ?? 'GEM_PACK';
  return {
    starter: mine.find((r) => kind(r) === 'STARTER') ?? null,
    club: mine.find((r) => kind(r) === 'CLUB_PASS') ?? null,
    bundles: mine.filter((r) => kind(r) === 'BUNDLE').sort((a, b) => a.gems - b.gems),
    packs: mine.filter((r) => kind(r) === 'GEM_PACK').sort((a, b) => a.gems - b.gems),
  };
}

/** What a store delivery changes: refetched after a purchase, a refund or a recovery. */
export const STORE_QUERY_KEYS = ['shop', 'me', 'credits', 'liveops', 'inventory'] as const;
