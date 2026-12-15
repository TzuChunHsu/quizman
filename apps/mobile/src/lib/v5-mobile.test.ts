import { describe, expect, it } from 'vitest';
import { ThemeAssetCache, resolveFallbackThemeId } from './theme-cache';
import { computeRealProgress, resolveLoadingTier, transitionTransactionOnTimeout } from './loading.logic';
import { pickLoadingTrivia } from './loading-trivia';
import { MobileRequestOptimizer, computeBackoffMs } from './request-optimizer';
import { applyCsDelta, canVoteInActiveVote, filterAcceptedAnswers, type CsView } from './survival.logic';

describe('V5 Mobile Theme Asset Cache (Part C)', () => {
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
});

describe('V5 Mobile Loading, Recovery & Network Optimizer (Parts E & G)', () => {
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

  it('deduplicates in-flight GETs, handles ETag 304, and pauses non-essential background requests', async () => {
    const opt = new MobileRequestOptimizer();
    let calls = 0;
    const fetcher = async ({ ifNoneMatch }: { signal: AbortSignal; ifNoneMatch?: string }) => {
      calls++;
      if (ifNoneMatch === 'v1') return { status: 304 };
      return { status: 200, data: { items: [1, 2] }, etag: 'v1' };
    };

    const [a, b] = await Promise.all([
      opt.get('/catalog', fetcher, { ttlMs: 100, nowMs: 1000 }),
      opt.get('/catalog', fetcher, { ttlMs: 100, nowMs: 1000 }),
    ]);
    expect(calls).toBe(1); // In-flight deduplicated!
    expect(a.data).toEqual(b.data);

    // After TTL expires, sends If-None-Match: v1 and gets 304 Not Modified
    const revalidated = await opt.get('/catalog', fetcher, { ttlMs: 100, nowMs: 2000 });
    expect(revalidated.notModified).toBe(true);
    expect(calls).toBe(2);

    // Background pauses non-essential request and serves cached value
    opt.setAppBackground(true);
    const bg = await opt.get('/catalog', fetcher, { ttlMs: 100, nowMs: 5000, nonEssential: true });
    expect(bg.fromCache).toBe(true);
    expect(calls).toBe(2);

    expect(computeBackoffMs(2, 300, 5000, () => 0.5)).toBe(900);
  });

  it('filters Answer Wall, checks vote eligibility, and detects delta revision gaps', () => {
    const view: CsView = {
      rev: 2,
      phase: 'VOTING',
      settings: { categoryId: 'fruits', outcome: 'LAST_SURVIVOR', maxPlayers: 4, turnSeconds: 15, allowSpectators: false },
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
