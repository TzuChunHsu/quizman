/**
 * Active configuration = config snapshot of the active release (validated at publish time)
 * + unexpired runtime kill-switch overrides (ops.runtime_flags). Cached per isolate for a few seconds;
 * transactional code re-reads the active pointer inside its own transaction when it matters.
 * If the CMS is down nothing here changes: the game keeps the last active release (plan §06).
 */
import type { AnySql } from '@ka/db';
import { ApiError, validateConfig, type GameConfig } from '@ka/shared';

export interface ActiveConfig {
  releaseId: string;
  configHash: string;
  config: GameConfig;
  /** runtime overrides that are currently in force */
  overrides: Record<string, boolean>;
}

let cache: { at: number; value: ActiveConfig; key: string; flagsKey: string } | null = null;
const TTL_MS = 3000;

export function clearConfigCache() {
  cache = null;
  parsedConfigs.clear();
}

/**
 * Home themes were removed on 2026-12-21. The release that is active while this version deploys still carries their
 * flag and slot, and strict validation would refuse it. Delete this once a release published without them is active.
 */
function withoutRetiredThemes(raw: unknown): unknown {
  const c = structuredClone(raw) as {
    flags?: Record<string, unknown>;
    shop?: { rotation?: { eligibleTypes?: string[] } };
    experience?: { wardrobe?: { slots?: string[] } };
  };
  if (c.flags) {
    delete c.flags.dynamicHomeThemes;
    delete c.flags.dynamicLoadingThemes;
  }
  const rotation = c.shop?.rotation;
  if (rotation?.eligibleTypes) rotation.eligibleTypes = rotation.eligibleTypes.filter((t) => t !== 'home_theme');
  const wardrobe = c.experience?.wardrobe;
  if (wardrobe?.slots) wardrobe.slots = wardrobe.slots.filter((s) => s !== 'home_theme');
  return c;
}

/** Parsed release configs by release id + hash. A release's config never changes once published. */
const parsedConfigs = new Map<string, GameConfig>();

export interface ActivePointerRow {
  release_id: string;
  config_hash: string;
  flags: { flag: string; enabled: boolean }[];
}

/**
 * Columns that read the active pointer, its hash and the live kill switches, for embedding in a hot-path query so the
 * per-request refresh rides along with the query the request makes anyway (docs/PERFORMANCE_BENCHMARK.md §solo v3).
 * Use with applyActivePointer(). Selects ap_release_id, ap_config_hash, ap_flags.
 */
export const ACTIVE_POINTER_COLUMNS = (sql: AnySql, now: number) => sql`
  (SELECT a.release_id FROM content.active_release a WHERE a.id = 1) AS ap_release_id,
  (SELECT r2.config_hash FROM content.active_release a JOIN content.releases r2 ON r2.release_id = a.release_id WHERE a.id = 1) AS ap_config_hash,
  COALESCE((SELECT json_agg(json_build_object('flag', f.flag, 'enabled', f.enabled))
            FROM ops.runtime_flags f WHERE f.expires_at > ${new Date(now)}), '[]'::json) AS ap_flags`;

export async function loadActiveConfig(
  sql: AnySql,
  now: number,
  opts: { fresh?: boolean; maxAgeMs?: number } = {},
): Promise<ActiveConfig> {
  const ttl = opts.maxAgeMs ?? TTL_MS;
  if (!opts.fresh && cache && now - cache.at < ttl && now >= cache.at) return cache.value;
  // One small round trip per refresh: the active pointer, its hash and the live kill switches. The config document
  // itself (about 10 KB) is read only when the active release changes (F-CONN-03).
  const [row] = await sql<ActivePointerRow[]>`
    SELECT r.release_id, r.config_hash,
      COALESCE((SELECT json_agg(json_build_object('flag', f.flag, 'enabled', f.enabled))
                FROM ops.runtime_flags f WHERE f.expires_at > ${new Date(now)}), '[]'::json) AS flags
    FROM content.active_release a JOIN content.releases r ON r.release_id = a.release_id
    WHERE a.id = 1`;
  if (!row) {
    cache = null;
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active content release', { reason: 'NO_ACTIVE_RELEASE' });
  }
  return applyActivePointer(sql, now, row);
}

/**
 * Turn an active-pointer row (from loadActiveConfig or ACTIVE_POINTER_COLUMNS) into the active config and refresh the
 * per-isolate cache. Reads the config document only when the active release or its hash changed.
 */
export async function applyActivePointer(sql: AnySql, now: number, row: ActivePointerRow): Promise<ActiveConfig> {
  if (!row.release_id || !row.config_hash) throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active content release');
  const key = `${row.release_id}\u0000${row.config_hash}`;
  const flagsKey = JSON.stringify(row.flags);
  // same release, same hash, same kill switches as the cached value: reuse it (no clone, no config read)
  if (cache && cache.key === key && cache.flagsKey === flagsKey) {
    cache = { ...cache, at: now };
    return cache.value;
  }
  let base = parsedConfigs.get(key);
  if (!base) {
    const [c] = await sql<{ config: unknown }[]>`
      SELECT config FROM content.releases WHERE release_id = ${row.release_id} AND config_hash = ${row.config_hash}`;
    if (!c) throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active content release');
    base = validateConfig(withoutRetiredThemes(c.config));
    parsedConfigs.clear();
    parsedConfigs.set(key, base);
  }
  const flags = row.flags;
  const overrides: Record<string, boolean> = {};
  const config: GameConfig = structuredClone(base);
  for (const f of flags) {
    overrides[f.flag] = f.enabled;
    if (f.flag === 'maintenance') config.global.maintenance = f.enabled;
    else if (f.flag === 'classic') config.global.modeEnabled.CLASSIC = config.global.modeEnabled.CLASSIC && f.enabled;
    else if (f.flag === 'topic') config.global.modeEnabled.TOPIC = config.global.modeEnabled.TOPIC && f.enabled;
    else if (f.flag in config.flags) {
      // kill switches can only DISABLE a feature that the release enables, never enable a disabled one
      const k = f.flag as keyof GameConfig['flags'];
      (config.flags as Record<string, boolean>)[k] = (config.flags[k] as boolean) && f.enabled;
    }
  }
  const value = { releaseId: row.release_id, configHash: row.config_hash, config, overrides };
  cache = { at: now, value, key, flagsKey };
  return value;
}
