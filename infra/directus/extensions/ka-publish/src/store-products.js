/**
 * Store products (儲值商品, ka_store_products): the CMS form for everything sold for real money. An approved row becomes
 * a config `shop.products` entry plus its 汪鑽 mapping for both stores. While no row is approved, the config and
 * ka_store_skus decide, as before.
 */

export const STORE_PLATFORMS = ['app_store', 'play_store'];

const int = (v) => (Number.isInteger(Number(v)) ? Number(v) : 0);
const list = (v) => (Array.isArray(v) ? v.map(String) : []);

const approved = (rows) =>
  (rows ?? [])
    .filter((r) => r.status === 'approved')
    .sort((a, b) => int(a.sort) - int(b.sort) || String(a.id).localeCompare(String(b.id)));

/** The config with the approved products in it; the same object when there are none. */
export function withStoreProducts(cfg, rows) {
  const live = approved(rows);
  if (!live.length) return cfg;
  return {
    ...cfg,
    shop: {
      ...(cfg.shop ?? {}),
      products: live.map((r) => ({
        productId: r.id,
        kind: r.kind,
        label: r.label,
        note: r.note ?? '',
        credits: int(r.credits),
        bonusGems: int(r.bonus_gems),
        coins: int(r.coins),
        refTwd: int(r.ref_twd),
        itemIds: list(r.items),
        passDays: int(r.pass_days),
        purchaseLimit: int(r.purchase_limit),
      })),
      recommendedProductIds: live
        .filter((r) => r.recommended)
        .slice(0, 3)
        .map((r) => r.id),
    },
  };
}

/** The 汪鑽 mapping of both stores; a product's own row wins over an older ka_store_skus row. */
export function storeSkusOf(skus, rows) {
  const live = approved(rows);
  const mine = new Set(live.map((r) => r.id));
  return [
    ...live.flatMap((r) =>
      STORE_PLATFORMS.map((platform) => ({ platform, product_id: r.id, gems: int(r.gems), visible: true })),
    ),
    ...(skus ?? []).filter((k) => !mine.has(k.product_id)),
  ];
}

/** Why a row cannot be saved, in 繁體中文, or null. `next` is the whole row after the save. */
export function storeProductProblem(prev, next, itemIds) {
  if (prev && prev.id !== next.id) return '商品代號建立後不能改；請新增一筆。';
  if (!/^[A-Za-z0-9._-]{3,100}$/.test(next.id ?? '')) return '商品代號只能用英文、數字、點、底線和減號。';
  if (int(next.gems) < 1) return '「汪鑽」至少要 1。';
  // the game keeps one 汪鑽 amount per product for good, so old purchases and refunds stay correct
  if (prev?.status === 'approved' && int(prev.gems) !== int(next.gems))
    return '已核准商品的「汪鑽」不能改（舊訂單和退款要用）。想多送請改「加送汪鑽」。';
  if ((next.kind === 'CLUB_PASS') !== int(next.pass_days) > 0) return '只有月卡要填「月卡天數」，而且一定要填。';
  const items = list(next.items);
  if (items.length > 8) return '造型最多放 8 件。';
  const missing = items.filter((i) => !itemIds.has(i));
  return missing.length ? `造型館沒有這些物品：${missing.join('、')}` : null;
}
