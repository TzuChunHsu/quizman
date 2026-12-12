/**
 * Shop & inventory (plan §04.1, T06-01/02). Consumer of config.shop (quote TTL).
 * Price comes from the server quote bound to item/price_version/currency/expiry; purchase debits and inserts
 * inventory in ONE transaction; owned items cannot be re-bought; bundles with any owned item are refused.
 */
import type { Sql, TxSql } from '@ka/db';
import { ApiError, type GameConfig } from '@ka/shared';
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

const available = (i: ItemRow, now: number) =>
  (!i.available_from || i.available_from.getTime() <= now) && (!i.available_to || i.available_to.getTime() > now);

export async function listShop(sql: Sql, releaseId: string, userId: string | null, now: number) {
  const items = await sql<
    ItemRow[]
  >`SELECT * FROM content.release_shop_items WHERE release_id = ${releaseId} ORDER BY sort, item_id`;
  const owned = userId
    ? new Set(
        (await sql<{ item_id: string }[]>`SELECT item_id FROM economy.inventory WHERE user_id = ${userId}`).map(
          (r) => r.item_id,
        ),
      )
    : new Set<string>();
  // an item the player owns stays listed after its sale window (a limited item, or a starter-pack extra that is never
  // for sale); quote() still refuses anything outside its window
  return items
    .filter((i) => i.is_default || owned.has(i.item_id) || available(i, now))
    .map((i) => ({
      itemId: i.item_id,
      type: i.item_type,
      name: i.name,
      description: i.description,
      rarity: i.rarity,
      currency: i.currency,
      price: i.price,
      assetId: i.asset_id,
      bundleItems: i.bundle_items,
      owned: i.is_default || owned.has(i.item_id),
      isDefault: i.is_default,
      availableTo: i.available_to?.toISOString() ?? null,
    }));
}

export async function quote(
  sql: Sql,
  cfg: GameConfig,
  releaseId: string,
  userId: string,
  itemId: string,
  now: number,
  guest = false,
) {
  const [i] = await sql<
    ItemRow[]
  >`SELECT * FROM content.release_shop_items WHERE release_id = ${releaseId} AND item_id = ${itemId}`;
  if (!i || i.is_default || !available(i, now) || !i.price || !i.currency)
    throw new ApiError('NOT_FOUND', 'item not for sale');
  // guests buy with 柯基幣 only (guest policy rule 2); the quote binds the currency, so the purchase cannot switch
  if (guest && i.currency !== 'coins')
    throw new ApiError('GUEST_NOT_ALLOWED', 'link Google, Facebook or Apple to use 汪鑽');
  const [own] = await sql`SELECT 1 FROM economy.inventory WHERE user_id = ${userId} AND item_id = ${itemId}`;
  if (own) throw new ApiError('ALREADY_OWNED', 'you already own this item');
  const quoteId = newId();
  const expiresAt = new Date(now + cfg.shop.quoteTtlMs);
  await sql`INSERT INTO economy.price_quotes (quote_id, user_id, item_id, release_id, currency, price, price_version, expires_at)
            VALUES (${quoteId}, ${userId}, ${itemId}, ${releaseId}, ${i.currency}, ${i.price}, ${i.price_version}, ${expiresAt})`;
  return { quoteId, itemId, currency: i.currency, price: i.price, expiresAt: expiresAt.toISOString() };
}

export async function purchase(tx: TxSql, activeReleaseId: string, userId: string, quoteId: string, now: number) {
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
  if (!i || !available(i, now)) throw new ApiError('NOT_FOUND', 'item no longer for sale');
  if (i.price !== q.price || i.currency !== q.currency || i.price_version !== q.price_version)
    throw new ApiError('PRICE_CHANGED', 'price changed; confirm the new price', {
      price: i.price,
      currency: i.currency,
    });
  const grantIds = i.item_type === 'bundle' ? i.bundle_items : [i.item_id];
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
