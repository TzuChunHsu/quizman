/**
 * Cosmetic art in a release manifest (ASSET-05, ADR 0029, docs/COSMETIC_ASSETS.md).
 *
 * A manifest may carry `cosmeticAssets` (immutable, content-addressed asset versions) and each shop item may point to
 * one with `assetVersionId`. Both fields are optional without schema defaults, so a manifest without cosmetics keeps
 * the hash it always had.
 *
 * Checks come in two layers:
 * - `cosmeticManifestProblems` is pure and runs inside `validateManifest`;
 * - `cosmeticStoreReview` reads the database (stored versions, revocations, owners, the active release) and the
 *   cosmetic bucket, and builds the release preview (ASSET-11). It runs in the validate route and in `publish()`.
 */
import type { AnySql, TxSql } from '@ka/db';
import {
  ApiError,
  COSMETIC_TYPE_DATA,
  canonicalJson,
  sha256,
  CosmeticTypeZ,
  type CosmeticBudgetOverrides,
  type CosmeticType,
  type GameConfig,
  type VariantUse,
  isCosmeticType,
  resolveRender,
  variantBudget,
  variantSpec,
  TUG_PETS,
} from '@ka/shared';
import { z } from 'zod';
import type { MediaStore } from '../deps';

const uuid = z.string().uuid();

export const CosmeticAssetVersionZ = z.strictObject({
  assetVersionId: uuid,
  assetId: z.string().regex(/^[a-z_]+-[a-z0-9_-]{1,60}$/),
  version: z.number().int().positive(),
  type: CosmeticTypeZ,
  files: z.record(
    z.string(),
    z.strictObject({
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      width: z.number().int(),
      height: z.number().int(),
      bytes: z.number().int().positive(),
    }),
  ),
  render: z.record(z.string(), z.unknown()),
  minAppVersion: z.string().regex(/^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/),
  rightsRef: z.string().min(1).max(200),
});
export type CosmeticAssetVersion = z.infer<typeof CosmeticAssetVersionZ>;

/** The slice of a parsed manifest these checks read. */
export interface CosmeticManifest {
  releaseId: string;
  cosmeticAssets?: CosmeticAssetVersion[];
  shopItems: {
    itemId: string;
    type: string;
    assetId: string;
    isDefault: boolean;
    availableFrom?: string;
    availableTo?: string;
    bundleItems: string[];
    assetVersionId?: string;
  }[];
}

type Item = CosmeticManifest['shopItems'][number];

/** True when the release uses cosmetic art at all: the flag is on, or the manifest names an asset version. */
export function usesCosmeticArt(m: CosmeticManifest, config: GameConfig | null): boolean {
  return (
    config?.flags.cosmeticAssets === true ||
    (m.cosmeticAssets?.length ?? 0) > 0 ||
    m.shopItems.some((s) => s.assetVersionId !== undefined)
  );
}

const ms = (s: string | undefined) => (s ? Date.parse(s) : NaN);

/** Can still be bought while this release is active: not a free default, and its sale window has not ended. */
export function sellable(i: Item, now: number): boolean {
  return !i.isDefault && (!i.availableTo || ms(i.availableTo) > now);
}

/** Bought right now. */
export function onSaleAt(i: Item, now: number): boolean {
  return sellable(i, now) && (!i.availableFrom || ms(i.availableFrom) <= now);
}

/** The content of a version that must never change once stored. */
export async function cosmeticVersionHash(v: {
  assetId: string;
  version: number;
  type: string;
  files: unknown;
  render: unknown;
  minAppVersion: string;
  rightsRef: string;
}): Promise<string> {
  return sha256(
    canonicalJson({
      assetId: v.assetId,
      version: v.version,
      type: v.type,
      files: v.files,
      render: v.render,
      minAppVersion: v.minAppVersion,
      rightsRef: v.rightsRef,
    }),
  );
}

/** Pure checks over the manifest (ASSET-05 §8.3). */
export function cosmeticManifestProblems(
  m: CosmeticManifest,
  config: GameConfig | null,
  now: number,
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const versions = new Map<string, CosmeticAssetVersion>();
  const budgets = config?.cosmetics?.budgets as CosmeticBudgetOverrides | undefined;

  for (const v of m.cosmeticAssets ?? []) {
    const at = `cosmetic ${v.assetId} v${v.version}`;
    if (versions.has(v.assetVersionId)) errors.push(`${at}: asset version ${v.assetVersionId} listed twice`);
    versions.set(v.assetVersionId, v);
    if (!v.assetId.startsWith(`${v.type}-`)) errors.push(`${at}: asset id must start with "${v.type}-"`);
    const spec = COSMETIC_TYPE_DATA[v.type];
    for (const base of spec.variants) if (!v.files[base.name]) errors.push(`${at}: missing variant ${base.name}`);
    const stickers = new Map<string, Set<string>>();
    for (const [name, f] of Object.entries(v.files)) {
      const vs = variantSpec(v.type, name);
      if (!vs) {
        errors.push(`${at}: unknown variant ${name}`);
        continue;
      }
      const sticker = /^sticker_([a-z0-9_]{1,24})_(thumb|full)$/.exec(name);
      if (sticker) stickers.set(sticker[1]!, (stickers.get(sticker[1]!) ?? new Set()).add(sticker[2]!));
      if (f.width !== vs.width || f.height !== vs.height)
        errors.push(`${at}: ${name} must be ${vs.width}×${vs.height} (got ${f.width}×${f.height})`);
      const budget = variantBudget(v.type, name, budgets)!;
      if (f.bytes > budget.maxBytes)
        errors.push(`${at}: ${name} is ${f.bytes} bytes, over the ${budget.maxBytes} limit`);
      else if (f.bytes > budget.warnBytes)
        warnings.push(`${at}: ${name} is ${f.bytes} bytes, over the ${budget.warnBytes} warning size`);
    }
    if (spec.stickerVariants) {
      if (stickers.size === 0) errors.push(`${at}: an emote pack needs at least one sticker`);
      for (const [id, names] of stickers)
        for (const sv of spec.stickerVariants)
          if (!names.has(sv.name)) errors.push(`${at}: missing variant sticker_${id}_${sv.name}`);
    }
    const render = resolveRender(v.type, v.render);
    if (!render.ok) for (const p of render.problems) errors.push(`${at}: ${p}`);
  }
  const byVersionId = new Map<string, Item[]>();
  for (const s of m.shopItems) {
    if (s.assetVersionId === undefined) continue;
    const list = byVersionId.get(s.assetVersionId) ?? [];
    list.push(s);
    byVersionId.set(s.assetVersionId, list);
  }
  for (const v of versions.values())
    if (!byVersionId.has(v.assetVersionId))
      warnings.push(`cosmetic ${v.assetId} v${v.version}: not used by any shop item in this release`);

  if (!usesCosmeticArt(m, config)) return { errors, warnings };

  const items = new Map(m.shopItems.map((s) => [s.itemId, s]));
  for (const s of m.shopItems) {
    const at = `shop ${s.itemId}`;
    if (s.assetVersionId !== undefined) {
      const v = versions.get(s.assetVersionId);
      if (!v) errors.push(`${at}: asset version ${s.assetVersionId} is not in this release's cosmeticAssets`);
      else {
        if (v.type !== s.type) errors.push(`${at}: asset version is a ${v.type}, the item is a ${s.type}`);
        if (v.assetId !== s.assetId)
          errors.push(`${at}: asset version is for ${v.assetId}, the item uses ${s.assetId}`);
      }
    }
    if (!isCosmeticType(s.type)) continue;
    if (sellable(s, now) && !COSMETIC_TYPE_DATA[s.type].renderedByClient)
      errors.push(
        `${at}: ${s.type} items cannot be sold yet (the app does not draw this type); list it as not for sale`,
      );
    if (s.type === 'bundle' && sellable(s, now))
      for (const id of s.bundleItems) {
        const inner = items.get(id);
        if (!inner) errors.push(`${at}: bundle item ${id} is not in this release`);
        else if (!inner.isDefault && !sellable(inner, now))
          errors.push(`${at}: bundle item ${id} is off sale or retired`);
      }
  }
  return { errors, warnings };
}

export interface CosmeticPreview {
  /** asset versions this release stores for the first time */
  newVersions: { assetVersionId: string; assetId: string; version: number; type: CosmeticType }[];
  /** owned items whose art changes against the active release (§10.4: high-risk path) */
  ownedArtChanges: { itemId: string; from: string | null; to: string | null; owners: number | null }[];
  /** items that go on sale or off sale against the active release */
  goingOnSale: string[];
  goingOffSale: string[];
  /** bytes a player downloads for the new versions, per use */
  downloadBytes: Record<VariantUse, number>;
  highRisk: boolean;
}

interface StoredVersion {
  asset_version_id: string;
  asset_id: string;
  version: number;
  item_type: string;
  files: unknown;
  render: unknown;
  min_app_version: string;
  rights_ref: string;
}

/**
 * Database and bucket checks plus the release preview. `requireFiles` (staging and production) makes a missing file
 * in the cosmetic bucket an error; without a bucket binding the check reports that storage is not configured.
 */
export async function cosmeticStoreReview(
  sql: AnySql,
  m: CosmeticManifest,
  opts: { config: GameConfig | null; now: number; store: MediaStore | null; requireFiles: boolean },
): Promise<{ errors: string[]; warnings: string[]; preview: CosmeticPreview | null }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!usesCosmeticArt(m, opts.config)) return { errors, warnings, preview: null };

  const versions = m.cosmeticAssets ?? [];
  const ids = versions.map((v) => v.assetVersionId);
  const stored = ids.length
    ? await sql<StoredVersion[]>`
        SELECT asset_version_id, asset_id, version, item_type, files, render, min_app_version, rights_ref
        FROM content.cosmetic_asset_versions WHERE asset_version_id = ANY(${ids}::uuid[])`
    : [];
  const storedById = new Map(stored.map((r) => [r.asset_version_id, r]));
  const fresh: CosmeticAssetVersion[] = [];
  for (const v of versions) {
    const s = storedById.get(v.assetVersionId);
    if (!s) {
      fresh.push(v);
      continue;
    }
    const same =
      (await cosmeticVersionHash(v)) ===
      (await cosmeticVersionHash({
        assetId: s.asset_id,
        version: s.version,
        type: s.item_type,
        files: s.files,
        render: s.render,
        minAppVersion: s.min_app_version,
        rightsRef: s.rights_ref,
      }));
    if (!same) errors.push(`cosmetic ${v.assetId} v${v.version}: already stored with different content`);
  }
  // the same asset id and version number under another id is a different version claiming the same slot
  if (fresh.length) {
    const clash = await sql<{ asset_id: string; version: number }[]>`
      SELECT asset_id, version FROM content.cosmetic_asset_versions
      WHERE (asset_id, version) IN (SELECT * FROM unnest(${fresh.map((v) => v.assetId)}::text[], ${fresh.map(
        (v) => v.version,
      )}::int[]))`;
    for (const c of clash) errors.push(`cosmetic ${c.asset_id} v${c.version}: version number already used`);
  }

  // the app ships these animals; any other one without a sprite would look like the corgi everyone has
  const shipped = new Set(TUG_PETS.map(([key]) => `tug_pet-${key}`));
  for (const s of m.shopItems)
    if (s.type === 'tug_pet' && !s.assetVersionId && !shipped.has(s.assetId ?? '') && sellable(s, opts.now))
      errors.push(`shop ${s.itemId}: this tug-of-war animal has no art yet and cannot be published`);

  const sellableVersions = [
    ...new Set(
      m.shopItems.filter((s) => s.assetVersionId !== undefined && sellable(s, opts.now)).map((s) => s.assetVersionId!),
    ),
  ];
  if (sellableVersions.length) {
    const revoked = await sql<{ asset_version_id: string }[]>`
      SELECT asset_version_id FROM content.cosmetic_revoked_now
      WHERE asset_version_id = ANY(${sellableVersions}::uuid[])`;
    const revokedIds = new Set(revoked.map((r) => r.asset_version_id));
    for (const s of m.shopItems)
      if (s.assetVersionId && revokedIds.has(s.assetVersionId) && sellable(s, opts.now))
        errors.push(`shop ${s.itemId}: its art is revoked and cannot be on sale`);
  }

  // every referenced file must already be in the cosmetic bucket
  const hashes = [...new Set(versions.flatMap((v) => Object.values(v.files).map((f) => f.sha256)))];
  if (hashes.length) {
    if (!opts.store?.existing && !opts.store?.head) {
      (opts.requireFiles ? errors : warnings).push('cosmetic storage is not configured; files were not checked');
    } else {
      const missing: string[] = [];
      if (opts.store.existing) {
        const present = await opts.store.existing(hashes.map((h) => `${h}.webp`));
        for (const h of hashes) if (!present.has(`${h}.webp`)) missing.push(h);
      } else {
        for (const h of hashes) if (!(await opts.store.head!(`${h}.webp`))) missing.push(h);
      }
      if (missing.length)
        (opts.requireFiles ? errors : warnings).push(
          `cosmetic files missing from storage: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` and ${missing.length - 10} more` : ''}`,
        );
    }
  }

  // preview against the active release
  const [active] = await sql<{ release_id: string }[]>`SELECT release_id FROM content.active_release WHERE id = 1`;
  const prev = active
    ? await sql<
        {
          item_id: string;
          asset_version_id: string | null;
          is_default: boolean;
          available_from: Date | null;
          available_to: Date | null;
        }[]
      >`
        SELECT item_id, asset_version_id, is_default, available_from, available_to
        FROM content.release_shop_items WHERE release_id = ${active.release_id}`
    : [];
  const prevById = new Map(prev.map((p) => [p.item_id, p]));
  const prevSellable = (p: (typeof prev)[number]) =>
    !p.is_default && (!p.available_to || p.available_to.getTime() > opts.now);
  const changed = m.shopItems.filter((s) => {
    const p = prevById.get(s.itemId);
    return p !== undefined && (p.asset_version_id ?? null) !== (s.assetVersionId ?? null);
  });
  const owners = changed.length
    ? await sql<{ item_id: string; n: number }[]>`
        SELECT inv.item_id, count(*)::int AS n FROM economy.inventory inv
        WHERE inv.item_id = ANY(${changed.map((s) => s.itemId)}::text[])
          AND NOT EXISTS (SELECT 1 FROM game.profiles p WHERE p.user_id = inv.user_id AND p.deleted_at IS NOT NULL)
        GROUP BY inv.item_id`
    : [];
  const ownerCount = new Map(owners.map((o) => [o.item_id, o.n]));
  const ownedArtChanges = changed
    .map((s) => ({
      itemId: s.itemId,
      from: prevById.get(s.itemId)!.asset_version_id ?? null,
      to: s.assetVersionId ?? null,
      // a free default item is owned by every player
      owners: s.isDefault ? null : (ownerCount.get(s.itemId) ?? 0),
    }))
    .filter((c) => c.owners === null || c.owners > 0);
  for (const c of ownedArtChanges)
    warnings.push(
      c.owners === null
        ? `shop ${c.itemId}: art of a free default item changes for every player; this release needs the high-risk approval`
        : `shop ${c.itemId}: art changes for ${c.owners} owner(s); this release needs the high-risk approval`,
    );
  const goingOnSale = m.shopItems
    .filter((s) => sellable(s, opts.now) && !(prevById.get(s.itemId) && prevSellable(prevById.get(s.itemId)!)))
    .map((s) => s.itemId);
  const nowSellable = new Set(m.shopItems.filter((s) => sellable(s, opts.now)).map((s) => s.itemId));
  const goingOffSale = prev.filter((p) => prevSellable(p) && !nowSellable.has(p.item_id)).map((p) => p.item_id);
  const downloadBytes: Record<VariantUse, number> = { list: 0, detail: 0, equipped: 0, match: 0 };
  for (const v of fresh)
    for (const [name, f] of Object.entries(v.files)) {
      const spec = variantSpec(v.type, name);
      for (const use of spec?.use ?? []) downloadBytes[use] += f.bytes;
    }
  return {
    errors,
    warnings,
    preview: {
      newVersions: fresh.map((v) => ({
        assetVersionId: v.assetVersionId,
        assetId: v.assetId,
        version: v.version,
        type: v.type,
      })),
      ownedArtChanges,
      goingOnSale,
      goingOffSale,
      downloadBytes,
      highRisk: ownedArtChanges.length > 0,
    },
  };
}

/**
 * Stores the release's asset versions (append-only, ON CONFLICT DO NOTHING) and refuses one that is already stored
 * with different content. Runs inside the publish transaction after `cosmeticStoreReview`, so a concurrent publish
 * that slipped in a conflicting row still fails here.
 */
export async function insertCosmeticVersions(tx: TxSql, m: CosmeticManifest) {
  for (const v of m.cosmeticAssets ?? []) {
    await tx`
      INSERT INTO content.cosmetic_asset_versions
        (asset_version_id, asset_id, version, item_type, files, render, min_app_version, rights_ref, first_release_id)
      VALUES (${v.assetVersionId}, ${v.assetId}, ${v.version}, ${v.type}, ${tx.json(v.files as never)},
        ${tx.json(v.render as never)}, ${v.minAppVersion}, ${v.rightsRef}, ${m.releaseId})
      ON CONFLICT (asset_version_id) DO NOTHING`;
    const [s] = await tx<StoredVersion[]>`
      SELECT asset_version_id, asset_id, version, item_type, files, render, min_app_version, rights_ref
      FROM content.cosmetic_asset_versions WHERE asset_version_id = ${v.assetVersionId}`;
    const same =
      s &&
      (await cosmeticVersionHash(v)) ===
        (await cosmeticVersionHash({
          assetId: s.asset_id,
          version: s.version,
          type: s.item_type,
          files: s.files,
          render: s.render,
          minAppVersion: s.min_app_version,
          rightsRef: s.rights_ref,
        }));
    if (!same)
      throw new ApiError('CONFLICT', `cosmetic asset version ${v.assetVersionId} exists with different content`);
  }
}

/** Throws unless migration 0056 is present when the manifest carries cosmetic art. */
export async function assertCosmeticSchema(sql: AnySql, m: CosmeticManifest) {
  const carries = (m.cosmeticAssets?.length ?? 0) > 0 || m.shopItems.some((s) => s.assetVersionId !== undefined);

  return carries;
}
