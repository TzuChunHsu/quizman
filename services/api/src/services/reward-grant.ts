/**
 * V7 §4 unified reward grant for cosmetic items. Coins and 靈感 keep their own ledgers (wallet.credit, grantCredits);
 * this module adds cosmetics to the same transaction, so a mail claim or a redemption either pays everything or
 * nothing.
 *
 * - Items must exist in the published release and be a wardrobe cosmetic or a bundle; bundles expand into their
 *   components. Anything else is refused when the campaign is saved and skipped (fail closed) when it is claimed.
 * - Duplicate policy: an item the player already owns is not granted again and no substitute is invented; it is
 *   reported back as `duplicates` so the app can say so.
 * - Nothing here touches ranked rating or records a purchase.
 * - Unlock-only items (migration 0060) are granted here like any other cosmetic: this is the only way to get them.
 * - Inventory rows carry source REWARD (or COMPENSATION) and the (user, item) key makes a retry a no-op.
 */
import type { AnySql, TxSql } from '@ka/db';
import { ApiError } from '@ka/shared';

/** Every cosmetic type the app renders (operations-ready §5: all of them since the type enablement), plus bundles. */
export const REWARD_ITEM_TYPES = [
  'avatar',
  'frame',
  'nameplate',
  'title',
  'home_theme',
  'emote_pack',
  'profile_background',
  'battle_background',
  'vs_banner',
  'answer_effect',
  'victory_animation',
  'bundle',
];

export interface ItemGrant {
  granted: string[];
  duplicates: string[];
  skipped: string[];
}

interface CatalogRow {
  item_id: string;
  item_type: string;
  name: string;
  bundle_items: string[];
}

async function catalog(sql: AnySql, releaseId: string, ids: string[]) {
  if (!ids.length) return new Map<string, CatalogRow>();
  const rows = await sql<CatalogRow[]>`
    SELECT item_id, item_type, name, bundle_items FROM content.release_shop_items
    WHERE release_id = ${releaseId} AND item_id = ANY(${ids}::text[])`;
  return new Map(rows.map((r) => [r.item_id, r]));
}

/** Refuse a campaign whose items are not grantable in the active release (called when a draft is saved). */
export async function assertGrantableItems(sql: AnySql, releaseId: string, ids: readonly string[]) {
  const found = await catalog(sql, releaseId, [...ids]);
  const invalid = ids.filter((id) => {
    const r = found.get(id);
    return !r || !REWARD_ITEM_TYPES.includes(r.item_type);
  });
  if (invalid.length)
    throw new ApiError('VALIDATION_FAILED', 'these items are not in the published shop catalog', { invalid });
}

/** Display names for the attachment list. Unknown ids stay listed by id so nothing is hidden from the player. */
export async function describeItems(sql: AnySql, releaseId: string, ids: readonly string[]) {
  const found = await catalog(sql, releaseId, [...ids]);
  return ids.map((id) => {
    const r = found.get(id);
    return { itemId: id, name: r?.name ?? id, type: r?.item_type ?? 'unknown' };
  });
}

/** The published release whose catalog decides which items exist; read inside the caller's transaction. */
export async function activeReleaseId(sql: AnySql): Promise<string | null> {
  const [row] = await sql<{ release_id: string }[]>`SELECT release_id FROM content.active_release WHERE id = 1`;
  return row?.release_id ?? null;
}

/** Grant cosmetics inside the caller's transaction. */
export async function grantItems(
  tx: TxSql,
  releaseId: string,
  userId: string,
  ids: readonly string[],
  source: 'REWARD' | 'COMPENSATION',
): Promise<ItemGrant> {
  const top = await catalog(tx, releaseId, [...new Set(ids)]);
  const skipped: string[] = [];
  const wanted: string[] = [];
  for (const id of new Set(ids)) {
    const r = top.get(id);
    if (!r || !REWARD_ITEM_TYPES.includes(r.item_type)) skipped.push(id);
    else if (r.item_type === 'bundle') wanted.push(...r.bundle_items);
    else wanted.push(id);
  }
  // bundle components must themselves be grantable cosmetics in this release
  const parts = await catalog(
    tx,
    releaseId,
    [...new Set(wanted)].filter((id) => !top.has(id)),
  );
  const usable = [...new Set(wanted)].filter((id) => {
    const r = top.get(id) ?? parts.get(id);
    if (!r || r.item_type === 'bundle' || !REWARD_ITEM_TYPES.includes(r.item_type)) {
      skipped.push(id);
      return false;
    }
    return true;
  });
  if (!usable.length) return { granted: [], duplicates: [], skipped };
  const inserted = await tx<{ item_id: string }[]>`
    INSERT INTO economy.inventory (user_id, item_id, source)
    SELECT ${userId}::uuid, unnest(${usable}::text[]), ${source}
    ON CONFLICT DO NOTHING RETURNING item_id`;
  const granted = inserted.map((r) => r.item_id).sort();
  return { granted, duplicates: usable.filter((id) => !granted.includes(id)).sort(), skipped };
}
