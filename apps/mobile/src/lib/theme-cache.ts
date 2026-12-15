/**
 * On-demand Theme Asset Cache Manager (V5 Part B3 / Part C).
 *
 * - Built-in default themes (`classic-light`, `minimal-dark`) are bundled and never evicted.
 * - Shop thumbnails are fetched separately; full theme packs download only on preview/equip.
 * - Assets are keyed by immutable SHA-256 content hash so shared assets deduplicate across themes.
 * - Verifies allowed HTTPS origins, safe asset paths, MIME types, exact byte size, and SHA-256 digest.
 * - Persists files & cache index to device storage (`ThemeFileStorage`), physically deletes evicted files,
 *   and restores cache state on app restart.
 * - Bounded 64 MiB LRU eviction protects the currently equipped theme and built-in defaults.
 */

export interface CachedAssetEntry {
  hash: string;
  sizeBytes: number;
  mimeType?: string;
  etag?: string;
  lastUsedAt: number;
  themeIds: string[];
}

export interface ThemeCacheOptions {
  maxBytes: number;
  wifiOnlyLargeAssets: boolean;
  largeAssetThresholdBytes: number;
  maxSingleAssetBytes?: number;
}

export interface ThemeFileStorage {
  readIndex(): Promise<{ equippedThemeId?: string; entries: CachedAssetEntry[] } | null>;
  writeIndex(data: { equippedThemeId: string; entries: CachedAssetEntry[] }): Promise<void>;
  hasAsset(hash: string): Promise<boolean>;
  writeAsset(hash: string, bytes: Uint8Array): Promise<void>;
  deleteAsset(hash: string): Promise<void>;
}

export const DEFAULT_THEME_CACHE_OPTIONS: ThemeCacheOptions = {
  maxBytes: 64 * 1024 * 1024, // 64 MiB default cap
  wifiOnlyLargeAssets: true,
  largeAssetThresholdBytes: 3 * 1024 * 1024, // 3 MiB static/dynamic boundary
  maxSingleAssetBytes: 10 * 1024 * 1024, // 10 MiB dynamic theme ceiling
};

export const BUILTIN_THEME_IDS = new Set(['classic-light', 'minimal-dark']);
export const ALLOWED_THEME_MIMES = new Set(['image/webp', 'image/png', 'image/avif', 'application/json']);

export function validateThemeAssetUrl(url: string, allowedOrigins: readonly string[]): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('invalid theme asset URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('theme asset URL must use HTTPS');
  }
  if (parsed.username || parsed.password || parsed.hash)
    throw new Error('invalid theme asset URL credentials or fragment');
  // URL parsing normalizes dot segments before pathname inspection; check the original path as well.
  const originalPath = url.split(/[?#]/, 1)[0]!;
  if (/[\\]|(?:^|\/)\.\.?(?:\/|$)|%(?:2e|2f|5c|25)/i.test(originalPath))
    throw new Error('unsafe path traversal in theme asset URL');
  if (!allowedOrigins.includes(parsed.origin)) throw new Error('unapproved theme asset origin');
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class ThemeAssetCache {
  private entries = new Map<string, CachedAssetEntry>();
  private equippedThemeId = 'classic-light';

  constructor(
    private options: ThemeCacheOptions = DEFAULT_THEME_CACHE_OPTIONS,
    private storage?: ThemeFileStorage,
  ) {}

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

  /** Restore cache index and equipped theme from device storage after app restart (B3). */
  async restoreFromStorage(): Promise<{ restoredEntries: number; prunedMissing: number }> {
    if (!this.storage) return { restoredEntries: 0, prunedMissing: 0 };
    const saved = await this.storage.readIndex();
    if (!saved) return { restoredEntries: 0, prunedMissing: 0 };
    if (saved.equippedThemeId) this.equippedThemeId = saved.equippedThemeId;
    let restoredEntries = 0;
    let prunedMissing = 0;
    this.entries.clear();
    for (const entry of saved.entries) {
      if (!/^[0-9a-f]{64}$/i.test(entry.hash)) {
        prunedMissing++;
        continue;
      }
      if (await this.storage.hasAsset(entry.hash)) {
        this.entries.set(entry.hash, { ...entry, themeIds: [...entry.themeIds] });
        restoredEntries++;
      } else {
        prunedMissing++;
      }
    }
    if (prunedMissing > 0) await this.persistIndex();
    return { restoredEntries, prunedMissing };
  }

  private async persistIndex(): Promise<void> {
    if (!this.storage) return;
    await this.storage.writeIndex({
      equippedThemeId: this.equippedThemeId,
      entries: [...this.entries.values()],
    });
  }

  /** Check whether a download should proceed under the user's Wi-Fi preference (B3). */
  canDownload(
    totalDownloadBytes: number,
    isOnWifi: boolean,
    userConfirmedCellular = false,
  ): { allowed: boolean; reason?: 'WIFI_PREFERRED' } {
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

  /**
   * Download, verify (origin, MIME, byte size, SHA-256), persist to storage, and physically evict LRU entries (B3).
   * Shared hashes already in cache skip network I/O and merely attach `themeId`.
   */
  async downloadAndVerifyAsset(params: {
    url: string;
    expectedHash: string;
    expectedBytes: number;
    mimeType: string;
    themeId: string;
    allowedOrigins: readonly string[];
    fetcher: (url: string, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; contentType?: string; etag?: string }>;
    signal?: AbortSignal;
    nowMs?: number;
  }): Promise<{ fromCache: boolean; evictedHashes: string[] }> {
    const now = params.nowMs ?? Date.now();
    const expectedHash = params.expectedHash.toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expectedHash)) {
      throw new Error('expectedHash must be a 64-character lowercase SHA-256 hex string');
    }
    if (!ALLOWED_THEME_MIMES.has(params.mimeType)) {
      throw new Error(`disallowed theme asset MIME type: ${params.mimeType}`);
    }
    const maxSingle = this.options.maxSingleAssetBytes ?? 10 * 1024 * 1024;
    if (!Number.isInteger(params.expectedBytes) || params.expectedBytes <= 0 || params.expectedBytes > maxSingle) {
      throw new Error(`invalid expectedBytes: ${params.expectedBytes}`);
    }
    validateThemeAssetUrl(params.url, params.allowedOrigins);

    // Content-hash deduplication across themes
    const cached = this.entries.get(expectedHash);
    if (
      cached &&
      (cached.sizeBytes !== params.expectedBytes || (cached.mimeType && cached.mimeType !== params.mimeType))
    )
      throw new Error('cached theme asset metadata does not match its manifest');
    if (cached && (!this.storage || (await this.storage.hasAsset(expectedHash)))) {
      const { evictedHashes } = this.put(
        { hash: expectedHash, sizeBytes: params.expectedBytes, mimeType: params.mimeType, themeIds: [params.themeId] },
        now,
      );
      await this.persistIndex();
      return { fromCache: true, evictedHashes };
    }

    const res = await params.fetcher(params.url, params.signal);
    const baseMime = res.contentType?.split(';')[0]?.trim().toLowerCase();
    if (baseMime !== params.mimeType) throw new Error('server MIME type does not match the theme asset manifest');
    if (res.bytes.byteLength !== params.expectedBytes) {
      throw new Error(`theme asset size mismatch: expected ${params.expectedBytes}, got ${res.bytes.byteLength}`);
    }
    const actualHash = await sha256HexBytes(res.bytes);
    if (actualHash !== expectedHash) {
      throw new Error(`theme asset SHA-256 mismatch: expected ${expectedHash}, got ${actualHash}`);
    }

    if (this.storage) {
      await this.storage.writeAsset(expectedHash, res.bytes);
    }
    const { evictedHashes } = this.put(
      {
        hash: expectedHash,
        sizeBytes: res.bytes.byteLength,
        mimeType: params.mimeType,
        etag: res.etag,
        themeIds: [params.themeId],
      },
      now,
    );
    if (this.storage) {
      for (const h of evictedHashes) await this.storage.deleteAsset(h);
      await this.persistIndex();
    }
    return { fromCache: false, evictedHashes };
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
  clearUnused(): { removedCount: number; freedBytes: number; removedHashes: string[] } {
    let removedCount = 0;
    let freedBytes = 0;
    const removedHashes: string[] = [];
    for (const [hash, entry] of this.entries) {
      if (this.isProtected(entry)) continue;
      this.entries.delete(hash);
      removedHashes.push(hash);
      removedCount++;
      freedBytes += entry.sizeBytes;
    }
    return { removedCount, freedBytes, removedHashes };
  }

  async clearUnusedPersisted(): Promise<{ removedCount: number; freedBytes: number }> {
    const res = this.clearUnused();
    if (this.storage) {
      for (const h of res.removedHashes) await this.storage.deleteAsset(h);
      await this.persistIndex();
    }
    return { removedCount: res.removedCount, freedBytes: res.freedBytes };
  }
}

/** Fallback resolution when a theme download fails or manifest is incompatible with current app version (B1, B3). */
export function resolveFallbackThemeId(preferredFallback?: string): 'classic-light' | 'minimal-dark' {
  return preferredFallback === 'minimal-dark' ? 'minimal-dark' : 'classic-light';
}
