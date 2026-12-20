/**
 * Shop & inventory (plan §04.1, T06-01/02). Consumer of config.shop (quote TTL).
 * Price comes from the server quote bound to item/price_version/currency/expiry; purchase debits and inserts
 * inventory in ONE transaction. Optional partial bundles reuse the same inventory and quote ledger.
 */
import type { AnySql, Sql, TxSql } from '@ka/db';
import { ApiError, COSMETIC_SLOTS, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { debit } from './wallet';

interface ItemRow {
  item_id: string;
  item_type: string;
  name: string;
  description: string;
  rarity: string;
  currency: 'coins' | 'gems' | null;
  price: number | null;
  price_version: number;
  asset_id: string;
  sort: number;
  available_from: Date | null;
  available_to: Date | null;
  is_default: boolean;
  bundle_items: string[];
}

/** A daily discount applies to single items only; bundles keep their own pricing. */
const withDiscount = (price: number, type: string, pct: number) =>
  pct > 0 && type !== 'bundle' ? Math.max(1, Math.round((price * (100 - pct)) / 100)) : price;

const available = (i: ItemRow, now: number) =>
  (!i.available_from || i.available_from.getTime() <= now) && (!i.available_to || i.available_to.getTime() > now);

interface CatalogCursor {
  releaseId: string;
  sort: number;
  itemId: string;
}

interface CatalogPageRequest {
  limit: number;
  type?: string;
  cursor?: CatalogCursor;
  allowThemes?: boolean;
}

type CatalogRow = Omit<ItemRow, 'price_version' | 'available_from'> & {
  owned: boolean;
  unlock_only: boolean;
  acquisition: string[] | null;
  shop_section: string | null;
};

function visibleCatalog(sql: Sql, releaseId: string, userId: string | null, now: number, allowThemes = false) {
  const at = new Date(now);
  return sql`
    FROM content.release_shop_items i
    LEFT JOIN economy.inventory inventory ON inventory.user_id = ${userId}::uuid AND inventory.item_id = i.item_id
    WHERE i.release_id = ${releaseId}
      AND (${allowThemes} OR i.item_type <> 'home_theme')
      AND (i.is_default OR inventory.item_id IS NOT NULL
        OR ((i.available_from IS NULL OR i.available_from <= ${at})
          AND (i.available_to IS NULL OR i.available_to > ${at})))`;
}

function catalogItem(i: CatalogRow) {
  return {
    itemId: i.item_id,
    type: i.item_type,
    name: i.name,
    description: i.description,
    rarity: i.rarity,
    currency: i.currency,
    price: i.price,
    assetId: i.asset_id,
    bundleItems: i.bundle_items,
    owned: i.owned,
    isDefault: i.is_default,
    availableTo: i.available_to?.toISOString() ?? null,
    /** operations-ready: never sold; obtained from achievements, missions, events, codes or mail */
    unlockOnly: i.unlock_only,
    /** where players can get it (shown on the item page); null = the shop only (older releases) */
    acquisition: i.acquisition ?? (i.is_default ? ['DEFAULT'] : i.price ? ['SHOP'] : null),
    shopSection: i.shop_section,
  };
}

async function catalogRows(
  sql: Sql,
  releaseId: string,
  userId: string | null,
  now: number,
  page?: CatalogPageRequest,
  allowThemes = false,
  selectedIds?: readonly string[],
) {
  const cursor = page?.cursor;
  return sql<CatalogRow[]>`
    SELECT i.item_id, i.item_type, i.name, i.description, i.rarity, i.currency, i.price,
      i.asset_id, i.sort, i.available_to, i.is_default, i.bundle_items,
      (i.is_default OR inventory.item_id IS NOT NULL) AS owned,
      coalesce((to_jsonb(i) ->> 'unlock_only')::boolean, false) AS unlock_only,
      to_jsonb(i) -> 'acquisition' AS acquisition, to_jsonb(i) ->> 'shop_section' AS shop_section
    ${visibleCatalog(sql, releaseId, userId, now, page?.allowThemes ?? allowThemes)}
    ${selectedIds ? sql`AND i.item_id = ANY(${selectedIds}::text[])` : sql``}
    ${page?.type ? sql`AND i.item_type = ${page.type}` : sql``}
    ${cursor ? sql`AND (i.sort, i.item_id) > (${cursor.sort}::int, ${cursor.itemId})` : sql``}
    ORDER BY i.sort, i.item_id
    ${page ? sql`LIMIT ${page.limit + 1}` : sql``}`;
}

export async function listShop(sql: Sql, releaseId: string, userId: string | null, now: number, allowThemes = false) {
  return (await catalogRows(sql, releaseId, userId, now, undefined, allowThemes)).map(catalogItem);
}

/** The rotation supplies only its config-bounded picks (at most 30), never arbitrary client IDs. */
export async function listRotationCards(
  sql: Sql,
  releaseId: string,
  userId: string,
  now: number,
  allowThemes: boolean,
  selectedIds: readonly string[],
) {
  if (!selectedIds.length) return [];
  return (await catalogRows(sql, releaseId, userId, now, undefined, allowThemes, selectedIds)).map(catalogItem);
}

export async function listCatalogPage(
  sql: Sql,
  releaseId: string,
  userId: string,
  now: number,
  page: CatalogPageRequest,
) {
  if (page.cursor && page.cursor.releaseId !== releaseId)
    throw new ApiError('CONFLICT', 'catalog changed; start again from the first page');
  const rows = await catalogRows(sql, releaseId, userId, now, page);
  const last = rows.length > page.limit ? rows[page.limit - 1] : undefined;
  const types = page.cursor
    ? []
    : (
        await sql<{ item_type: string }[]>`
        SELECT DISTINCT i.item_type ${visibleCatalog(sql, releaseId, userId, now, page.allowThemes)} ORDER BY i.item_type`
      ).map((r) => r.item_type);
  return {
    items: rows.slice(0, page.limit).map(catalogItem),
    types,
    nextCursor: last ? { releaseId, sort: last.sort, itemId: last.item_id } : null,
  };
}

/** One ownership source for every bundle: the existing shop catalog and inventory. */
async function bundleOffer(
  sql: AnySql,
  releaseId: string,
  userId: string,
  item: ItemRow,
): Promise<{ price: number; grantIds: string[] }> {
  const ids = [...new Set(item.bundle_items)];
  if (!ids.length || ids.includes(item.item_id) || !item.price) {
    throw new ApiError('NOT_FOUND', 'bundle contents are not available');
  }
  const components = await sql<
    {
      item_id: string;
      item_type: string;
      price: number | null;
      currency: string | null;
      is_default: boolean;
      owned: boolean;
    }[]
  >`
    SELECT i.item_id, i.item_type, i.price, i.currency, i.is_default, (o.item_id IS NOT NULL) AS owned
    FROM content.release_shop_items i
    LEFT JOIN economy.inventory o ON o.user_id = ${userId}::uuid AND o.item_id = i.item_id
    WHERE i.release_id = ${releaseId} AND i.item_id = ANY(${ids}::text[])
  `;
  if (components.length !== ids.length || components.some((c) => c.item_type === 'bundle')) {
    throw new ApiError('NOT_FOUND', 'bundle contents are not available');
  }
  const missing = components.filter((c) => !c.owned && !c.is_default);
  if (!missing.length) throw new ApiError('ALREADY_OWNED', 'you already own every item in this bundle');
  const grantIds = missing.map((c) => c.item_id).sort();
  if (missing.length === components.length) return { price: item.price, grantIds };
  // The existing component catalog prices supply the approved proportional discount. Refuse ambiguous weights.
  const paid = components.filter((c) => !c.is_default);
  if (paid.some((c) => !c.price || c.currency !== item.currency)) {
    throw new ApiError('ALREADY_OWNED', 'a partial bundle needs component prices in the same currency');
  }
  const total = paid.reduce((sum, c) => sum + c.price!, 0);
  const remaining = missing.reduce((sum, c) => sum + c.price!, 0);
  return { price: Math.max(1, Math.round((item.price * remaining) / total)), grantIds };
}

export async function quote(
  sql: Sql,
  cfg: GameConfig,
  releaseId: string,
  userId: string,
  itemId: string,
  now: number,
  guest = false,
  themeAssetId?: string,
  /** today's real discount on this item, computed by the server from the shop rotation (experience.ts) */
  discountPct = 0,
) {
  const [i] = await sql<
    ItemRow[]
  >`SELECT * FROM content.release_shop_items WHERE release_id = ${releaseId} AND item_id = ${itemId}`;
  if (
    !i ||
    i.is_default ||
    !available(i, now) ||
    !i.price ||
    !i.currency ||
    (i.item_type === 'home_theme' && !cfg.flags.dynamicHomeThemes)
  )
    throw new ApiError('NOT_FOUND', 'item not for sale');
  if (themeAssetId !== undefined && (i.item_type !== 'home_theme' || i.asset_id !== themeAssetId))
    throw new ApiError('PRICE_CHANGED', 'the preview changed; confirm the current offer');
  // guests buy with 柯基幣 only (guest policy rule 2); the quote binds the currency, so the purchase cannot switch
  if (guest && i.currency !== 'coins')
    throw new ApiError('GUEST_NOT_ALLOWED', 'link Google, Facebook or Apple to use 汪鑽');
  const [own] = await sql`SELECT 1 FROM economy.inventory WHERE user_id = ${userId} AND item_id = ${itemId}`;
  if (own) throw new ApiError('ALREADY_OWNED', 'you already own this item');
  const price =
    i.item_type === 'bundle' && cfg.flags.cosmeticCollections
      ? (await bundleOffer(sql, releaseId, userId, i)).price
      : withDiscount(i.price, i.item_type, discountPct);
  const quoteId = newId();
  const expiresAt = new Date(now + cfg.shop.quoteTtlMs);
  await sql`INSERT INTO economy.price_quotes (quote_id, user_id, item_id, release_id, currency, price, price_version, expires_at)
            VALUES (${quoteId}, ${userId}, ${itemId}, ${releaseId}, ${i.currency}, ${price}, ${i.price_version}, ${expiresAt})`;
  return { quoteId, itemId, currency: i.currency, price, expiresAt: expiresAt.toISOString() };
}

export async function purchase(
  tx: TxSql,
  activeReleaseId: string,
  userId: string,
  quoteId: string,
  now: number,
  allowPartialBundles = false,
  allowThemes = false,
  discountPct = 0,
) {
  const [q] = await tx<
    {
      user_id: string;
      item_id: string;
      release_id: string;
      currency: 'coins' | 'gems';
      price: number;
      price_version: number;
      expires_at: Date;
      used_at: Date | null;
    }[]
  >`
    SELECT * FROM economy.price_quotes WHERE quote_id = ${quoteId} FOR UPDATE`;
  if (!q || q.user_id !== userId) throw new ApiError('NOT_FOUND', 'quote not found');
  if (q.used_at) throw new ApiError('CONFLICT', 'quote already used');
  if (q.expires_at.getTime() < now) throw new ApiError('QUOTE_EXPIRED', 'quote expired');
  const [i] = await tx<
    ItemRow[]
  >`SELECT * FROM content.release_shop_items WHERE release_id = ${activeReleaseId} AND item_id = ${q.item_id}`;
  if (!i || !available(i, now) || (i.item_type === 'home_theme' && !allowThemes))
    throw new ApiError('NOT_FOUND', 'item no longer for sale');
  const partial = allowPartialBundles && i.item_type === 'bundle';
  let changedTheme = false;
  if (q.release_id !== activeReleaseId) {
    // A signed versioned theme is the product the player previewed. A different asset at the same price
    // still needs a fresh confirmation. Preserve existing cross-release quotes for other cosmetics.
    const [quoted] = await tx<{ item_type: string; asset_id: string }[]>`
      SELECT item_type, asset_id FROM content.release_shop_items
      WHERE release_id = ${q.release_id} AND item_id = ${q.item_id}`;
    changedTheme =
      (i.item_type === 'home_theme' || quoted?.item_type === 'home_theme') &&
      (i.item_type !== quoted?.item_type || i.asset_id !== quoted?.asset_id);
  }
  await tx`SELECT pg_advisory_xact_lock(hashtext('shop-purchase'), hashtext(${userId}))`;
  if (
    i.currency !== q.currency ||
    i.price_version !== q.price_version ||
    changedTheme ||
    (partial && q.release_id !== activeReleaseId)
  )
    throw new ApiError('PRICE_CHANGED', 'price changed; confirm the new price', {
      price: i.price,
      currency: i.currency,
    });
  const offer = partial
    ? await bundleOffer(tx, activeReleaseId, userId, i)
    : {
        price: withDiscount(i.price!, i.item_type, discountPct),
        grantIds: i.item_type === 'bundle' ? i.bundle_items : [i.item_id],
      };
  if (offer.price !== q.price)
    throw new ApiError('PRICE_CHANGED', 'price changed; confirm the new price', {
      price: offer.price,
      currency: i.currency,
    });
  const grantIds = offer.grantIds;
  const ownedRows = await tx<
    { item_id: string }[]
  >`SELECT item_id FROM economy.inventory WHERE user_id = ${userId} AND item_id = ANY(${[i.item_id, ...grantIds]}::text[]) FOR UPDATE`;
  if (ownedRows.length)
    throw new ApiError('ALREADY_OWNED', 'you already own this item or part of this bundle', {
      owned: ownedRows.map((r) => r.item_id),
    });
  const orderId = newId();
  await debit(tx, userId, q.currency, q.price, {
    sourceType: 'SHOP_PURCHASE',
    sourceId: quoteId,
    transactionGroup: orderId,
  });
  await tx`INSERT INTO economy.shop_orders (order_id, quote_id, user_id, item_id, currency, price) VALUES (${orderId}, ${quoteId}, ${userId}, ${i.item_id}, ${q.currency}, ${q.price})`;
  for (const id of new Set([i.item_id, ...grantIds])) {
    await tx`INSERT INTO economy.inventory (user_id, item_id, source, order_id) VALUES (${userId}, ${id}, 'PURCHASE', ${orderId})`;
  }
  await tx`UPDATE economy.price_quotes SET used_at = ${new Date(now)} WHERE quote_id = ${quoteId}`;
  return {
    orderId,
    itemId: i.item_id,
    granted: [...new Set([i.item_id, ...grantIds])],
    charged: { currency: q.currency, amount: q.price },
  };
}

/** Only the signed-in player's equipped assets from the current public catalog. */
export async function equippedArt(sql: Sql, releaseId: string, userId: string) {
  const entries = await sql<{ slot: string; item_id: string; asset_id: string; name: string }[]>`
    SELECT e.slot, e.item_id, i.asset_id, i.name
    FROM economy.equipment e
    JOIN content.release_shop_items i ON i.item_id = e.item_id AND i.item_type = e.slot AND i.release_id = ${releaseId}
    WHERE e.user_id = ${userId} AND e.slot = ANY(${[...COSMETIC_SLOTS]}::text[])`;
  return Object.fromEntries(
    entries.map((entry) => [entry.slot, { itemId: entry.item_id, assetId: entry.asset_id, name: entry.name }]),
  );
}

/** One item of the active release as the catalog shows it to this player (default, owned or on sale), or null. */
export async function visibleItem(sql: Sql, releaseId: string, userId: string, itemId: string, now: number) {
  const [row] = await sql<{ item_id: string; item_type: string }[]>`
    SELECT i.item_id, i.item_type
    ${visibleCatalog(sql, releaseId, userId, now, true)}
    AND i.item_id = ${itemId}`;
  return row ?? null;
}

export async function equip(tx: TxSql, releaseId: string, userId: string, slot: string, itemId: string | null) {
  if (itemId === null) {
    await tx`DELETE FROM economy.equipment WHERE user_id = ${userId} AND slot = ${slot}`;
    return { slot, itemId: null };
  }
  const [i] = await tx<
    { item_type: string; is_default: boolean }[]
  >`SELECT item_type, is_default FROM content.release_shop_items WHERE release_id = ${releaseId} AND item_id = ${itemId}`;
  const [own] = await tx`SELECT 1 FROM economy.inventory WHERE user_id = ${userId} AND item_id = ${itemId}`;
  if (!own) {
    if (!i?.is_default) throw new ApiError('FORBIDDEN', 'item not owned');
    await tx`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${userId}, ${itemId}, 'DEFAULT') ON CONFLICT DO NOTHING`;
  }
  // item type must match the slot (owned items from retired releases keep their recorded type via any release)
  const [typeRow] = i
    ? [i]
    : await tx<
        { item_type: string }[]
      >`SELECT item_type FROM content.release_shop_items WHERE item_id = ${itemId} LIMIT 1`;
  if (!typeRow || typeRow.item_type !== slot) throw new ApiError('VALIDATION_FAILED', 'item does not fit this slot');
  await tx`INSERT INTO economy.equipment (user_id, slot, item_id) VALUES (${userId}, ${slot}, ${itemId}) ON CONFLICT (user_id, slot) DO UPDATE SET item_id = EXCLUDED.item_id`;
  return { slot, itemId };
}
