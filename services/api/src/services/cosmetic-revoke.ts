/**
 * Cosmetic revocation for rights complaints (ASSET-13, docs/COSMETIC_ASSETS.md §7, ADR 0029).
 *
 * Two admin actions, OWNER only, confirmation level (one approval in MULTI_APPROVER, the Owner's own confirmation in
 * SINGLE_OWNER):
 * - `cosmetic_revoke` (targetId: asset version id) appends a REVOKE row. The API stops sending `art` for that version
 *   within REVOKED_CACHE_MS. Ownership and equipment never change.
 * - `cosmetic_unrevoke` appends an UNREVOKE row and the art comes back.
 *
 * Storage follows the database, after the transaction commits (`syncRevokedStorage`), and is idempotent, so a failed
 * or partial run is simply run again:
 * - revoked: every file hash that no other unrevoked version uses is copied to MEDIA_BUCKET `cosmetic-archive/<sha>.webp`,
 *   the copy is checked, and only then the object is deleted from COSMETIC_BUCKET. Its CDN URL is purged by URL on the
 *   cosmetic CDN host when CF_CACHE_PURGE_TOKEN and CF_ZONE_ID are set; otherwise the URLs are returned for the Owner
 *   to purge in the dashboard. Nothing is ever purged by zone (other services share it).
 * - not revoked: archived files that are missing from COSMETIC_BUCKET are copied back.
 * This module is the only code that deletes cosmetic objects (deps.ts MediaStore.delete).
 */
import type { AnySql, TxSql } from '@ka/db';
import { ApiError, COSMETIC_CDN_HOSTS, uuid, type AdminActionReq } from '@ka/shared';
import type { MediaStore } from '../deps';
import { COSMETIC_CACHE_CONTROL } from './media';
import { cosmeticAssetsAvailable } from './schema-caps';

export const ARCHIVE_PREFIX = 'cosmetic-archive/';
/** Cloudflare accepts at most 30 URLs in one purge-by-URL call on every plan. */
export const PURGE_BATCH = 30;

const SHA = /^[0-9a-f]{64}$/;

export type RevocationAction = 'cosmetic_revoke' | 'cosmetic_unrevoke';
export const isRevocationAction = (a: string): a is RevocationAction =>
  a === 'cosmetic_revoke' || a === 'cosmetic_unrevoke';

function versionTarget(t: string): string {
  if (!uuid.safeParse(t).success) throw new ApiError('VALIDATION_FAILED', 'targetId must be an asset version id');
  return t;
}

/** Whether the version's latest revocation row is a REVOKE. */
async function isRevoked(sql: AnySql, versionId: string): Promise<boolean> {
  const [r] = await sql<{ action: string }[]>`
    SELECT action FROM content.cosmetic_revocations WHERE asset_version_id = ${versionId} ORDER BY id DESC LIMIT 1`;
  return r?.action === 'REVOKE';
}

async function versionFiles(sql: AnySql, versionId: string) {
  const [v] = await sql<{ asset_id: string; version: number; item_type: string; files: unknown }[]>`
    SELECT asset_id, version, item_type, files FROM content.cosmetic_asset_versions WHERE asset_version_id = ${versionId}`;
  if (!v) throw new ApiError('NOT_FOUND', 'asset version not found');
  const files = (v.files ?? {}) as Record<string, { sha256?: unknown }>;
  const hashes = [
    ...new Set(
      Object.values(files).flatMap((f) => (typeof f?.sha256 === 'string' && SHA.test(f.sha256) ? [f.sha256] : [])),
    ),
  ].sort();
  return { assetId: v.asset_id, version: v.version, itemType: v.item_type, hashes };
}

/** File hashes of `hashes` that another version, not revoked right now, also uses. */
async function sharedHashes(sql: AnySql, versionId: string, hashes: string[]): Promise<Set<string>> {
  if (hashes.length === 0) return new Set();
  const rows = await sql<{ sha: string }[]>`
    SELECT DISTINCT f.value->>'sha256' AS sha
      FROM content.cosmetic_asset_versions v, jsonb_each(v.files) f
     WHERE v.asset_version_id <> ${versionId}
       AND NOT EXISTS (SELECT 1 FROM content.cosmetic_revoked_now r WHERE r.asset_version_id = v.asset_version_id)
       AND f.value->>'sha256' = ANY(${hashes})`;
  return new Set(rows.map((r) => r.sha));
}

/**
 * The facts an approver (or the Owner) confirms: which version, its items in the active release, their live owners
 * and equippers, and how many of its files are shared with another unrevoked version (those stay in storage).
 * Refuses a revoke of a revoked version and an unrevoke of one that is not revoked.
 */
export async function revocationFacts(
  tx: TxSql,
  action: RevocationAction,
  targetId: string,
): Promise<AdminActionReq['params']> {
  const id = versionTarget(targetId);
  if (!(await cosmeticAssetsAvailable(tx)))
    throw new ApiError('FEATURE_UNAVAILABLE', 'cosmetic asset versions are not in this database yet (migration 0056)');
  const v = await versionFiles(tx, id);
  const revoked = await isRevoked(tx, id);
  if (action === 'cosmetic_revoke' && revoked)
    throw new ApiError('INVALID_STATE', 'this asset version is already revoked');
  if (action === 'cosmetic_unrevoke' && !revoked)
    throw new ApiError('INVALID_STATE', 'this asset version is not revoked');
  const shared = await sharedHashes(tx, id, v.hashes);
  const items = await tx<{ item_id: string; owners: string; equipped: string }[]>`
    SELECT i.item_id,
           count(inv.user_id) AS owners,
           count(e.user_id) AS equipped
      FROM content.release_shop_items i
      JOIN content.active_release a ON a.release_id = i.release_id
      LEFT JOIN economy.inventory inv ON inv.item_id = i.item_id
           AND NOT EXISTS (SELECT 1 FROM game.profiles p WHERE p.user_id = inv.user_id AND p.deleted_at IS NOT NULL)
      LEFT JOIN economy.equipment e ON e.user_id = inv.user_id AND e.item_id = inv.item_id
     WHERE i.asset_version_id = ${id}
     GROUP BY i.item_id
     ORDER BY i.item_id`;
  return {
    assetVersionId: id,
    assetId: v.assetId,
    version: v.version,
    itemType: v.itemType,
    items: items.map((i) => i.item_id).join(',') || '(none in the active release)',
    owners: items.reduce((s, i) => s + Number(i.owners), 0),
    equipped: items.reduce((s, i) => s + Number(i.equipped), 0),
    files: v.hashes.length,
    sharedFiles: v.hashes.filter((h) => shared.has(h)).length,
    // what storage does after the confirmation (revoke) or what comes back (unrevoke)
    storage:
      action === 'cosmetic_revoke'
        ? `${v.hashes.length - shared.size} unshared file(s) are archived, deleted from the CDN bucket and purged; ${shared.size} shared file(s) stay`
        : 'archived files are copied back to the CDN bucket',
  };
}

/** Inside the admin transaction: append the REVOKE or UNREVOKE row. Storage runs after the commit. */
export async function executeRevocation(
  tx: TxSql,
  action: RevocationAction,
  targetId: string,
  reason: string,
  actor: string,
): Promise<Record<string, unknown>> {
  const id = versionTarget(targetId);
  const revoked = await isRevoked(tx, id);
  // re-checked here: an approval may arrive after the state changed
  if (action === 'cosmetic_revoke' && revoked)
    throw new ApiError('INVALID_STATE', 'this asset version is already revoked');
  if (action === 'cosmetic_unrevoke' && !revoked)
    throw new ApiError('INVALID_STATE', 'this asset version is not revoked');
  const row = action === 'cosmetic_revoke' ? 'REVOKE' : 'UNREVOKE';
  const [r] = await tx<{ id: string; created_at: Date }[]>`
    INSERT INTO content.cosmetic_revocations (asset_version_id, action, reason, actor)
    VALUES (${id}, ${row}, ${reason.slice(0, 500)}, ${actor.slice(0, 64)}) RETURNING id, created_at`;
  return { cosmeticRevocation: { assetVersionId: id, action: row, at: r!.created_at.toISOString() } };
}

// ------------------------------------------------------------------------------------------------ storage

export interface RevocationStores {
  cosmetic: MediaStore | null;
  media: MediaStore | null;
}

export interface PurgeConfig {
  zoneId: string;
  token: string;
}

export interface StorageResult {
  state: 'REVOKED' | 'ACTIVE';
  /** false when a store or a needed operation is missing; nothing was deleted then */
  complete: boolean;
  problems: string[];
  /** revoked: archived and deleted; active: copied back */
  moved: string[];
  /** revoked: still used by another unrevoked version, left in place */
  kept: string[];
  /** CDN URLs of deleted files */
  urls: string[];
  /** true when the purge call succeeded for every URL; false when the Owner purges them in the dashboard */
  purged: boolean;
}

async function readBytes(store: MediaStore, key: string): Promise<Uint8Array | null> {
  const o = await store.get(key);
  if (!o) return null;
  if (o.body instanceof Uint8Array) return o.body;
  if (o.body instanceof ArrayBuffer) return new Uint8Array(o.body);
  return new Uint8Array(await new Response(o.body).arrayBuffer());
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
}

async function exists(store: MediaStore, key: string): Promise<boolean> {
  return store.head ? store.head(key) : (await store.get(key)) !== null;
}

async function putCopy(store: MediaStore, key: string, bytes: Uint8Array, cacheControl?: string) {
  if (store.putIfAbsent) await store.putIfAbsent(key, bytes, 'image/webp', cacheControl);
  else if (store.put) await store.put(key, bytes, 'image/webp', cacheControl);
  else throw new Error('store cannot write');
}

/** The CDN URLs of `hashes`, only on an allowlisted cosmetic CDN host (never anything else). */
export function cdnUrls(cdnBase: string, hashes: string[]): string[] {
  let host: string;
  try {
    const u = new URL(cdnBase);
    if (u.protocol !== 'https:') return [];
    host = u.host;
  } catch {
    return [];
  }
  if (!(COSMETIC_CDN_HOSTS as readonly string[]).includes(host)) return [];
  const base = cdnBase.replace(/\/+$/, '');
  return hashes.map((h) => `${base}/${h}.webp`);
}

/** Purge-by-URL in batches of PURGE_BATCH. Refuses any URL that is not on an allowlisted cosmetic CDN host. */
export async function purgeUrls(
  purge: PurgeConfig,
  urls: string[],
  fetcher: typeof fetch,
): Promise<{ ok: boolean; problem?: string }> {
  for (const url of urls) {
    const host = new URL(url).host;
    if (!(COSMETIC_CDN_HOSTS as readonly string[]).includes(host))
      return { ok: false, problem: `refused to purge ${host}` };
  }
  for (let i = 0; i < urls.length; i += PURGE_BATCH) {
    const res = await fetcher(
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(purge.zoneId)}/purge_cache`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${purge.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ files: urls.slice(i, i + PURGE_BATCH) }),
      },
    );
    if (!res.ok) return { ok: false, problem: `purge answered ${res.status}` };
  }
  return { ok: true };
}

/**
 * Brings storage in line with the version's current revocation state. Safe to run any number of times. Never deletes
 * a file before its archive copy exists and matches, and never deletes a file another unrevoked version uses.
 */
export async function syncRevokedStorage(
  sql: AnySql,
  stores: RevocationStores,
  opts: { cdnBase: string; purge: PurgeConfig | null; fetcher?: typeof fetch },
  versionId: string,
): Promise<StorageResult> {
  const id = versionTarget(versionId);
  const revoked = await isRevoked(sql, id);
  const { hashes } = await versionFiles(sql, id);
  const out: StorageResult = {
    state: revoked ? 'REVOKED' : 'ACTIVE',
    complete: true,
    problems: [],
    moved: [],
    kept: [],
    urls: [],
    purged: false,
  };
  const { cosmetic, media } = stores;
  if (!cosmetic || !media) {
    out.complete = false;
    out.problems.push('COSMETIC_BUCKET and MEDIA_BUCKET are both needed; storage was not changed');
    return out;
  }
  if (revoked) {
    if (!cosmetic.delete) {
      out.complete = false;
      out.problems.push('the cosmetic bucket binding cannot delete; storage was not changed');
      return out;
    }
    const shared = await sharedHashes(sql, id, hashes);
    for (const h of hashes) {
      if (shared.has(h)) {
        out.kept.push(h);
        continue;
      }
      const key = `${h}.webp`;
      const archive = `${ARCHIVE_PREFIX}${h}.webp`;
      if (await exists(cosmetic, key)) {
        if (!(await exists(media, archive))) {
          const bytes = await readBytes(cosmetic, key);
          if (!bytes) continue; // gone between the two reads
          await putCopy(media, archive, bytes);
        }
        const copy = await readBytes(media, archive);
        if (!copy || (await sha256Hex(copy)) !== h) {
          out.complete = false;
          out.problems.push(`archive copy of ${h} could not be verified; the file was not deleted`);
          continue;
        }
        await cosmetic.delete(key);
      }
      out.moved.push(h);
    }
    out.urls = cdnUrls(opts.cdnBase, out.moved);
    if (out.urls.length > 0 && opts.purge) {
      const p = await purgeUrls(opts.purge, out.urls, opts.fetcher ?? fetch);
      out.purged = p.ok;
      if (!p.ok) out.problems.push(`${p.problem}; purge these URLs in the Cloudflare dashboard`);
    } else if (out.urls.length > 0)
      out.problems.push('no purge token configured; purge these URLs in the Cloudflare dashboard');
    return out;
  }
  for (const h of hashes) {
    const key = `${h}.webp`;
    if (await exists(cosmetic, key)) continue;
    const bytes = await readBytes(media, `${ARCHIVE_PREFIX}${h}.webp`);
    if (!bytes || (await sha256Hex(bytes)) !== h) {
      out.complete = false;
      out.problems.push(`${h} is missing from the CDN bucket and has no verified archive copy`);
      continue;
    }
    await putCopy(cosmetic, key, bytes, COSMETIC_CACHE_CONTROL);
    out.moved.push(h);
  }
  return out;
}

/** Audit row for a storage run (the admin action itself is audited by admin.ts). */
export async function auditStorage(sql: AnySql, actor: string, versionId: string, r: StorageResult) {
  await sql`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail)
            VALUES (${actor}, 'OWNER', 'cosmetic.storage', ${versionId},
                    ${sql.json({ state: r.state, complete: r.complete, moved: r.moved, kept: r.kept, purged: r.purged, problems: r.problems } as never)})`;
}
