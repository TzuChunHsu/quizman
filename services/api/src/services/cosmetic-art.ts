/**
 * Cosmetic art in player responses (ASSET-09, ADR 0029, docs/COSMETIC_ASSETS.md §6). Consumer of
 * `flags.cosmeticAssets`, `cosmetics.cdnBaseUrl` and `cosmetics.prefetchNextPage`.
 *
 * A response that carries cosmetics names the CDN base once (`cdn`) and each item carries hashes only:
 * `art: { av: <assetVersionId>, f: { <variant>: <sha256> }, render? }`. The app builds `${cdn}/${sha}.webp`.
 * `art` is left out when the flag is off, the item has no asset version, the version is revoked, the type is not
 * drawn by the app yet, or the app is older than the version's minAppVersion (or did not say its version).
 *
 * Realtime never carries art (§6.2): game-state envelopes stay as they are.
 */
import type { AnySql } from '@ka/db';
import {
  COSMETIC_TYPE_DATA,
  compareSemver,
  isCosmeticType,
  variantSpec,
  type GameConfig,
  type VariantUse,
} from '@ka/shared';
import { SharedCache } from './shared-cache';

export interface Art {
  /** asset version id */
  av: string;
  /** variant (or sticker) name → sha256 of `${sha}.webp` */
  f: Record<string, string>;
  /** render parameters (detail and equipped payloads only) */
  render?: Record<string, unknown>;
}

export interface ArtScope {
  enabled: boolean;
  cdn: string;
  prefetchNextPage: boolean;
  clientVersion: string | null;
}

const VERSION = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/;

/**
 * Local development only: the base the Node development server serves art from (node-server.ts). The Worker never
 * sets it, so staging and production always send `cosmetics.cdnBaseUrl`.
 */
let devCdn: string | null = null;
export function setDevCosmeticCdn(url: string | null) {
  if (url !== null && !/^https?:$/.test(new URL(url).protocol)) throw new Error('dev cosmetic CDN must be http(s)');
  devCdn = url === null ? null : url.replace(/\/+$/, '');
}

/** What this request may receive. The client version comes from the app's X-Client-Version header. */
export function artScope(config: GameConfig, clientVersion: string | null | undefined): ArtScope {
  return {
    enabled: config.flags.cosmeticAssets,
    cdn: devCdn ?? config.cosmetics.cdnBaseUrl.replace(/\/+$/, ''),
    prefetchNextPage: config.cosmetics.prefetchNextPage,
    clientVersion: clientVersion && VERSION.test(clientVersion) ? clientVersion : null,
  };
}

// ---------------------------------------------------------------- revocations (≤ 60 s old, §7)

/** How long a worker may serve art from a version after it was revoked. */
export const REVOKED_CACHE_MS = 60_000;
const revokedCache = new SharedCache<Set<string>>(REVOKED_CACHE_MS);

/** Asset versions revoked right now, at most REVOKED_CACHE_MS old. */
export function revokedNow(sql: AnySql, now: number): Promise<Set<string>> {
  return revokedCache.get('now', now, async () => {
    const rows = await sql<{ asset_version_id: string }[]>`SELECT asset_version_id FROM content.cosmetic_revoked_now`;
    return new Set(rows.map((r) => r.asset_version_id));
  });
}

/** Drops the cached revocation set (after a revoke or unrevoke in this worker, and in tests). */
export function forgetRevoked() {
  revokedCache.clear();
}

// ---------------------------------------------------------------- art per item

interface ArtRow {
  item_id: string;
  asset_version_id: string;
  item_type: string;
  files: Record<string, { sha256: string }>;
  render: Record<string, unknown>;
  min_app_version: string;
}

/** The pure part: one version's art for a set of uses, or null when it may not be sent. */
export function artFor(
  row: Omit<ArtRow, 'item_id'>,
  uses: readonly VariantUse[],
  withRender: boolean,
  scope: ArtScope,
  revoked: ReadonlySet<string>,
): Art | null {
  if (!scope.enabled || !isCosmeticType(row.item_type)) return null;
  if (!COSMETIC_TYPE_DATA[row.item_type].renderedByClient) return null;
  if (revoked.has(row.asset_version_id)) return null;
  if (!scope.clientVersion || compareSemver(scope.clientVersion, row.min_app_version) < 0) return null;
  const f: Record<string, string> = {};
  for (const [name, file] of Object.entries(row.files ?? {})) {
    const spec = variantSpec(row.item_type, name);
    if (spec && spec.use.some((u) => uses.includes(u)) && /^[a-f0-9]{64}$/.test(file?.sha256 ?? ''))
      f[name] = file.sha256;
  }
  if (!Object.keys(f).length) return null;
  return withRender ? { av: row.asset_version_id, f, render: row.render ?? {} } : { av: row.asset_version_id, f };
}

/** The art rows of a release by item id, null for an item without a version. Both sides never change once published. */
const artCache = new SharedCache<Map<string, ArtRow | null>>(60 * 60_000, 2);

async function artRows(sql: AnySql, releaseId: string, ids: readonly string[], now: number) {
  const known = await artCache.get(releaseId, now, async () => new Map());
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length) {
    const rows = await sql<ArtRow[]>`
      SELECT i.item_id, v.asset_version_id, v.item_type, v.files, v.render, v.min_app_version
      FROM content.release_shop_items i
      JOIN content.cosmetic_asset_versions v ON v.asset_version_id = i.asset_version_id
      WHERE i.release_id = ${releaseId} AND i.item_id = ANY(${missing}::text[])`;
    for (const id of missing) known.set(id, null);
    for (const row of rows) known.set(row.item_id, row);
  }
  return ids.flatMap((id) => known.get(id) ?? []);
}

/**
 * Art for the given items of a release, keyed by item id. Items without art are absent. Only items this isolate has not
 * met yet are read; nothing is read when the flag is off.
 */
export async function itemArt(
  sql: AnySql,
  releaseId: string,
  itemIds: readonly string[],
  uses: readonly VariantUse[],
  opts: { scope: ArtScope; now: number; withRender?: boolean },
): Promise<Map<string, Art>> {
  const out = new Map<string, Art>();
  if (!opts.scope.enabled || !itemIds.length) return out;
  const rows = await artRows(sql, releaseId, [...new Set(itemIds)], opts.now);
  if (!rows.length) return out;
  const revoked = await revokedNow(sql, opts.now);
  for (const row of rows) {
    const art = artFor(row, uses, opts.withRender ?? false, opts.scope, revoked);
    if (art) out.set(row.item_id, art);
  }
  return out;
}

/**
 * Adds `art` to each item that has some and returns the CDN base to send once, or null when no item has art (the
 * response then looks exactly as it did before cosmetic art).
 */
export function withArt<T extends { itemId: string }>(
  items: readonly T[],
  art: ReadonlyMap<string, Art>,
): (T & { art?: Art })[] {
  return items.map((i) => {
    const a = art.get(i.itemId);
    const inner = (i as { contents?: readonly { itemId: string }[] }).contents;
    return { ...i, ...(a && { art: a }), ...(inner && { contents: withArt(inner, art) }) };
  });
}

/** `cdn` (and the prefetch hint) to add to a response that carries art; empty when nothing has art. */
export function cdnFields(scope: ArtScope, art: ReadonlyMap<string, Art>) {
  return art.size ? { cdn: scope.cdn, prefetchNextPage: scope.prefetchNextPage } : {};
}
