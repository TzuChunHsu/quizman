/** Published Home Theme manifest catalog. Ownership and bundles live in the existing shop service. */
import type { Sql } from '@ka/db';
import {
  ApiError,
  LAUNCH_HOME_THEMES,
  isThemeCompatible,
  ThemeManifestZ,
  type GameConfig,
  type LaunchHomeThemeCatalogItem,
} from '@ka/shared';

/**
 * Return player-visible Home Themes filtered by feature flag, app compatibility, and publication status (B01, B03, C01).
 * Unapproved DRAFT themes are hidden from the public shop unless `includeDraftPreview` is explicitly set for QA/CMS.
 */
export function listHomeThemesForPlayer(
  cfg: GameConfig,
  appVersion: string | undefined,
  options: { includeDraftPreview?: boolean } = {},
): {
  enabled: boolean;
  dynamicLoadingEnabled: boolean;
  themes: LaunchHomeThemeCatalogItem[];
} {
  // The release manifest contract uses numeric X.Y.Z only. Do not guess a version for a legacy request or accept
  // malformed components that compareSemver would coerce to NaN. Clients still have their local built-in theme.
  if (
    appVersion === undefined ||
    !/^\d+\.\d+\.\d+$/.test(appVersion) ||
    !appVersion.split('.').every((part) => Number.isSafeInteger(Number(part)))
  ) {
    return { enabled: false, dynamicLoadingEnabled: false, themes: [] };
  }
  if (!cfg.flags.dynamicHomeThemes) {
    return {
      enabled: false,
      dynamicLoadingEnabled: cfg.flags.dynamicLoadingThemes,
      themes: LAUNCH_HOME_THEMES.filter(
        (t) => t.channel === 'FREE_DEFAULT' && isThemeCompatible(t.manifest, appVersion),
      ),
    };
  }
  const themes = LAUNCH_HOME_THEMES.filter((t) => {
    if (!options.includeDraftPreview && t.publishStatus !== 'PUBLISHED') return false;
    return isThemeCompatible(t.manifest, appVersion);
  });
  return {
    enabled: true,
    dynamicLoadingEnabled: cfg.flags.dynamicLoadingThemes,
    themes,
  };
}

export function assertRetentionV5Enabled(cfg: GameConfig): void {
  if (!cfg.flags.retentionV5) {
    throw new ApiError('MODE_DISABLED', 'retention V5 cleanup is disabled until backup and restore gates pass');
  }
}

/** Only manifests present in the active signed shop release are public. */
export async function loadPublishedHomeThemes(
  sql: Sql,
  releaseId: string,
  cfg: GameConfig,
  appVersion: string | undefined,
) {
  const defaults = listHomeThemesForPlayer(cfg, appVersion);
  if (!defaults.enabled || appVersion === undefined) return defaults;
  const rows = await sql<{ item_id: string; asset_id: string; name: string; manifest_json: unknown }[]>`
    SELECT i.item_id, i.asset_id, i.name, t.manifest_json
    FROM content.release_shop_items i JOIN economy.home_theme_manifests t
      ON i.asset_id = t.theme_id || '-v' || t.version::text
    WHERE i.release_id = ${releaseId} AND i.item_type = 'home_theme' AND t.publish_status = 'PUBLISHED'
    ORDER BY i.sort, i.item_id`;
  const themes = rows.flatMap((row) => {
    const parsed = ThemeManifestZ.safeParse(row.manifest_json);
    if (!parsed.success || !isThemeCompatible(parsed.data, appVersion)) return [];
    return [
      {
        themeId: parsed.data.theme_id,
        itemId: row.item_id,
        assetId: row.asset_id,
        nameZhTW: row.name,
        publishStatus: 'PUBLISHED' as const,
        manifest: parsed.data,
      },
    ];
  });
  return { ...defaults, themes };
}
