/**
 * Category Survival V2 Community Answer Collection & Private R2 Bank Service (A07, A08, A09, A10, F04).
 *
 * Security & data integrity invariants:
 * - Only OPEN official categories accepted unanimously in SYSTEM_CONSENSUS mode may enter candidate storage.
 * - CUSTOM categories and CLOSED categories are strictly rejected from ingestion.
 * - Every batch item is guarded by an idempotent receipt (`cs_candidate_receipts`) so retries or WS resends
 *   never inflate `accepted_count` or `distinct_match_count`.
 * - High-priority review threshold (>= 5 distinct matches AND >= 10 distinct accounts) ONLY elevates CMS review
 *   priority (`NEEDS_REVIEW`); it NEVER auto-publishes to the official bank.
 * - Private versioned banks live in private R2 with SHA-256 integrity verification (never exposed to public repo/clients).
 */
import {
  buildCategoryIndex,
  categoryKey,
  isContentSafeAnswer,
  type CategoryBank,
  type CsCandidateOutboxItem,
} from '@ka/game-engine';
import { ApiError, type GameConfig } from '@ka/shared';

export type CandidateStatus = 'PENDING' | 'NEEDS_REVIEW' | 'APPROVED' | 'REJECTED' | 'MERGED' | 'ARCHIVED';

export interface CandidateRecord {
  candidateId: string;
  categoryId: string;
  normalizedAnswer: string;
  displayAnswer: string;
  acceptedCount: number;
  distinctMatchCount: number;
  distinctAccountCount: number;
  distinctGroupHashCount: number;
  bankVersion: number;
  normalizationVersion: string;
  status: CandidateStatus;
  canonicalAnswerId: string | null;
  reviewReason: string | null;
  sourceReference: string | null;
}

export interface CandidateBatchInput {
  matchId: string;
  /** Deterministic hash of sorted participant account IDs to detect repeated farming by the same group. */
  groupHash: string;
  participantCount: number;
  items: CsCandidateOutboxItem[];
}

export interface CandidateStore {
  hasReceipt(receiptKey: string): Promise<boolean>;
  recordReceipt(receiptKey: string, categoryId: string, normalizedAnswer: string, matchId: string, groupHash: string): Promise<void>;
  upsertCandidate(params: {
    categoryId: string;
    normalizedAnswer: string;
    displayAnswer: string;
    bankVersion: number;
    normalizationVersion: string;
    participantCount: number;
    isNewMatch: boolean;
    isNewGroup: boolean;
  }): Promise<CandidateRecord>;
  hasSeenMatchForCandidate(categoryId: string, normalizedAnswer: string, matchId: string): Promise<boolean>;
  hasSeenGroupForCandidate(categoryId: string, normalizedAnswer: string, groupHash: string): Promise<boolean>;
}

export const HIGH_PRIORITY_REVIEW_MATCHES = 5;
export const HIGH_PRIORITY_REVIEW_ACCOUNTS = 10;

export function shouldElevateReviewPriority(rec: Pick<CandidateRecord, 'distinctMatchCount' | 'distinctAccountCount'>): boolean {
  return rec.distinctMatchCount >= HIGH_PRIORITY_REVIEW_MATCHES && rec.distinctAccountCount >= HIGH_PRIORITY_REVIEW_ACCOUNTS;
}

/**
 * Three-layer deduplication check before inserting a community candidate (A08):
 * Layer 1: Normalized text deduplication (NFKC, case-fold, punctuation/whitespace).
 * Layer 2: Canonical entity deduplication (already exists in approved bank aliases/synonyms/variants).
 * Layer 3: Semantic duplicate candidate hint (flagged for CMS human review — never auto-merged by string similarity).
 */
export function checkCandidateAgainstBank(
  rawDisplay: string,
  bank: CategoryBank | null,
  profile = 'default-v1',
): { eligible: boolean; normalized: string; reason?: string; semanticHints?: string[] } {
  if (!isContentSafeAnswer(rawDisplay)) {
    return { eligible: false, normalized: '', reason: 'UNSAFE_CONTENT' };
  }
  const normalized = categoryKey(rawDisplay, profile);
  if (!normalized) return { eligible: false, normalized: '', reason: 'EMPTY' };

  if (bank) {
    if (bank.closedSet !== null || bank.categoryType === 'CLOSED' || bank.categoryType === 'CUSTOM') {
      return { eligible: false, normalized, reason: 'CATEGORY_NOT_OPEN' };
    }
    const idx = buildCategoryIndex(bank);
    // Layer 2: already covered by an approved canonical answer or alias
    if (idx.accepted.has(normalized)) {
      return { eligible: false, normalized, reason: 'ALREADY_IN_OFFICIAL_BANK' };
    }
    if (idx.rejected.has(normalized)) {
      return { eligible: false, normalized, reason: 'KNOWN_REJECTED_OR_BANNED' };
    }
    // Layer 3: surface potential substring/overlap hints for CMS human review (never auto-merge!)
    const hints: string[] = [];
    for (const a of bank.answers) {
      const ck = categoryKey(a.canonical, profile);
      if (ck && (ck.includes(normalized) || normalized.includes(ck))) {
        hints.push(a.id);
        if (hints.length >= 5) break;
      }
    }
    return { eligible: true, normalized, semanticHints: hints };
  }
  return { eligible: true, normalized };
}

/**
 * Idempotent batch ingestion from a Category Survival Durable Object outbox (A07, F04).
 * Ensures at-least-once delivery with exactly-once logical effect.
 */
export async function ingestCandidateBatch(
  cfg: GameConfig,
  input: CandidateBatchInput,
  store: CandidateStore,
  resolveBank: (categoryId: string) => CategoryBank | null,
): Promise<{ accepted: number; skippedDuplicates: number; skippedIneligible: number }> {
  if (!cfg.flags.csCommunityCollection) {
    return { accepted: 0, skippedDuplicates: 0, skippedIneligible: input.items.length };
  }
  let accepted = 0;
  let skippedDuplicates = 0;
  let skippedIneligible = 0;

  for (const item of input.items) {
    if (item.categoryId === 'custom') {
      skippedIneligible++;
      continue;
    }
    if (await store.hasReceipt(item.receiptKey)) {
      skippedDuplicates++;
      continue;
    }
    const bank = resolveBank(item.categoryId);
    const check = checkCandidateAgainstBank(item.displayAnswer, bank, item.normalizationVersion);
    if (!check.eligible) {
      skippedIneligible++;
      continue;
    }
    const isNewMatch = !(await store.hasSeenMatchForCandidate(item.categoryId, check.normalized, input.matchId));
    const isNewGroup = !(await store.hasSeenGroupForCandidate(item.categoryId, check.normalized, input.groupHash));
    await store.recordReceipt(item.receiptKey, item.categoryId, check.normalized, input.matchId, input.groupHash);
    await store.upsertCandidate({
      categoryId: item.categoryId,
      normalizedAnswer: check.normalized,
      displayAnswer: item.displayAnswer.trim(),
      bankVersion: item.bankVersion,
      normalizationVersion: item.normalizationVersion,
      participantCount: Math.max(1, input.participantCount),
      isNewMatch,
      isNewGroup,
    });
    accepted++;
  }
  return { accepted, skippedDuplicates, skippedIneligible };
}

/** Minimal R2-compatible private bucket interface for versioned immutable category banks (A10). */
export interface PrivateBankBucket {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Load an immutable versioned category bank from Private R2 with SHA-256 integrity verification (A10).
 * Ensures running games pin an exact version and production banks never leak into public repos/bundles.
 */
export async function loadPrivateCategoryBankFromR2(
  bucket: PrivateBankBucket,
  categoryId: string,
  version: number,
  expectedSha256?: string,
): Promise<CategoryBank> {
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(categoryId) || !Number.isInteger(version) || version < 1) {
    throw new ApiError('VALIDATION_FAILED', 'invalid private bank coordinates');
  }
  const key = `category-banks/v${version}/${categoryId}.json`;
  const obj = await bucket.get(key);
  if (!obj) throw new ApiError('NOT_FOUND', `private bank ${key} not found`);
  const raw = await obj.text();
  if (expectedSha256) {
    const actual = await sha256Hex(raw);
    if (actual !== expectedSha256.toLowerCase()) {
      throw new ApiError('INVALID_STATE', `integrity check failed for ${key}`);
    }
  }
  const bank = JSON.parse(raw) as CategoryBank;
  if (bank.id !== categoryId || bank.version !== version) {
    throw new ApiError('INVALID_STATE', `bank metadata mismatch for ${key}`);
  }
  return bank;
}
