/**
 * The cosmetic catalogue of a release and what a player owns of it. A release never changes once it is published
 * (services/releases.ts), so its items are read once per isolate and shared by every player: the wardrobe, the shop
 * pages and the shelves used to read all of it from the database for each player and each visit (about 550 KB for one
 * look into the wardrobe). Only the short list of item ids a player owns is read per request.
 */
import type { AnySql } from '@ka/db';
import { SharedCache } from './shared-cache';

export interface ReleaseItem {
  item_id: string;
  item_type: string;
  name: string;
  description: string;
  rarity: string;
  currency: 'coins' | 'gems' | null;
  price: number | null;
  asset_id: string;
  sort: number;
  available_from: Date | null;
  available_to: Date | null;
  is_default: boolean;
  bundle_items: string[];
  unlock_only: boolean;
  acquisition: string[] | null;
  shop_section: string | null;
  rotation_weight: number | null;
  /** place in item_id order, as the database sorts text */
  by_id: number;
}

const catalogue = new SharedCache<ReleaseItem[]>(60 * 60_000, 2);

/** Every item of the release in the catalogue's order (sort, then id). */
export function releaseItems(sql: AnySql, releaseId: string, now: number): Promise<ReleaseItem[]> {
  return catalogue.get(releaseId, now, async () => [
    ...(await sql<ReleaseItem[]>`
        SELECT i.item_id, i.item_type, i.name, i.description, i.rarity, i.currency, i.price, i.asset_id, i.sort,
          i.available_from, i.available_to, i.is_default, i.bundle_items, i.unlock_only, i.acquisition, i.shop_section,
          i.rotation_weight, row_number() OVER (ORDER BY i.item_id)::int AS by_id
        FROM content.release_shop_items i WHERE i.release_id = ${releaseId}
        ORDER BY i.sort, i.item_id`),
  ]);
}

/** Item ids the player owns, whatever release they came from. */
export async function ownedItems(sql: AnySql, userId: string | null): Promise<ReadonlySet<string>> {
  if (!userId) return new Set();
  const rows = await sql<{ item_id: string }[]>`SELECT item_id FROM economy.inventory WHERE user_id = ${userId}`;
  return new Set(rows.map((r) => r.item_id));
}

/** On offer now, by its own dates. */
export const inSeason = (i: Pick<ReleaseItem, 'available_from' | 'available_to'>, now: number) =>
  (!i.available_from || i.available_from.getTime() <= now) && (!i.available_to || i.available_to.getTime() > now);

/** A player sees what is on offer, what they own and what everybody has. */
export const visibleTo = (i: ReleaseItem, owned: ReadonlySet<string>, now: number) =>
  i.is_default || owned.has(i.item_id) || inSeason(i, now);
