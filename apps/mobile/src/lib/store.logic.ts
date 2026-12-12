/**
 * 儲值與禮包 page (docs/MONETIZATION_PLAN.md): sorts what `GET /v1/shop` returned into 破冰首儲包, 俱樂部月卡 and the
 * 汪鑽 packs. The 汪鑽 a product grants come from the server's SKU mapping; the extras (靈感, items, pass days) from the
 * published config. Prices shown before the store answers are the Owner's reference prices in NT$ (2026Q4 spec);
 * the platform's own localised price replaces them once App Store / Google Play return the product (BLOCKED until
 * the products exist there).
 */
export interface GemPackRow {
  platform: string;
  product_id: string;
  gems: number;
  recommended?: boolean;
  extras?: {
    kind: 'STARTER' | 'CLUB_PASS';
    label: string;
    credits: number;
    itemIds: string[];
    passDays: number;
  } | null;
}

/** Reference prices (NT$) from the 2026Q4 spec: 100 汪鑽 ≈ NT$33. */
export const REFERENCE_TWD_BY_GEMS: Record<number, number> = { 100: 33, 330: 100, 600: 170, 1250: 330, 2700: 670 };
export const REFERENCE_TWD_BY_KIND = { STARTER: 33, CLUB_PASS: 120 } as const;

export function referencePrice(row: GemPackRow): string | null {
  const twd = row.extras ? REFERENCE_TWD_BY_KIND[row.extras.kind] : REFERENCE_TWD_BY_GEMS[row.gems];
  return twd ? `NT$${twd}` : null;
}

/** Bonus versus the 100-汪鑽 base rate, e.g. 600 for NT$170 → 「多送 16%」; null for the base pack or no price. */
export function bonusText(row: GemPackRow): string | null {
  const twd = REFERENCE_TWD_BY_GEMS[row.gems];
  if (!twd || row.extras) return null;
  const base = (twd / 33) * 100;
  const pct = Math.round((row.gems / base - 1) * 100);
  return pct >= 1 ? `多送 ${pct}%` : null;
}

export function sortStore(rows: readonly GemPackRow[], platform: string) {
  const mine = rows.filter((r) => r.platform === platform);
  return {
    starter: mine.find((r) => r.extras?.kind === 'STARTER') ?? null,
    club: mine.find((r) => r.extras?.kind === 'CLUB_PASS') ?? null,
    packs: mine.filter((r) => !r.extras).sort((a, b) => a.gems - b.gems),
  };
}

/** Item ids → player-facing names for the extras line; unknown ids show as 「限定造型」. */
const ITEM_NAMES: Record<string, string> = { 'frame-geo-neon-corgi': '頭像框「幾何霓虹柯基」' };
export const itemName = (id: string) => ITEM_NAMES[id] ?? '限定造型';
