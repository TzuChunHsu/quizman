import { describe, expect, it } from 'vitest';
import { ThemeAssetCache, resolveFallbackThemeId, type CachedAssetEntry, type ThemeFileStorage } from './theme-cache';
import { computeRealProgress, resolveLoadingTier, transitionTransactionOnTimeout } from './loading.logic';
import { pickLoadingTrivia } from './loading-trivia';
import {
  BackgroundSuppressedError,
  MobileRequestOptimizer,
  buildScopedCacheKey,
  computeBackoffMs,
  parseRetryAfterMs,
} from './request-optimizer';
import {
  applyCsDelta,
  buildCsVotePayload,
  canVoteInActiveVote,
  filterAcceptedAnswers,
  type CsView,
} from './survival.logic';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('V5 Mobile Theme Asset Cache (Part B3 / C)', () => {
  it('protects equipped theme during LRU eviction and enforces Wi-Fi preference for large themes', () => {
    const cache = new ThemeAssetCache({
      maxBytes: 1000,
      wifiOnlyLargeAssets: true,
      largeAssetThresholdBytes: 3 * 1024 * 1024,
    });
    cache.setEquippedTheme('warm-corgi');
    cache.put({ hash: 'h-eq', sizeBytes: 600, themeIds: ['warm-corgi'] }, 100);
    cache.put({ hash: 'h-old', sizeBytes: 400, themeIds: ['ocean-story'] }, 200);
    const { evictedHashes } = cache.put({ hash: 'h-new', sizeBytes: 300, themeIds: ['aurora'] }, 300);
    expect(evictedHashes).toEqual(['h-old']);
    expect(cache.has('h-eq')).toBe(true);
    expect(cache.has('h-new')).toBe(true);

    expect(cache.canDownload(5 * 1024 * 1024, false, false)).toEqual({ allowed: false, reason: 'WIFI_PREFERRED' });
    expect(cache.canDownload(5 * 1024 * 1024, false, true)).toEqual({ allowed: true });
    expect(cache.clearUnused().removedCount).toBe(1);
    expect(cache.has('h-eq')).toBe(true);
    expect(resolveFallbackThemeId('minimal-dark')).toBe('minimal-dark');
    expect(resolveFallbackThemeId('unknown')).toBe('classic-light');
  });

  it('verifies SHA-256, origin, MIME, and size on download, persists to storage, physically evicts, and restores on restart', async () => {
    const files = new Map<string, Uint8Array>();
    let savedIndex: { equippedThemeId: string; entries: CachedAssetEntry[] } | null = null;
    const storage: ThemeFileStorage = {
      async readIndex() {
        return savedIndex;
      },
      async writeIndex(data) {
        savedIndex = structuredClone(data);
      },
      async hasAsset(hash) {
        return files.has(hash);
      },
      async writeAsset(hash, bytes) {
        files.set(hash, bytes);
      },
      async deleteAsset(hash) {
        files.delete(hash);
      },
    };

    const bytesA = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const hashA = await sha256Hex(bytesA);
    const bytesB = new Uint8Array([9, 8, 7, 6, 5, 4]);
    const hashB = await sha256Hex(bytesB);

    const cache = new ThemeAssetCache(
      { maxBytes: 10, wifiOnlyLargeAssets: true, largeAssetThresholdBytes: 3 * 1024 * 1024 },
      storage,
    );

    // Reject unapproved origin and disallowed MIME
    await expect(
      cache.downloadAndVerifyAsset({
        url: 'https://evil.example/a.webp',
        expectedHash: hashA,
        expectedBytes: bytesA.byteLength,
        mimeType: 'image/webp',
        themeId: 'theme-a',
        allowedOrigins: ['https://cdn.quizman.app'],
        fetcher: async () => ({ bytes: bytesA, contentType: 'image/webp' }),
      }),
    ).rejects.toThrow(/origin/);

    await expect(
      cache.downloadAndVerifyAsset({
        url: 'https://cdn.quizman.app/a.js',
        expectedHash: hashA,
        expectedBytes: bytesA.byteLength,
        mimeType: 'application/javascript',
        themeId: 'theme-a',
        allowedOrigins: ['https://cdn.quizman.app'],
        fetcher: async () => ({ bytes: bytesA }),
      }),
    ).rejects.toThrow(/MIME/);

    // Reject SHA-256 tamper
    await expect(
      cache.downloadAndVerifyAsset({
        url: 'https://cdn.quizman.app/a.webp',
        expectedHash: '0'.repeat(64),
        expectedBytes: bytesA.byteLength,
        mimeType: 'image/webp',
        themeId: 'theme-a',
        allowedOrigins: ['https://cdn.quizman.app'],
        fetcher: async () => ({ bytes: bytesA, contentType: 'image/webp' }),
      }),
    ).rejects.toThrow(/SHA-256/);

    // Valid download + shared hash dedup (second call skips network)
    let networkCalls = 0;
    const dl1 = await cache.downloadAndVerifyAsset({
      url: 'https://cdn.quizman.app/a.webp',
      expectedHash: hashA,
      expectedBytes: bytesA.byteLength,
      mimeType: 'image/webp',
      themeId: 'theme-a',
      allowedOrigins: ['https://cdn.quizman.app'],
      fetcher: async () => {
        networkCalls++;
        return { bytes: bytesA, contentType: 'image/webp' };
      },
      nowMs: 100,
    });
    expect(dl1.fromCache).toBe(false);
    expect(files.has(hashA)).toBe(true);

    const dl1Shared = await cache.downloadAndVerifyAsset({
      url: 'https://cdn.quizman.app/a.webp',
      expectedHash: hashA,
      expectedBytes: bytesA.byteLength,
      mimeType: 'image/webp',
      themeId: 'theme-shared',
      allowedOrigins: ['https://cdn.quizman.app'],
      fetcher: async () => {
        networkCalls++;
        return { bytes: bytesA, contentType: 'image/webp' };
      },
      nowMs: 150,
    });
    expect(dl1Shared.fromCache).toBe(true);
    expect(networkCalls).toBe(1);

    // Downloading B (6 bytes) exceeds 10-byte cap -> physically evicts A from storage!
    const dl2 = await cache.downloadAndVerifyAsset({
      url: 'https://cdn.quizman.app/b.webp',
      expectedHash: hashB,
      expectedBytes: bytesB.byteLength,
      mimeType: 'image/webp',
      themeId: 'theme-b',
      allowedOrigins: ['https://cdn.quizman.app'],
      fetcher: async () => ({ bytes: bytesB, contentType: 'image/webp' }),
      nowMs: 200,
    });
    expect(dl2.evictedHashes).toEqual([hashA]);
    expect(files.has(hashA)).toBe(false);
    expect(files.has(hashB)).toBe(true);

    // Simulate app restart -> restoreFromStorage recovers B
    const restarted = new ThemeAssetCache(
      { maxBytes: 10, wifiOnlyLargeAssets: true, largeAssetThresholdBytes: 3 * 1024 * 1024 },
      storage,
    );
    const restored = await restarted.restoreFromStorage();
    expect(restored.restoredEntries).toBe(1);
    expect(restarted.has(hashB)).toBe(true);
  });
});

describe('V5 Mobile Loading, Recovery & Network Optimizer (Parts E, F, H)', () => {
  it('transitions loading tiers accurately and prevents double-charge on IAP/SSV timeout', () => {
    expect(resolveLoadingTier(100)).toBe('IMMEDIATE');
    expect(resolveLoadingTier(500)).toBe('SUBTLE');
    expect(resolveLoadingTier(2000)).toBe('SKELETON');
    expect(resolveLoadingTier(5000)).toBe('STATUS');
    expect(resolveLoadingTier(12_000)).toBe('TIMEOUT_RECOVERY');

    expect(computeRealProgress(null, null)).toEqual({ indeterminate: true, ratio: null });
    expect(computeRealProgress(500, 1000)).toEqual({ indeterminate: false, ratio: 0.5 });

    const iapTimeout = transitionTransactionOnTimeout('SUBMITTING', 'IAP');
    expect(iapTimeout.nextState).toBe('PENDING_WEBHOOK');
    expect(iapTimeout.allowRetryCharge).toBe(false);

    const adTimeout = transitionTransactionOnTimeout('SUBMITTING', 'AD_SSV');
    expect(adTimeout.nextState).toBe('PENDING_AD_SSV');
    expect(pickLoadingTrivia(3).length).toBeGreaterThan(5);
  });

  it('deduplicates GETs, handles ETag 304, suppresses uncached background calls, respects Retry-After, and isolates private cache', async () => {
    const slept: number[] = [];
    const opt = new MobileRequestOptimizer({
      defaultTimeoutMs: 5000,
      maxRetries: 2,
      baseBackoffMs: 100,
      maxBackoffMs: 1000,
      maxEntries: 2,
      jitter: () => 0.5,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    let calls = 0;
    const fetcher = async ({ ifNoneMatch }: { signal: AbortSignal; ifNoneMatch?: string }) => {
      calls++;
      if (ifNoneMatch === 'v1') return { status: 304 };
      return { status: 200, data: { items: [1, 2] }, etag: 'v1' };
    };

    const pubKey = buildScopedCacheKey({ path: '/catalog', scope: 'public', locale: 'zh-TW', market: 'TW' });
    const [a, b] = await Promise.all([
      opt.get(pubKey, fetcher, { ttlMs: 100, nowMs: 1000, scope: 'public' }),
      opt.get(pubKey, fetcher, { ttlMs: 100, nowMs: 1000, scope: 'public' }),
    ]);
    expect(calls).toBe(1);
    expect(a.data).toEqual(b.data);

    // After TTL expires, sends If-None-Match: v1 and gets 304 Not Modified
    const revalidated = await opt.get(pubKey, fetcher, { ttlMs: 100, nowMs: 2000, scope: 'public' });
    expect(revalidated.notModified).toBe(true);
    expect(calls).toBe(2);

    // Background pauses non-essential request EVEN WHEN NO CACHED RESPONSE EXISTS (H1)
    opt.setAppBackground(true);
    await expect(opt.get('uncached-key', fetcher, { nonEssential: true })).rejects.toBeInstanceOf(
      BackgroundSuppressedError,
    );
    expect(calls).toBe(2);

    // Private cache isolation & logout purge (H2)
    opt.setAppBackground(false);
    const privKey = buildScopedCacheKey({
      path: '/v1/me',
      scope: 'private',
      userId: 'u1',
      locale: 'zh-TW',
      market: 'TW',
    });
    await opt.get(privKey, async () => ({ status: 200, data: { balance: 999 } }), { scope: 'private', ttlMs: 60_000 });
    expect(opt.getCached(privKey)).not.toBeNull();
    opt.clearPrivateCache();
    expect(opt.getCached(privKey)).toBeNull();
    expect(opt.getCached(pubKey)).not.toBeNull(); // Public cache kept!

    // Retry-After header honored on 429
    let rateAttempt = 0;
    const rateRes = await opt.get(
      'rate-limited',
      async () => {
        rateAttempt++;
        if (rateAttempt === 1) return { status: 429, retryAfterMs: parseRetryAfterMs('2') };
        return { status: 200, data: { ok: true } };
      },
      { ttlMs: 100 },
    );
    expect(rateRes.data).toEqual({ ok: true });
    expect(slept).toEqual([2000]);
    expect(computeBackoffMs(2, 300, 5000, () => 0.5)).toBe(900);
  });

  it('filters Answer Wall, checks vote eligibility, ignores duplicate/stale deltas, and detects revision gaps', () => {
    const view: CsView = {
      rev: 2,
      phase: 'VOTING',
      settings: {
        categoryId: 'fruits',
        outcome: 'LAST_SURVIVOR',
        maxPlayers: 4,
        turnSeconds: 15,
        allowSpectators: false,
      },
      categoryId: 'fruits',
      order: ['p1', 'p2', 'p3'],
      players: [
        { id: 'p1', alive: true, eliminatedReason: null, eliminatedOrder: null, accepted: 1 },
        { id: 'p2', alive: true, eliminatedReason: null, eliminatedOrder: null, accepted: 0 },
      ],
      currentPlayerId: 'p1',
      turnDeadline: null,
      revealUntil: null,
      accepted: [
        { playerId: 'p1', canonical: '蘋果', tookMs: 1200 },
        { playerId: 'p2', canonical: '香蕉', tookMs: 1500 },
      ],
      activeVote: {
        voteId: 'v-1',
        submitterId: 'p1',
        candidateText: '釋迦',
        deadline: 9000,
        eligibleVoterIds: ['p2', 'p3'],
        votedCount: 0,
        totalEligible: 2,
      },
      finalDuel: false,
      settledReason: null,
      placements: null,
    };

    expect(filterAcceptedAnswers(view.accepted, '蘋')).toHaveLength(1);
    expect(canVoteInActiveVote(view, 'p1')).toBe(false);
    expect(canVoteInActiveVote(view, 'p2')).toBe(true);

    // Duplicate/stale revision (rev 2 <= 2) must be ignored without duplicating answers or rolling back rev
    const dup = applyCsDelta(view, {
      rev: 2,
      phase: 'TURN',
      currentPlayerId: 'p2',
      turnDeadline: 20_000,
      acceptedCount: 3,
      finalDuel: false,
      events: [{ type: 'accepted', playerId: 'p1', canonical: '蘋果', tookMs: 1200 }],
    });
    expect(dup.needsResync).toBe(false);
    expect(dup.view.rev).toBe(2);
    expect(dup.view.accepted).toHaveLength(2);

    // Gap from rev 2 -> rev 5 triggers resync
    const gapped = applyCsDelta(view, {
      rev: 5,
      phase: 'TURN',
      currentPlayerId: 'p2',
      turnDeadline: 20_000,
      acceptedCount: 3,
      finalDuel: false,
      events: [],
    });
    expect(gapped.needsResync).toBe(true);
  });
});

it('sends the vote ID and choice as separate WebSocket fields', () => {
  for (const choice of ['ACCEPT', 'REJECT', 'UNSURE'] as const) {
    expect(buildCsVotePayload('vote-123', choice)).toEqual({ voteId: 'vote-123', choice });
  }
});

it('does not restore private cache entries after logout during an in-flight request', async () => {
  const opt = new MobileRequestOptimizer();
  const key = buildScopedCacheKey({ path: '/v1/me', scope: 'private', userId: 'u1' });
  let finish!: (value: { status: number; data: string }) => void;
  const pending = opt.get<string>(
    key,
    () =>
      new Promise<{ status: number; data: string }>((resolve) => {
        finish = resolve;
      }),
    { scope: 'private' },
  );
  opt.clearPrivateCache();
  finish({ status: 200, data: 'old private data' });
  await pending;
  expect(opt.getCached(key)).toBeNull();
});
