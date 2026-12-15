import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, type GameConfig } from '@ka/shared';
import type { CategoryBank, EncodedSegment } from '@ka/game-engine';
import {
  checkCandidateAgainstBank,
  ingestCandidateBatch,
  loadPrivateCategoryBankFromR2,
  shouldElevateReviewPriority,
  type CandidateRecord,
  type CandidateStore,
} from '../src/services/cs-candidates';
import {
  listHomeThemesForPlayer,
  quoteCollectionBundle,
  resolveEffectiveCosmeticAccess,
} from '../src/services/cosmetic-collections';
import { buildSelectionTelemetryDelta, recordRevealExposures } from '../src/services/exposure-v2';
import { cacheHeadersFor, isEtagMatch } from '../src/lib/cache-headers';

function sampleBank(): CategoryBank {
  return {
    schemaVersion: 1,
    id: 'fruits',
    nameZhTW: '水果',
    nameEn: 'Fruits',
    boundaryZhTW: '常見水果',
    categoryType: 'OPEN',
    difficulty: 'EASY',
    ageRating: 'ALL',
    coverAssetId: null,
    iconAssetId: null,
    profile: 'default-v1',
    closedSet: null,
    volatile: false,
    sources: [{ text: 'qa' }],
    license: 'CC0',
    origin: 'HUMAN',
    isTestData: false,
    review: { status: 'APPROVED', reviewer: 'qa', reviewedAt: '2026-12-01T00:00:00Z' },
    publishStatus: 'PUBLISHED',
    enabled: true,
    version: 2,
    answers: [{ id: 'fruits.0001', canonical: '番茄', synonyms: ['西紅柿'], aliases: ['tomato'] }],
    confusables: [],
    banned: [],
  };
}

describe('V5 Community Candidate Pipeline & Private R2 Banks (A07–A10)', () => {
  it('enforces idempotent receipts, 3-layer bank dedup, and high-priority review threshold', async () => {
    const receipts = new Set<string>();
    const rows = new Map<string, CandidateRecord>();
    const store: CandidateStore = {
      async hasReceipt(k) {
        return receipts.has(k);
      },
      async recordReceipt(k) {
        receipts.add(k);
      },
      async hasSeenMatchForCandidate() {
        return false;
      },
      async hasSeenGroupForCandidate() {
        return false;
      },
      async upsertCandidate(p) {
        const key = `${p.categoryId}:${p.normalizedAnswer}`;
        const prev = rows.get(key);
        const rec: CandidateRecord = prev
          ? {
              ...prev,
              acceptedCount: prev.acceptedCount + 1,
              distinctMatchCount: prev.distinctMatchCount + (p.isNewMatch ? 1 : 0),
              distinctAccountCount: prev.distinctAccountCount + p.participantCount,
              distinctGroupHashCount: prev.distinctGroupHashCount + (p.isNewGroup ? 1 : 0),
            }
          : {
              candidateId: 'c-1',
              categoryId: p.categoryId,
              normalizedAnswer: p.normalizedAnswer,
              displayAnswer: p.displayAnswer,
              acceptedCount: 1,
              distinctMatchCount: 1,
              distinctAccountCount: p.participantCount,
              distinctGroupHashCount: 1,
              bankVersion: p.bankVersion,
              normalizationVersion: p.normalizationVersion,
              status: 'PENDING',
              canonicalAnswerId: null,
              reviewReason: null,
              sourceReference: null,
              reviewedBy: null,
            };
        rows.set(key, rec);
        return rec;
      },
    };

    const cfg: GameConfig = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, csCommunityCollection: true } };
    const bank = sampleBank();

    expect(checkCandidateAgainstBank('釋迦', null).eligible).toBe(false);
    expect(checkCandidateAgainstBank('釋迦', { ...bank, publishStatus: 'DRAFT' }).eligible).toBe(false);
    expect(checkCandidateAgainstBank('釋迦', { ...bank, categoryType: 'CLOSED' }).eligible).toBe(false);

    // Alias already in official bank ('西紅柿' -> '番茄') is skipped at Layer 2
    expect(checkCandidateAgainstBank('西紅柿', bank).eligible).toBe(false);
    // Unsafe URL content is rejected
    expect(checkCandidateAgainstBank('https://evil.test', bank).eligible).toBe(false);

    const batch = {
      matchId: 'm-1',
      groupHash: 'g-1',
      participantCount: 4,
      items: [
        {
          receiptKey: 'r-1',
          categoryId: 'fruits',
          normalizedAnswer: '釋迦',
          displayAnswer: '釋迦',
          bankVersion: 2,
          normalizationVersion: 'default-v1',
          acceptedAtMs: 1000,
        },
        {
          receiptKey: 'r-2',
          categoryId: 'custom',
          normalizedAnswer: '秘密',
          displayAnswer: '秘密',
          bankVersion: 0,
          normalizationVersion: 'default-v1',
          acceptedAtMs: 1000,
        },
      ],
    };
    const r1 = await ingestCandidateBatch(cfg, batch, store, () => bank);
    expect(r1).toEqual({ accepted: 1, skippedDuplicates: 0, skippedIneligible: 1 });

    // Resending same batch is 100% idempotent (0 duplicate count inflation!)
    const r2 = await ingestCandidateBatch(cfg, batch, store, () => bank);
    expect(r2).toEqual({ accepted: 0, skippedDuplicates: 1, skippedIneligible: 1 });

    expect(shouldElevateReviewPriority({ distinctMatchCount: 4, distinctAccountCount: 10 })).toBe(false);
    expect(shouldElevateReviewPriority({ distinctMatchCount: 5, distinctAccountCount: 10 })).toBe(true);
  });

  it('verifies SHA-256 integrity when loading private category banks from R2 (A10)', async () => {
    const bank = sampleBank();
    const raw = JSON.stringify(bank);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');

    const bucket = {
      async get(key: string) {
        return key === 'category-banks/v2/fruits.json'
          ? {
              async text() {
                return raw;
              },
            }
          : null;
      },
    };
    const loaded = await loadPrivateCategoryBankFromR2(bucket, 'fruits', 2, hex);
    expect(loaded.id).toBe('fruits');
    await expect(loadPrivateCategoryBankFromR2(bucket, 'fruits', 2, '0'.repeat(64))).rejects.toThrow();
  });
});

describe('V5 Cosmetic Collections, Entitlement Separation & Cache Headers (Parts B, C, D, G)', () => {
  it('separates permanent vs club entitlements and prevents duplicate bundle charges', () => {
    const now = 10_000;
    const ents = [
      {
        itemId: 'theme-warm-corgi',
        cosmeticType: 'HOME_THEME' as const,
        grantKind: 'PERMANENT' as const,
        expiresAtMs: null,
      },
      {
        itemId: 'theme-warm-corgi',
        cosmeticType: 'HOME_THEME' as const,
        grantKind: 'CLUB_ACCESS' as const,
        expiresAtMs: 5_000,
      }, // expired club
      {
        itemId: 'frame-1',
        cosmeticType: 'AVATAR_FRAME' as const,
        grantKind: 'CLUB_ACCESS' as const,
        expiresAtMs: 5_000,
      }, // expired club only
    ];
    // Permanent purchase survives expired club pass!
    expect(resolveEffectiveCosmeticAccess(ents, 'theme-warm-corgi', now)).toEqual({
      hasAccess: true,
      permanent: true,
      viaClub: false,
    });
    expect(resolveEffectiveCosmeticAccess(ents, 'frame-1', now).hasAccess).toBe(false);

    const cfg: GameConfig = {
      ...DEFAULT_CONFIG,
      flags: { ...DEFAULT_CONFIG.flags, cosmeticCollections: true, dynamicHomeThemes: true },
    };
    const col = {
      collectionId: 'col-corgi',
      nameZhTW: '暖暖柯基組合包',
      nameEn: 'Warm Corgi Collection',
      currency: 'gems' as const,
      bundlePrice: 400,
      ownedDiscountPolicy: 'PROPORTIONAL' as const,
      availableFromMs: null,
      availableUntilMs: null,
      publishStatus: 'PUBLISHED' as const,
      items: [
        { itemId: 'theme-warm-corgi', cosmeticType: 'HOME_THEME' as const, unitPrice: 250 },
        { itemId: 'frame-1', cosmeticType: 'AVATAR_FRAME' as const, unitPrice: 250 },
      ],
    };
    const quote = quoteCollectionBundle(cfg, col, ents, now);
    expect(quote.purchasable).toBe(true);
    expect(quote.alreadyOwnedItemIds).toEqual(['theme-warm-corgi']);
    expect(quote.finalPrice).toBe(200); // 50% proportional reduction for already-owned item

    // Unapproved DRAFT themes stay hidden from player catalog unless draft preview is explicitly requested
    const catalog = listHomeThemesForPlayer(cfg, '1.0.0');
    expect(catalog.themes.every((t) => t.publishStatus === 'PUBLISHED')).toBe(true);
  });

  it('records reveal-time exposures idempotently and enforces strict Cache-Control headers', async () => {
    const db = new Map<number, EncodedSegment>();
    const store = {
      async getSegments(_u: string, ids: number[]) {
        const out = new Map<number, EncodedSegment>();
        for (const id of ids) if (db.has(id)) out.set(id, db.get(id)!);
        return out;
      },
      async putSegments(_u: string, segs: EncodedSegment[]) {
        for (const s of segs) db.set(s.segmentId, s);
      },
    };
    const cfg: GameConfig = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, longTermExposure: true } };
    const first = await recordRevealExposures(cfg, 'u1', [10, 20, 9000], store);
    expect(first.updatedSegments).toBe(2);
    // Re-recording same exposures performs 0 DB writes (idempotent!)
    const second = await recordRevealExposures(cfg, 'u1', [10, 20], store);
    expect(second.updatedSegments).toBe(0);

    const delta = buildSelectionTelemetryDelta({ dayKey: '2026-12-15', mode: 'CLASSIC', latencyMs: 12 }, null);
    expect(delta.poolExhausted).toBe(true);

    expect(cacheHeadersFor('PRIVATE_SENSITIVE')['Cache-Control']).toContain('no-store');
    expect(cacheHeadersFor('PUBLIC_IMMUTABLE_ASSET', 'abc123')['ETag']).toBe('"abc123"');
    expect(isEtagMatch('W/"abc123"', 'abc123')).toBe(true);
  });
});
