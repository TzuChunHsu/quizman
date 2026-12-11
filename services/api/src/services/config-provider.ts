/**
 * Active configuration = config snapshot of the active release (validated at publish time)
 * + unexpired runtime kill-switch overrides (ops.runtime_flags). Cached per isolate for a few seconds;
 * transactional code re-reads the active pointer inside its own transaction when it matters.
 * If the CMS is down nothing here changes: the game keeps the last active release (plan §06).
 */
import type { AnySql } from '@ka/db';
import { ApiError, validateStoredConfig, type GameConfig } from '@ka/shared';

export interface ActiveConfig {
  releaseId: string;
  configHash: string;
  config: GameConfig;
  /** runtime overrides that are currently in force */
  overrides: Record<string, boolean>;
}

let cache: { at: number; value: ActiveConfig } | null = null;
const TTL_MS = 3000;

export function clearConfigCache() {
  cache = null;
  parsedConfigs.clear();
}

/** Parsed release configs by release id + hash. A release's config never changes once published. */
const parsedConfigs = new Map<string, GameConfig>();

export async function loadActiveConfig(
  sql: AnySql,
  now: number,
  opts: { fresh?: boolean } = {},
): Promise<ActiveConfig> {
  if (!opts.fresh && cache && now - cache.at < TTL_MS && now >= cache.at) return cache.value;
  // One small round trip per refresh: the active pointer, its hash and the live kill switches. The config document
  // itself (about 10 KB) is read only when the active release changes (F-CONN-03).
  const [row] = await sql<{ release_id: string; config_hash: string; flags: { flag: string; enabled: boolean }[] }[]>`
    SELECT r.release_id, r.config_hash,
      COALESCE((SELECT json_agg(json_build_object('flag', f.flag, 'enabled', f.enabled))
                FROM ops.runtime_flags f WHERE f.expires_at > ${new Date(now)}), '[]'::json) AS flags
    FROM content.active_release a JOIN content.releases r ON r.release_id = a.release_id
    WHERE a.id = 1`;
  if (!row) throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active content release');
  const key = `${row.release_id}\u0000${row.config_hash}`;
  let base = parsedConfigs.get(key);
  if (!base) {
    const [c] = await sql<{ config: unknown }[]>`
      SELECT config FROM content.releases WHERE release_id = ${row.release_id} AND config_hash = ${row.config_hash}`;
    if (!c) throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active content release');
    base = validateStoredConfig(c.config);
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
    else if (f.flag in config.flags && f.flag !== 'customRedeem') {
      // kill switches can only DISABLE a feature that the release enables, never enable a disabled one
      const k = f.flag as keyof GameConfig['flags'];
      (config.flags as Record<string, boolean>)[k] = (config.flags[k] as boolean) && f.enabled;
    }
  }
  const value = { releaseId: row.release_id, configHash: row.config_hash, config, overrides };
  cache = { at: now, value };
  return value;
}
