/**
 * On-demand Theme Asset Cache Manager (V5 Part C: C01–C03).
 *
 * - Built-in default themes (`classic-light`, `minimal-dark`) are bundled and never evicted.
 * - Shop thumbnails are fetched separately; full theme packs download only on preview/equip.
 * - Assets are keyed by immutable SHA-256 content hash so shared assets deduplicate across themes.
 * - Bounded LRU eviction protects the currently equipped theme and built-in defaults.
 * - Supports Wi-Fi-preferred policy for dynamic/large themes, retry/fallback, and user cache clearing.
 */

export interface CachedAssetEntry {
  hash: string;
  sizeBytes: number;
  etag?: string;
  lastUsedAt: number;
  themeIds: string[];
}

export interface ThemeCacheOptions {
  maxBytes: number;
  wifiOnlyLargeAssets: boolean;
  largeAssetThresholdBytes: number;
}

export const DEFAULT_THEME_CACHE_OPTIONS: ThemeCacheOptions = {
  maxBytes: 64 * 1024 * 1024, // 64 MiB default cap
  wifiOnlyLargeAssets: true,
  largeAssetThresholdBytes: 3 * 1024 * 1024, // 3 MiB static/dynamic boundary
};

export const BUILTIN_THEME_IDS = new Set(['classic-light', 'minimal-dark']);

export class ThemeAssetCache {
  private entries = new Map<string, CachedAssetEntry>();
  private equippedThemeId = 'classic-light';

  constructor(private options: ThemeCacheOptions = DEFAULT_THEME_CACHE_OPTIONS) {}

  setEquippedTheme(themeId: string): void {
    this.equippedThemeId = themeId;
  }

  getEquippedTheme(): string {
    return this.equippedThemeId;
  }

  has(hash: string): boolean {
    return this.entries.has(hash);
  }

  get(hash: string, nowMs: number): CachedAssetEntry | null {
    const entry = this.entries.get(hash);
    if (!entry) return null;
    entry.lastUsedAt = nowMs;
    return entry;
  }

  totalBytes(): number {
    let sum = 0;
    for (const e of this.entries.values()) sum += e.sizeBytes;
    return sum;
  }

  /** Check whether a download should proceed under the user's Wi-Fi preference (C03). */
  canDownload(totalDownloadBytes: number, isOnWifi: boolean, userConfirmedCellular = false): { allowed: boolean; reason?: 'WIFI_PREFERRED' } {
    if (
      !isOnWifi &&
      !userConfirmedCellular &&
      this.options.wifiOnlyLargeAssets &&
      totalDownloadBytes > this.options.largeAssetThresholdBytes
    ) {
      return { allowed: false, reason: 'WIFI_PREFERRED' };
    }
    return { allowed: true };
  }

  /** Insert or touch a content-hashed asset and evict LRU unprotected entries if over budget. */
  put(entry: Omit<CachedAssetEntry, 'lastUsedAt'>, nowMs: number): { evictedHashes: string[] } {
    const existing = this.entries.get(entry.hash);
    if (existing) {
      existing.lastUsedAt = nowMs;
      existing.etag = entry.etag ?? existing.etag;
      for (const tid of entry.themeIds) {
        if (!existing.themeIds.includes(tid)) existing.themeIds.push(tid);
      }
      return { evictedHashes: [] };
    }
    this.entries.set(entry.hash, { ...entry, lastUsedAt: nowMs });
    return { evictedHashes: this.evictToBudget() };
  }

  private isProtected(entry: CachedAssetEntry): boolean {
    return entry.themeIds.some((tid) => tid === this.equippedThemeId || BUILTIN_THEME_IDS.has(tid));
  }

  private evictToBudget(): string[] {
    const evicted: string[] = [];
    if (this.totalBytes() <= this.options.maxBytes) return evicted;
    const candidates = [...this.entries.values()]
      .filter((e) => !this.isProtected(e))
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
    for (const c of candidates) {
      if (this.totalBytes() <= this.options.maxBytes) break;
      this.entries.delete(c.hash);
      evicted.push(c.hash);
    }
    return evicted;
  }

  /** User-triggered cache clear: removes all cached assets except currently equipped & built-in defaults. */
  clearUnused(): { removedCount: number; freedBytes: number } {
    let removedCount = 0;
    let freedBytes = 0;
    for (const [hash, entry] of this.entries) {
      if (this.isProtected(entry)) continue;
      this.entries.delete(hash);
      removedCount++;
      freedBytes += entry.sizeBytes;
    }
    return { removedCount, freedBytes };
  }
}

/** Fallback resolution when a theme download fails or manifest is incompatible with current app version (B06, C01). */
export function resolveFallbackThemeId(preferredFallback?: string): 'classic-light' | 'minimal-dark' {
  return preferredFallback === 'minimal-dark' ? 'minimal-dark' : 'classic-light';
}
