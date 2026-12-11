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
}

export async function loadActiveConfig(
  sql: AnySql,
  now: number,
  opts: { fresh?: boolean } = {},
): Promise<ActiveConfig> {
  if (!opts.fresh && cache && now - cache.at < TTL_MS && now >= cache.at) return cache.value;
  const [row] = await sql<{ release_id: string; config: unknown; config_hash: string }[]>`
    SELECT r.release_id, r.config, r.config_hash
    FROM content.active_release a JOIN content.releases r ON r.release_id = a.release_id
    WHERE a.id = 1`;
  if (!row) throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active content release');
  const base = validateStoredConfig(row.config);
  const flags = await sql<{ flag: string; enabled: boolean }[]>`
    SELECT flag, enabled FROM ops.runtime_flags WHERE expires_at > ${new Date(now)}`;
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
