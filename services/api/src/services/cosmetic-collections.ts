/**
 * Home Themes & Cosmetic Collections Service (V5 Parts B & C).
 *
 * Economic & entitlement invariants (B02, B04, B06):
 * - Reuses the existing wallet, inventory, and entitlement ledger (no second economy).
 * - Strictly separates PERMANENT purchases from CLUB_ACCESS entitlements: club expiration NEVER revokes
 *   permanently purchased items, and delisted items stay permanently owned.
 * - Bundle purchases inspect already-owned items to prevent duplicate charges and apply CMS-configured
 *   discount policy (`PROPORTIONAL`, `FIXED_CREDIT`, or `NONE`).
 * - Prices are CMS-managed; unapproved DRAFT themes are never sold as published products.
 */
import {
  ApiError,
  LAUNCH_HOME_THEMES,
  isThemeCompatible,
  type CosmeticType,
  type EntitlementGrantKind,
  type GameConfig,
  type LaunchHomeThemeCatalogItem,
} from '@ka/shared';

export interface CosmeticEntitlementRecord {
  itemId: string;
  cosmeticType: CosmeticType;
  grantKind: EntitlementGrantKind;
  expiresAtMs: number | null;
}

/**
 * Determine whether a player currently has access to an item, and whether that access is PERMANENT or CLUB_ACCESS.
 * Permanent ownership ALWAYS takes precedence over an expired club pass (B02).
 */
export function resolveEffectiveCosmeticAccess(
  entitlements: readonly CosmeticEntitlementRecord[],
  itemId: string,
  nowMs: number,
): { hasAccess: boolean; permanent: boolean; viaClub: boolean } {
  let permanent = false;
  let viaClub = false;
  for (const e of entitlements) {
    if (e.itemId !== itemId) continue;
    if (e.grantKind === 'PERMANENT') {
      permanent = true;
    } else if (e.grantKind === 'CLUB_ACCESS' && (e.expiresAtMs === null || e.expiresAtMs > nowMs)) {
      viaClub = true;
    }
  }
  return { hasAccess: permanent || viaClub, permanent, viaClub };
}

export interface CollectionItemSpec {
  itemId: string;
  cosmeticType: CosmeticType;
  unitPrice: number;
}

export interface CosmeticCollectionSpec {
  collectionId: string;
  nameZhTW: string;
  nameEn: string;
  currency: 'coins' | 'gems';
  bundlePrice: number;
  ownedDiscountPolicy: 'NONE' | 'PROPORTIONAL' | 'FIXED_CREDIT';
  availableFromMs: number | null;
  availableUntilMs: number | null;
  publishStatus: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  items: CollectionItemSpec[];
}

export interface CollectionQuote {
  collectionId: string;
  currency: 'coins' | 'gems';
  originalBundlePrice: number;
  finalPrice: number;
  alreadyOwnedItemIds: string[];
  itemsToGrant: CollectionItemSpec[];
  purchasable: boolean;
  reason?: 'ALL_OWNED' | 'NOT_AVAILABLE' | 'FLAG_DISABLED';
}

/**
 * Quote a Cosmetic Collection bundle for a specific player (B04, B06).
 * Prevents duplicate charges when all items are already permanently owned, and applies proportional
 * reduction for partially owned bundles so players only pay for unowned items.
 */
export function quoteCollectionBundle(
  cfg: GameConfig,
  collection: CosmeticCollectionSpec,
  entitlements: readonly CosmeticEntitlementRecord[],
  nowMs: number,
): CollectionQuote {
  if (!cfg.flags.cosmeticCollections) {
    return {
      collectionId: collection.collectionId,
      currency: collection.currency,
      originalBundlePrice: collection.bundlePrice,
      finalPrice: collection.bundlePrice,
      alreadyOwnedItemIds: [],
      itemsToGrant: [],
      purchasable: false,
      reason: 'FLAG_DISABLED',
    };
  }
  const inWindow =
    collection.publishStatus === 'PUBLISHED' &&
    (collection.availableFromMs === null || nowMs >= collection.availableFromMs) &&
    (collection.availableUntilMs === null || nowMs <= collection.availableUntilMs);

  const alreadyOwnedItemIds: string[] = [];
  const itemsToGrant: CollectionItemSpec[] = [];
  for (const item of collection.items) {
    const access = resolveEffectiveCosmeticAccess(entitlements, item.itemId, nowMs);
    if (access.permanent) alreadyOwnedItemIds.push(item.itemId);
    else itemsToGrant.push(item);
  }

  if (!inWindow) {
    return {
      collectionId: collection.collectionId,
      currency: collection.currency,
      originalBundlePrice: collection.bundlePrice,
      finalPrice: 0,
      alreadyOwnedItemIds,
      itemsToGrant,
      purchasable: false,
      reason: 'NOT_AVAILABLE',
    };
  }

  if (itemsToGrant.length === 0) {
    return {
      collectionId: collection.collectionId,
      currency: collection.currency,
      originalBundlePrice: collection.bundlePrice,
      finalPrice: 0,
      alreadyOwnedItemIds,
      itemsToGrant: [],
      purchasable: false,
      reason: 'ALL_OWNED',
    };
  }

  let finalPrice = collection.bundlePrice;
  if (alreadyOwnedItemIds.length > 0) {
    const totalUnit = collection.items.reduce((a, b) => a + b.unitPrice, 0);
    const unownedUnit = itemsToGrant.reduce((a, b) => a + b.unitPrice, 0);
    if (collection.ownedDiscountPolicy === 'PROPORTIONAL' && totalUnit > 0) {
      finalPrice = Math.max(1, Math.round((collection.bundlePrice * unownedUnit) / totalUnit));
    } else if (collection.ownedDiscountPolicy === 'FIXED_CREDIT') {
      const ownedUnit = totalUnit - unownedUnit;
      finalPrice = Math.max(1, collection.bundlePrice - ownedUnit);
    }
  }

  return {
    collectionId: collection.collectionId,
    currency: collection.currency,
    originalBundlePrice: collection.bundlePrice,
    finalPrice,
    alreadyOwnedItemIds,
    itemsToGrant,
    purchasable: true,
  };
}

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
