import { describe, expect, it } from 'vitest';
import type { CategoryBank } from '@ka/game-engine';
import {
  checkCandidateAgainstBank,
  loadPrivateCategoryBankFromR2,
  shouldElevateReviewPriority,
} from '../src/services/cs-candidates';
import { buildSelectionTelemetryDelta } from '../src/services/exposure-v2';
import { isEtagMatch } from '../src/lib/cache-headers';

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
  it('enforces 3-layer bank dedup and the high-priority review threshold', () => {
    const bank = sampleBank();

    expect(checkCandidateAgainstBank('釋迦', null).eligible).toBe(false);
    expect(checkCandidateAgainstBank('釋迦', { ...bank, publishStatus: 'DRAFT' }).eligible).toBe(false);
    expect(checkCandidateAgainstBank('釋迦', { ...bank, categoryType: 'CLOSED' }).eligible).toBe(false);

    // Alias already in official bank ('西紅柿' -> '番茄') is skipped at Layer 2
    expect(checkCandidateAgainstBank('西紅柿', bank).eligible).toBe(false);
    // Unsafe URL content is rejected
    expect(checkCandidateAgainstBank('https://evil.test', bank).eligible).toBe(false);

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

describe('selection telemetry and conditional requests', () => {
  it('counts an empty selection as an exhausted pool', () => {
    const delta = buildSelectionTelemetryDelta({ dayKey: '2026-12-15', mode: 'CLASSIC', latencyMs: 12 }, null);
    expect(delta.poolExhausted).toBe(true);
  });

  it('matches weak and strong entity tags', () => {
    expect(isEtagMatch('W/"abc123"', 'abc123')).toBe(true);
    expect(isEtagMatch('"x", "abc123"', 'abc123')).toBe(true);
    expect(isEtagMatch('"x"', 'abc123')).toBe(false);
  });
});
