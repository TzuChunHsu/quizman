/**
 * Category Survival V2 Community Answer Collection & Private R2 Bank Service (A07, A08, A09, A10).
 *
 * Security & data integrity invariants:
 * - Only OPEN official categories accepted by players in SYSTEM_CONSENSUS (unanimous or majority vote) or
 *   SYSTEM_CHALLENGE (accepted by everyone, or upheld by a majority after a challenge) may enter candidate storage.
 *   Unchallenged answers enter only when config.survival.collectUnchallenged is on. Each item carries its evidence
 *   type; migration 0052 counts them per candidate (V7 §6) and older schemas keep the V2 counters only.
 * - CUSTOM categories and CLOSED categories are strictly rejected from ingestion.
 * - Every batch item is guarded by an atomic PostgreSQL transaction on `game.cs_candidate_receipts`
 *   (`ON CONFLICT DO NOTHING`) so retries, concurrent batches, or WS resends never inflate counts.
 * - Unique accounts are tracked in `game.cs_candidate_accounts` so repeated matches among the same
 *   players never inflate `distinct_account_count`.
 * - High-priority review threshold (>= 5 distinct matches AND >= 10 distinct accounts, or at least
 *   config.survival.candidateReviewGroups independent player groups) ONLY elevates CMS review priority
 *   (`NEEDS_REVIEW`); it NEVER auto-approves or auto-publishes to the official bank.
 * - Private versioned banks live in private R2 with mandatory SHA-256 verification and size limits.
 */
import type { AnySql, Sql } from '@ka/db';
import {
  buildCategoryIndex,
  categoryKey,
  isContentSafeAnswer,
  type CategoryBank,
  type CsCandidateOutboxItem,
} from '@ka/game-engine';
import { ApiError, type GameConfig } from '@ka/shared';
import { csEvidenceAvailable } from './schema-caps';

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
  reviewedBy: string | null;
  sourceReference: string | null;
}

export interface CandidateBatchInput {
  matchId: string;
  /** Deterministic hash of sorted participant account IDs to detect repeated farming by the same group. */
  groupHash: string;
  participantCount: number;
  /** Optional hashed participant account identifiers for exact unique-account counting (A8). */
  accountHashes?: string[];
  items: CsCandidateOutboxItem[];
}

export interface CandidateStore {
  hasReceipt(receiptKey: string): Promise<boolean>;
  recordReceipt(
    receiptKey: string,
    categoryId: string,
    normalizedAnswer: string,
    matchId: string,
    groupHash: string,
  ): Promise<void>;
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
export const MAX_PRIVATE_BANK_BYTES = 2 * 1024 * 1024; // 2 MiB

export function shouldElevateReviewPriority(
  rec: Pick<CandidateRecord, 'distinctMatchCount' | 'distinctAccountCount'> & { distinctGroupHashCount?: number },
  reviewGroups = Number.POSITIVE_INFINITY,
): boolean {
  return (
    (rec.distinctMatchCount >= HIGH_PRIORITY_REVIEW_MATCHES &&
      rec.distinctAccountCount >= HIGH_PRIORITY_REVIEW_ACCOUNTS) ||
    (rec.distinctGroupHashCount ?? 0) >= reviewGroups
  );
}

/** Evidence types that may enter candidate storage for this release (V7 §6). Unknown evidence is refused. */
export function evidenceAccepted(cfg: GameConfig, evidence: string | undefined): boolean {
  const e = evidence ?? 'UNANIMOUS';
  if (e === 'UNANIMOUS' || e === 'MAJORITY') return true;
  if (e === 'UNCHALLENGED') return cfg.survival.collectUnchallenged;
  return false;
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
  options?: { index: () => ReturnType<typeof buildCategoryIndex>; semanticHints: false },
): { eligible: boolean; normalized: string; reason?: string; semanticHints?: string[] } {
  if (!isContentSafeAnswer(rawDisplay)) {
    return { eligible: false, normalized: '', reason: 'UNSAFE_CONTENT' };
  }
  const normalized = categoryKey(rawDisplay, profile);
  if (!normalized) return { eligible: false, normalized: '', reason: 'EMPTY' };

  if (bank) {
    if (!bank.enabled || bank.publishStatus !== 'PUBLISHED' || bank.review.status !== 'APPROVED') {
      return { eligible: false, normalized, reason: 'BANK_NOT_PUBLISHED' };
    }
    if (bank.closedSet !== null || bank.categoryType === 'CLOSED' || bank.categoryType === 'CUSTOM') {
      return { eligible: false, normalized, reason: 'CATEGORY_NOT_OPEN' };
    }
    const idx = options?.index() ?? buildCategoryIndex(bank);
    if (idx.accepted.has(normalized)) {
      return { eligible: false, normalized, reason: 'ALREADY_IN_OFFICIAL_BANK' };
    }
    if (idx.rejected.has(normalized)) {
      return { eligible: false, normalized, reason: 'KNOWN_REJECTED_OR_BANNED' };
    }
    if (options?.semanticHints === false) return { eligible: true, normalized };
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
  return { eligible: false, normalized, reason: 'BANK_UNAVAILABLE' };
}

/**
 * Abstract store batch ingestion (retained for unit tests and in-memory simulation).
 */
export async function ingestCandidateBatch(
  cfg: GameConfig,
  input: CandidateBatchInput,
  store: CandidateStore,
  resolveBank: (categoryId: string, bankVersion: number) => CategoryBank | null,
): Promise<{ accepted: number; skippedDuplicates: number; skippedIneligible: number }> {
  if (!cfg.flags.csCommunityCollection) {
    return { accepted: 0, skippedDuplicates: 0, skippedIneligible: input.items.length };
  }
  let accepted = 0;
  let skippedDuplicates = 0;
  let skippedIneligible = 0;

  for (const item of input.items) {
    if (item.categoryId === 'custom' || !evidenceAccepted(cfg, item.evidence)) {
      skippedIneligible++;
      continue;
    }
    if (await store.hasReceipt(item.receiptKey)) {
      skippedDuplicates++;
      continue;
    }
    const bank = resolveBank(item.categoryId, item.bankVersion);
    if (!bank || bank.id !== item.categoryId || bank.version !== item.bankVersion) {
      skippedIneligible++;
      continue;
    }
    const check = checkCandidateAgainstBank(item.displayAnswer, bank, bank.profile);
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

/**
 * Atomic PostgreSQL-backed batch ingestion (A7, A8).
 * Each candidate item executes inside a transaction:
 * 1. Atomic receipt insert (`ON CONFLICT (receipt_key) DO NOTHING`) — prevents duplicate processing under concurrency.
 * 2. Exact unique account insert into `game.cs_candidate_accounts` — prevents repeated-match inflation.
 * 3. Atomic upsert into `game.cs_candidate_answers` with priority elevation to `NEEDS_REVIEW` (never auto-approve).
 */
export async function ingestCandidateBatchPg(
  sql: Sql,
  cfg: GameConfig,
  input: CandidateBatchInput,
  resolveBank: (categoryId: string, bankVersion: number) => CategoryBank | null,
): Promise<{ accepted: number; skippedDuplicates: number; skippedIneligible: number }> {
  if (!cfg.flags.csCommunityCollection) {
    return { accepted: 0, skippedDuplicates: 0, skippedIneligible: input.items.length };
  }
  let accepted = 0;
  let skippedDuplicates = 0;
  let skippedIneligible = 0;

  const accountHashes = [...new Set((input.accountHashes ?? []).filter((h) => h.length > 0 && h.length <= 128))];

  // Each coordinate is immutable within this signed request. Reuse exact normalized aliases,
  // confusables and bans; semantic hints are not stored by the ingestion path.
  const indexes = new Map<string, ReturnType<typeof buildCategoryIndex>>();
  const reviewGroups = cfg.survival.candidateReviewGroups;
  const withEvidence = await csEvidenceAvailable(sql);
  for (const item of input.items) {
    if (item.categoryId === 'custom' || !evidenceAccepted(cfg, item.evidence)) {
      skippedIneligible++;
      continue;
    }
    const bank = resolveBank(item.categoryId, item.bankVersion);
    if (!bank || bank.id !== item.categoryId || bank.version !== item.bankVersion) {
      skippedIneligible++;
      continue;
    }
    const key = `${bank.id}:${bank.version}`;
    const check = checkCandidateAgainstBank(item.displayAnswer, bank, bank.profile, {
      semanticHints: false,
      index: () => {
        const cached = indexes.get(key);
        if (cached) return cached;
        const index = buildCategoryIndex(bank);
        indexes.set(key, index);
        return index;
      },
    });
    if (!check.eligible) {
      skippedIneligible++;
      continue;
    }

    const outcome = await sql.begin(async (tx) => {
      const q = tx as unknown as Sql;
      // Serialize increments for this candidate, including the first insert when no row exists yet.
      await q`SELECT pg_advisory_xact_lock(hashtext(${item.categoryId}), hashtext(${check.normalized}))`;
      // 1. Check whether match / group already contributed to this candidate BEFORE inserting this receipt
      const [prior] = await q<{ seen_match: boolean; seen_group: boolean }[]>`
        SELECT
          EXISTS (
            SELECT 1 FROM game.cs_candidate_receipts
            WHERE category_id = ${item.categoryId} AND normalized_answer = ${check.normalized} AND match_id = ${input.matchId}
          ) AS seen_match,
          EXISTS (
            SELECT 1 FROM game.cs_candidate_receipts
            WHERE category_id = ${item.categoryId} AND normalized_answer = ${check.normalized} AND group_hash = ${input.groupHash}
          ) AS seen_group
      `;

      // 2. Atomic idempotent receipt insert
      const insertedReceipt = await q<{ receipt_key: string }[]>`
        INSERT INTO game.cs_candidate_receipts (receipt_key, category_id, normalized_answer, match_id, group_hash)
        VALUES (${item.receiptKey}, ${item.categoryId}, ${check.normalized}, ${input.matchId}, ${input.groupHash})
        ON CONFLICT (receipt_key) DO NOTHING
        RETURNING receipt_key
      `;
      if (insertedReceipt.length === 0) return 'DUPLICATE' as const;

      // 3. Exact unique account counting
      const insertedAccounts = await q<{ account_hash: string }[]>`
        INSERT INTO game.cs_candidate_accounts (category_id, normalized_answer, account_hash)
        SELECT ${item.categoryId}, ${check.normalized}, unnest(${accountHashes}::text[])
        ON CONFLICT (category_id, normalized_answer, account_hash) DO NOTHING
        RETURNING account_hash
      `;
      const newAccounts = insertedAccounts.length;
      const matchInc = prior?.seen_match ? 0 : 1;
      const groupInc = prior?.seen_group ? 0 : 1;
      const initialStatus = shouldElevateReviewPriority(
        { distinctMatchCount: matchInc, distinctAccountCount: newAccounts, distinctGroupHashCount: groupInc },
        reviewGroups,
      )
        ? 'NEEDS_REVIEW'
        : 'PENDING';
      const ev = item.evidence ?? 'UNANIMOUS';

      // 4. Atomic candidate upsert (never auto-approves)
      await q`
        INSERT INTO game.cs_candidate_answers (
          category_id, normalized_answer, display_answer,
          accepted_count, distinct_match_count, distinct_account_count, distinct_group_hash_count,
          bank_version, normalization_version, status
        ) VALUES (
          ${item.categoryId}, ${check.normalized}, ${item.displayAnswer.trim()},
          1, ${matchInc}, ${newAccounts}, ${groupInc},
          ${item.bankVersion}, ${item.normalizationVersion}, ${initialStatus}
        )
        ON CONFLICT (category_id, normalized_answer) DO UPDATE SET
          accepted_count = game.cs_candidate_answers.accepted_count + 1,
          distinct_match_count = game.cs_candidate_answers.distinct_match_count + ${matchInc},
          distinct_account_count = game.cs_candidate_answers.distinct_account_count + ${newAccounts},
          distinct_group_hash_count = game.cs_candidate_answers.distinct_group_hash_count + ${groupInc},
          last_seen_at = now(),
          status = CASE
            WHEN game.cs_candidate_answers.status = 'PENDING'
              AND (game.cs_candidate_answers.distinct_match_count + ${matchInc}) >= ${HIGH_PRIORITY_REVIEW_MATCHES}
              AND (game.cs_candidate_answers.distinct_account_count + ${newAccounts}) >= ${HIGH_PRIORITY_REVIEW_ACCOUNTS}
            THEN 'NEEDS_REVIEW'
            WHEN game.cs_candidate_answers.status = 'PENDING'
              AND (game.cs_candidate_answers.distinct_group_hash_count + ${groupInc}) >= ${reviewGroups}
            THEN 'NEEDS_REVIEW'
            ELSE game.cs_candidate_answers.status
          END
      `;
      if (withEvidence)
        await q`
          UPDATE game.cs_candidate_answers SET
            evidence_unanimous = evidence_unanimous + ${ev === 'UNANIMOUS' ? 1 : 0},
            evidence_majority = evidence_majority + ${ev === 'MAJORITY' ? 1 : 0},
            evidence_unchallenged = evidence_unchallenged + ${ev === 'UNCHALLENGED' ? 1 : 0}
          WHERE category_id = ${item.categoryId} AND normalized_answer = ${check.normalized}`;
      return 'ACCEPTED' as const;
    });

    if (outcome === 'DUPLICATE') skippedDuplicates++;
    else accepted++;
  }
  return { accepted, skippedDuplicates, skippedIneligible };
}

export type CandidateModerationRecord = CandidateRecord & { revision: string };

/** CMS moderation listing for Directus review queue (A9). */
export async function listCandidatesForReviewPg(
  sql: Sql,
  opts: { status?: CandidateStatus; categoryId?: string; limit?: number } = {},
): Promise<CandidateModerationRecord[]> {
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  const rows = await sql<
    {
      candidate_id: string;
      category_id: string;
      normalized_answer: string;
      display_answer: string;
      accepted_count: number;
      distinct_match_count: number;
      distinct_account_count: number;
      distinct_group_hash_count: number;
      bank_version: number;
      normalization_version: string;
      status: CandidateStatus;
      canonical_answer_id: string | null;
      review_reason: string | null;
      reviewed_by: string | null;
      source_reference: string | null;
      revision: string;
    }[]
  >`
    SELECT candidate_id, category_id, normalized_answer, display_answer,
           accepted_count, distinct_match_count, distinct_account_count, distinct_group_hash_count,
           bank_version, normalization_version, status, canonical_answer_id,
           review_reason, reviewed_by, source_reference,
           status || ':' || COALESCE((EXTRACT(EPOCH FROM reviewed_at) * 1000000)::bigint, 0)::text AS revision
    FROM game.cs_candidate_answers
    WHERE (${opts.status ?? null}::text IS NULL OR status = ${opts.status ?? null})
      AND (${opts.categoryId ?? null}::text IS NULL OR category_id = ${opts.categoryId ?? null})
    ORDER BY
      CASE status WHEN 'NEEDS_REVIEW' THEN 0 WHEN 'PENDING' THEN 1 ELSE 2 END,
      distinct_match_count DESC,
      accepted_count DESC
    LIMIT ${limit}
  `;
  return rows.map((r) => ({
    candidateId: r.candidate_id,
    categoryId: r.category_id,
    normalizedAnswer: r.normalized_answer,
    displayAnswer: r.display_answer,
    acceptedCount: r.accepted_count,
    distinctMatchCount: r.distinct_match_count,
    distinctAccountCount: r.distinct_account_count,
    distinctGroupHashCount: r.distinct_group_hash_count,
    bankVersion: r.bank_version,
    normalizationVersion: r.normalization_version,
    status: r.status,
    canonicalAnswerId: r.canonical_answer_id,
    reviewReason: r.review_reason,
    reviewedBy: r.reviewed_by,
    sourceReference: r.source_reference,
    revision: r.revision,
  }));
}

/** CMS human moderation decision for a candidate answer (A9). */
export async function reviewCandidatePg(
  sql: AnySql,
  params: {
    candidateId: string;
    status: 'APPROVED' | 'REJECTED' | 'MERGED' | 'ARCHIVED';
    reviewedBy: string;
    reviewReason?: string;
    canonicalAnswerId?: string;
    sourceReference?: string;
  },
): Promise<CandidateModerationRecord> {
  if (params.status === 'MERGED' && !params.canonicalAnswerId) {
    throw new ApiError('VALIDATION_FAILED', 'MERGED requires canonicalAnswerId');
  }
  const [r] = await sql<
    {
      candidate_id: string;
      category_id: string;
      normalized_answer: string;
      display_answer: string;
      accepted_count: number;
      distinct_match_count: number;
      distinct_account_count: number;
      distinct_group_hash_count: number;
      bank_version: number;
      normalization_version: string;
      status: CandidateStatus;
      canonical_answer_id: string | null;
      review_reason: string | null;
      reviewed_by: string | null;
      source_reference: string | null;
      revision: string;
    }[]
  >`
    UPDATE game.cs_candidate_answers
    SET status = ${params.status},
        reviewed_by = ${params.reviewedBy},
        reviewed_at = GREATEST(clock_timestamp(), reviewed_at + interval '1 microsecond'),
        review_reason = ${params.reviewReason ?? null},
        canonical_answer_id = COALESCE(${params.canonicalAnswerId ?? null}, canonical_answer_id),
        source_reference = COALESCE(${params.sourceReference ?? null}, source_reference)
    WHERE candidate_id = ${params.candidateId}::uuid
    RETURNING candidate_id, category_id, normalized_answer, display_answer,
              accepted_count, distinct_match_count, distinct_account_count, distinct_group_hash_count,
              bank_version, normalization_version, status, canonical_answer_id,
              review_reason, reviewed_by, source_reference,
           status || ':' || COALESCE((EXTRACT(EPOCH FROM reviewed_at) * 1000000)::bigint, 0)::text AS revision
  `;
  if (!r) throw new ApiError('NOT_FOUND', 'candidate not found');
  return {
    candidateId: r.candidate_id,
    categoryId: r.category_id,
    normalizedAnswer: r.normalized_answer,
    displayAnswer: r.display_answer,
    acceptedCount: r.accepted_count,
    distinctMatchCount: r.distinct_match_count,
    distinctAccountCount: r.distinct_account_count,
    distinctGroupHashCount: r.distinct_group_hash_count,
    bankVersion: r.bank_version,
    normalizationVersion: r.normalization_version,
    status: r.status,
    canonicalAnswerId: r.canonical_answer_id,
    reviewReason: r.review_reason,
    reviewedBy: r.reviewed_by,
    sourceReference: r.source_reference,
    revision: r.revision,
  };
}

/** Minimal R2-compatible private bucket interface for versioned immutable category banks (A10). */
export interface PrivateBankBucket {
  get(key: string): Promise<{ size?: number; text(): Promise<string> } | null>;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Load an immutable versioned category bank from Private R2 with mandatory SHA-256 integrity verification
 * and object size limits (A10).
 */
export async function loadPrivateCategoryBankFromR2(
  bucket: PrivateBankBucket,
  categoryId: string,
  version: number,
  expectedSha256: string,
  maxBytes = MAX_PRIVATE_BANK_BYTES,
): Promise<CategoryBank> {
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(categoryId) || !Number.isInteger(version) || version < 1) {
    throw new ApiError('VALIDATION_FAILED', 'invalid private bank coordinates');
  }
  if (!/^[0-9a-f]{64}$/i.test(expectedSha256)) {
    throw new ApiError('VALIDATION_FAILED', 'expectedSha256 must be a 64-character hex digest');
  }
  const key = `category-banks/v${version}/${categoryId}.json`;
  const obj = await bucket.get(key);
  if (!obj) throw new ApiError('NOT_FOUND', `private bank ${key} not found`);
  if (typeof obj.size === 'number' && obj.size > maxBytes) {
    throw new ApiError('INVALID_STATE', `private bank ${key} exceeds ${maxBytes} bytes`);
  }
  const raw = await obj.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    throw new ApiError('INVALID_STATE', `private bank ${key} exceeds ${maxBytes} bytes`);
  }
  const actual = await sha256Hex(raw);
  if (actual !== expectedSha256.toLowerCase()) {
    throw new ApiError('INVALID_STATE', `integrity check failed for ${key}`);
  }
  let bank: CategoryBank;
  try {
    bank = JSON.parse(raw) as CategoryBank;
  } catch {
    throw new ApiError('INVALID_STATE', `corrupted JSON in ${key}`);
  }
  if (!bank || bank.id !== categoryId || bank.version !== version || !Array.isArray(bank.answers)) {
    throw new ApiError('INVALID_STATE', `bank metadata mismatch for ${key}`);
  }
  // A digest authenticates the approved artifact; it does not validate the IDs used by the room's used-answer set.
  const answerPrefix = `${categoryId}.`;
  if (
    bank.answers.some(
      (answer) =>
        typeof answer?.id !== 'string' ||
        !answer.id.startsWith(answerPrefix) ||
        !/^\d{4,}$/.test(answer.id.slice(answerPrefix.length)),
    )
  ) {
    throw new ApiError('INVALID_STATE', `invalid answer ID for ${key}`);
  }
  return bank;
}

/** Where a reviewed candidate stands against the bank that new rooms currently start with. */
export type CandidateBankState =
  /** The bank already accepts the answer (for MERGED: as the reviewed canonical answer). */
  | 'IN_CURRENT_BANK'
  /** Approved and still waiting for the next private bank version. */
  | 'PENDING_NEXT_VERSION'
  /** The current bank accepts it as a different answer, rejects it, or lacks the MERGED target: a reviewer must look. */
  | 'CONFLICT'
  /** No current bank exists for the category. */
  | 'NO_CURRENT_BANK';

export interface ReviewedCandidateExport {
  candidateId: string;
  categoryId: string;
  status: 'APPROVED' | 'MERGED';
  displayAnswer: string;
  canonicalAnswerId: string | null;
  reviewedAt: string | null;
  distinctMatchCount: number;
  distinctAccountCount: number;
  state: CandidateBankState;
  detail: string | null;
}

export function candidateBankState(
  bank: CategoryBank | undefined,
  candidate: { status: 'APPROVED' | 'MERGED'; displayAnswer: string; canonicalAnswerId: string | null },
): { state: CandidateBankState; detail: string | null } {
  if (!bank) return { state: 'NO_CURRENT_BANK', detail: null };
  const index = buildCategoryIndex(bank);
  const key = categoryKey(candidate.displayAnswer, bank.profile);
  const hit = index.accepted.get(key);
  if (candidate.status === 'MERGED') {
    if (!candidate.canonicalAnswerId || !bank.answers.some((a) => a.id === candidate.canonicalAnswerId))
      return { state: 'CONFLICT', detail: 'merge target is not in the current bank' };
    if (hit?.answerId === candidate.canonicalAnswerId) return { state: 'IN_CURRENT_BANK', detail: null };
  } else if (hit) {
    return { state: 'IN_CURRENT_BANK', detail: hit.answerId };
  }
  if (hit) return { state: 'CONFLICT', detail: `accepted as ${hit.answerId}` };
  const rejected = index.rejected.get(key);
  if (rejected) return { state: 'CONFLICT', detail: `listed as ${rejected.toLowerCase()}` };
  return { state: 'PENDING_NEXT_VERSION', detail: null };
}

/**
 * Reviewed (APPROVED or MERGED) candidates with their state against the current banks. Read-only: building and
 * publishing the next private bank version stays a human, offline step (tools/question-bank merge-candidates).
 */
export async function exportReviewedCandidatesPg(
  sql: AnySql,
  currentBanks: (categoryId: string) => Promise<CategoryBank | undefined>,
  opts: { categoryId?: string; limit?: number } = {},
): Promise<{ candidates: ReviewedCandidateExport[]; currentVersions: Record<string, number | null> }> {
  const limit = Math.min(Math.max(opts.limit ?? 500, 1), 1000);
  const rows = await sql<
    {
      candidate_id: string;
      category_id: string;
      status: 'APPROVED' | 'MERGED';
      display_answer: string;
      canonical_answer_id: string | null;
      reviewed_at: Date | null;
      distinct_match_count: number;
      distinct_account_count: number;
    }[]
  >`
    SELECT candidate_id, category_id, status, display_answer, canonical_answer_id, reviewed_at,
           distinct_match_count, distinct_account_count
    FROM game.cs_candidate_answers
    WHERE status IN ('APPROVED', 'MERGED')
      AND (${opts.categoryId ?? null}::text IS NULL OR category_id = ${opts.categoryId ?? null})
    ORDER BY category_id, reviewed_at NULLS LAST, candidate_id
    LIMIT ${limit}
  `;
  const banks = new Map<string, CategoryBank | undefined>();
  for (const id of new Set(rows.map((r) => r.category_id))) banks.set(id, await currentBanks(id));
  const currentVersions: Record<string, number | null> = {};
  for (const [id, bank] of banks) currentVersions[id] = bank?.version ?? null;
  return {
    currentVersions,
    candidates: rows.map((r) => {
      const base = {
        status: r.status,
        displayAnswer: r.display_answer,
        canonicalAnswerId: r.canonical_answer_id,
      };
      return {
        candidateId: r.candidate_id,
        categoryId: r.category_id,
        ...base,
        reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null,
        distinctMatchCount: r.distinct_match_count,
        distinctAccountCount: r.distinct_account_count,
        ...candidateBankState(banks.get(r.category_id), base),
      };
    }),
  };
}
