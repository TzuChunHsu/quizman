/** Published Home Theme manifest catalog. Ownership and bundles live in the existing shop service. */
import {
  ApiError,
  LAUNCH_HOME_THEMES,
  isThemeCompatible,
  type GameConfig,
  type LaunchHomeThemeCatalogItem,
} from '@ka/shared';

/**
 * Return player-visible Home Themes filtered by feature flag, app compatibility, and publication status (B01, B03, C01).
 * Unapproved DRAFT themes are hidden from the public shop unless `includeDraftPreview` is explicitly set for QA/CMS.
 */
export function listHomeThemesForPlayer(
  cfg: GameConfig,
  appVersion: string,
  options: { includeDraftPreview?: boolean } = {},
): {
  enabled: boolean;
  dynamicLoadingEnabled: boolean;
  themes: LaunchHomeThemeCatalogItem[];
} {
  if (!cfg.flags.dynamicHomeThemes) {
    return {
      enabled: false,
      dynamicLoadingEnabled: cfg.flags.dynamicLoadingThemes,
      themes: LAUNCH_HOME_THEMES.filter((t) => t.channel === 'FREE_DEFAULT'),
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
