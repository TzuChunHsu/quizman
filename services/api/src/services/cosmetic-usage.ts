// Cosmetic usage aggregate (ADR 0029, docs/COSMETIC_ASSETS.md, task ASSET-10). The CMS shows these figures beside
// each shop item and asset version so the Owner can see what a change or a revocation would touch before doing it.
// Counts only: no user id ever leaves this module. Accounts that are deleted (game.profiles.deleted_at set) are not
// counted, even though their inventory rows remain for the deletion grace period.
import type { AnySql } from '@ka/db';
import { cosmeticAssetsAvailable } from './schema-caps';

export type ItemUsage = {
  itemId: string;
  itemType: string;
  /** Asset version the active release shows for this item, if any. */
  assetVersionId: string | null;
  owners: number;
  equipped: number;
  /** In the active release, priced (not a default item) and inside its sale window now. */
  onSale: boolean;
  /** Release ids that list this item, newest first (at most RELEASE_LIST_MAX). */
  releases: string[];
};

export type VersionUsage = {
  assetVersionId: string;
  assetId: string;
  version: number;
  /** Owners and equippers of every item whose active-release row points at this version. */
  owners: number;
  equipped: number;
  onSale: boolean;
  /** Number of releases that reference this version. */
  releases: number;
};

export const RELEASE_LIST_MAX = 20;

const n = (v: unknown): number => Number(v ?? 0);

export async function cosmeticUsage(
  sql: AnySql,
  now: number,
): Promise<{ generatedAt: string; items: ItemUsage[]; versions: VersionUsage[] }> {
  const at = new Date(now);
  const withVersions = await cosmeticAssetsAvailable(sql);
  // live accounts only; an inventory row of a deleted account is not an owner
  const counts = await sql<{ item_id: string; owners: string; equipped: string }[]>`
    SELECT inv.item_id,
           count(*) AS owners,
           count(e.user_id) AS equipped
      FROM economy.inventory inv
      LEFT JOIN economy.equipment e ON e.user_id = inv.user_id AND e.item_id = inv.item_id
     WHERE NOT EXISTS (SELECT 1 FROM game.profiles p WHERE p.user_id = inv.user_id AND p.deleted_at IS NOT NULL)
     GROUP BY inv.item_id`;
  const byItem = new Map(counts.map((r) => [r.item_id, { owners: n(r.owners), equipped: n(r.equipped) }]));

  // every item that has ever been in a release; type from its newest row
  const listed = await sql<{ item_id: string; item_type: string; releases: string[] }[]>`
    SELECT i.item_id,
           (array_agg(i.item_type ORDER BY r.seq DESC))[1] AS item_type,
           (array_agg(i.release_id ORDER BY r.seq DESC))[1:${RELEASE_LIST_MAX}] AS releases
      FROM content.release_shop_items i
      JOIN content.releases r ON r.release_id = i.release_id
     GROUP BY i.item_id
     ORDER BY i.item_id`;

  const active = withVersions
    ? await sql<{ item_id: string; asset_version_id: string | null; on_sale: boolean }[]>`
        SELECT i.item_id, i.asset_version_id,
               (NOT i.is_default AND i.price IS NOT NULL
                AND (i.available_from IS NULL OR i.available_from <= ${at})
                AND (i.available_to IS NULL OR i.available_to > ${at})) AS on_sale
          FROM content.release_shop_items i
          JOIN content.active_release a ON a.release_id = i.release_id`
    : await sql<{ item_id: string; asset_version_id: string | null; on_sale: boolean }[]>`
        SELECT i.item_id, NULL::uuid AS asset_version_id,
               (NOT i.is_default AND i.price IS NOT NULL
                AND (i.available_from IS NULL OR i.available_from <= ${at})
                AND (i.available_to IS NULL OR i.available_to > ${at})) AS on_sale
          FROM content.release_shop_items i
          JOIN content.active_release a ON a.release_id = i.release_id`;
  const inActive = new Map(active.map((r) => [r.item_id, r]));

  const items: ItemUsage[] = listed.map((r) => {
    const c = byItem.get(r.item_id) ?? { owners: 0, equipped: 0 };
    const a = inActive.get(r.item_id);
    return {
      itemId: r.item_id,
      itemType: r.item_type,
      assetVersionId: a?.asset_version_id ?? null,
      owners: c.owners,
      equipped: c.equipped,
      onSale: Boolean(a?.on_sale),
      releases: r.releases ?? [],
    };
  });

  if (!withVersions) return { generatedAt: at.toISOString(), items, versions: [] };

  const refs = await sql<{ asset_version_id: string; asset_id: string; version: number; releases: string }[]>`
    SELECT v.asset_version_id, v.asset_id, v.version, count(DISTINCT i.release_id) AS releases
      FROM content.cosmetic_asset_versions v
      LEFT JOIN content.release_shop_items i ON i.asset_version_id = v.asset_version_id
     GROUP BY v.asset_version_id, v.asset_id, v.version
     ORDER BY v.asset_id, v.version`;
  const versions: VersionUsage[] = refs.map((v) => {
    const using = items.filter((i) => i.assetVersionId === v.asset_version_id);
    return {
      assetVersionId: v.asset_version_id,
      assetId: v.asset_id,
      version: v.version,
      owners: using.reduce((s, i) => s + i.owners, 0),
      equipped: using.reduce((s, i) => s + i.equipped, 0),
      onSale: using.some((i) => i.onSale),
      releases: n(v.releases),
    };
  });
  return { generatedAt: at.toISOString(), items, versions };
}
