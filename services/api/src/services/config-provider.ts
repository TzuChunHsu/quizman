/**
 * Active configuration = config snapshot of the active release (validated at publish time)
 * + unexpired runtime kill-switch overrides (ops.runtime_flags). Cached per isolate for a few seconds;
 * transactional code re-reads the active pointer inside its own transaction when it matters.
 * If the CMS is down nothing here changes: the game keeps the last active release (plan §06).
 */
import type { AnySql } from '@ka/db';
import { ApiError, DEFAULT_CONFIG, deepMerge, validateConfig, withDefaultScoring, type GameConfig } from '@ka/shared';
import { clearSharedCaches } from './shared-cache';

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
  clearSharedCaches();
}

/** What a config is made of: the release, its config and the kill switches in force. The key for anything derived. */
export const configKey = (a: Pick<ActiveConfig, 'releaseId' | 'configHash' | 'overrides'>) =>
  `${a.releaseId}|${a.configHash}|${JSON.stringify(a.overrides)}`;

/**
 * A release keeps the config it was published with, so the one that is active while a new version deploys lacks every key
 * that version added. Strict validation would refuse it and the post-deploy smoke would roll the Worker back (it did on
 * 2026-12-22). Keys the release has always win; keys it never knew take this version's defaults until the next publish.
 * What this version removed is the other way round (home themes, the RevenueCat provider): the release still names it,
 * so it is dropped.
 */
export function readableReleaseConfig(raw: unknown): unknown {
  const c = structuredClone(raw) as {
    flags?: Record<string, unknown>;
    pvp?: { mc?: Record<string, unknown>; text?: Record<string, unknown> };
    room?: Record<string, unknown>;
    rewards?: Record<string, unknown>;
    ranked?: Record<string, unknown>;
    shop?: {
      clubPass?: Record<string, unknown>;
      iap?: Record<string, unknown>;
      rotation?: { eligibleTypes?: string[] };
    };
    experience?: { wardrobe?: { slots?: string[] } };
  };
  if (c.flags) {
    delete c.flags.dynamicHomeThemes;
    delete c.flags.dynamicLoadingThemes;
    delete c.flags.customRedeemIos;
  }
  if (c.shop?.iap) delete c.shop.iap.provider;
  // Published snapshots are immutable. Ignore only the retired benefit when loading a pinned release.
  if (c.shop?.clubPass) delete c.shop.clubPass.adFreeTicketsPerDay;
  const rotation = c.shop?.rotation;
  if (rotation?.eligibleTypes) rotation.eligibleTypes = rotation.eligibleTypes.filter((t) => t !== 'home_theme');
  const wardrobe = c.experience?.wardrobe;
  if (wardrobe?.slots) wardrobe.slots = wardrobe.slots.filter((s) => s !== 'home_theme');
  const merged = deepMerge(DEFAULT_CONFIG, c);
  // Preserve explicit legacy versions without stacking a new flat bonus on multipliers.
  for (const mode of ['mc', 'text'] as const) {
    if (c.pvp?.[mode] && !Object.hasOwn(c.pvp[mode]!, 'finalBonusPoints')) delete merged.pvp[mode].finalBonusPoints;
  }
  if (c.room && !Object.hasOwn(c.room, 'finalBonusDefault')) delete merged.room.finalBonusDefault;
  if (c.ranked && !Object.hasOwn(c.ranked, 'scoringVersion')) delete merged.ranked.scoringVersion;
  // Owner, 2026-12-30: two free names, because the first-login name uses one. A release published before then holds the
  // old default; every later one holds tenExtraCoinsPerCorrect and is read as it is written.
  if (c.rewards && !Object.hasOwn(c.rewards, 'tenExtraCoinsPerCorrect') && merged.user.freeNicknameChanges === 1)
    merged.user = { ...merged.user, freeNicknameChanges: DEFAULT_CONFIG.user.freeNicknameChanges };
  // Published versioned releases already carry a deliberate policy, including overrides.
  if (merged.ranked.scoringVersion !== undefined) return merged;
  // Upgrade only the previous shipped defaults for the unversioned launch snapshot.
  const prior = {
    streak5: 4,
    streak8: 6,
    fastPoints: 3,
    accuratePoints: 3,
    closePoints: 3,
    dominantPoints: 2,
    breakerPoints: 3,
    maxBonus: 10,
  };
  const performance = { ...merged.rating.performance };
  for (const key of Object.keys(prior) as (keyof typeof prior)[]) {
    if (performance[key] === prior[key]) performance[key] = DEFAULT_CONFIG.rating.performance[key];
  }
  merged.rating = {
    ...merged.rating,
    performance,
    softResetFactor:
      merged.rating.softResetFactor === 0.4 ? DEFAULT_CONFIG.rating.softResetFactor : merged.rating.softResetFactor,
  };
  if (merged.tiers.legendMinGames === 20)
    merged.tiers = { ...merged.tiers, legendMinGames: DEFAULT_CONFIG.tiers.legendMinGames };
  return withDefaultScoring(merged);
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
    base = validateConfig(readableReleaseConfig(c.config));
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
