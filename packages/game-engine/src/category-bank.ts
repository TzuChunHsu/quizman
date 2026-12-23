/**
 * Category Survival (逛三園) answer bank: runtime types, judge index and judge (spec §23.5, §23.6, V5 Part A).
 *
 * Format: content/category-bank/FORMAT.md (one JSON file per category under content/category-bank/categories/).
 * Authoring validation (schema, capacity, publication gate, bundle) lives in tools/question-bank/src/category-bank.ts;
 * this module is what the server runs. Judging is deterministic and server-only: a submission is normalised with the
 * category's matcher profile and looked up in an index of accepted values (canonical, synonyms, aliases, variants),
 * each pointing to one answer id. No fuzzy matching, substring matching or live AI. The bank never leaves the server;
 * clients only see accepted answers' canonical text.
 */
import { cryptoRng, randomInt, type Rng } from './rng';
import { DEFAULT_INPUT_LIMITS, normalizeAnswer, PROFILES, validateInput } from './matcher';

export const CATEGORY_BANK_SCHEMA_VERSION = 1;

export type CategoryType = 'CLOSED' | 'OPEN' | 'CUSTOM';

export interface CategoryAnswer {
  /** `<categoryId>.<4+ digits>`; append-only, never renumbered or reused */
  id: string;
  /** zh-TW form shown to players once accepted */
  canonical: string;
  /** other zh-TW names for the same member */
  synonyms?: string[];
  /** non-Chinese forms (English names, symbols) */
  aliases?: string[];
  /** Simplified Chinese and regional spellings (the matcher has no simplified→traditional map) */
  variants?: string[];
  /** reviewer note; never sent to players */
  note?: string;
}

export interface RejectedValue {
  value: string;
  reason: string;
}

export interface CategoryBank {
  schemaVersion: number;
  id: string;
  nameZhTW: string;
  nameEn: string;
  boundaryZhTW: string;
  /** V5 explicit category type (A03); defaults to CLOSED when closedSet !== null, else OPEN. */
  categoryType?: CategoryType;
  /** V5 optional acceptance & exclusion rules displayed to players (A03). */
  acceptanceRulesZhTW?: string;
  exclusionRulesZhTW?: string;
  difficulty: 'EASY' | 'NORMAL' | 'HARD';
  ageRating: 'ALL' | '12+' | '16+';
  coverAssetId: string | null;
  iconAssetId: string | null;
  /** matcher profile id from PROFILES (matcher.ts) */
  profile: string;
  closedSet: { expectedTotal: number; asOf: string } | null;
  volatile: boolean;
  sources: { text: string; url?: string }[];
  license: string;
  origin: 'HUMAN' | 'AI_DRAFT' | 'PLACEHOLDER';
  isTestData: boolean;
  review: {
    status: 'UNREVIEWED' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED';
    reviewer: string | null;
    reviewedAt: string | null;
  };
  publishStatus: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  enabled: boolean;
  /** bumped on every content change; a game pins the version it started with */
  version: number;
  answers: CategoryAnswer[];
  /** plausible but outside the boundary */
  confusables: RejectedValue[];
  /** never accepted or echoed to other players */
  banned: RejectedValue[];
}

export function resolveCategoryType(bank: Pick<CategoryBank, 'categoryType' | 'closedSet'>): CategoryType {
  if (bank.categoryType) return bank.categoryType;
  return bank.closedSet ? 'CLOSED' : 'OPEN';
}

/** Same normalisation for authoring checks and for typed answers. */
export function categoryKey(raw: string, profileId = 'default-v1'): string {
  const p = PROFILES[profileId];
  if (!p) throw new Error(`unknown normalization profile ${profileId}`);
  return normalizeAnswer(raw, p);
}

export function acceptedValues(a: CategoryAnswer): string[] {
  return [a.canonical, ...(a.synonyms ?? []), ...(a.aliases ?? []), ...(a.variants ?? [])];
}

/** Server-side content safety check for community candidate answers (A04, A07): rejects URLs, emails, phone-like PII, and control chars. */
export function isContentSafeAnswer(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return false;
  if (/https?:\/\/|www\./i.test(trimmed)) return false;
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(trimmed)) return false;
  if (/(?:\+?\d[\d\s-]{7,}\d)/.test(trimmed)) return false;
  if (/[<>]/.test(trimmed)) return false;
  return true;
}

/**
 * Deterministic Word Chain boundary extraction (A11).
 * Chinese (`zh`) and English (`en`) rules are strictly separated and server-judged:
 * - `zh`: extracts first and last CJK Unified Ideograph character (ignoring punctuation/whitespace).
 * - `en`: extracts first and last ASCII letter A-Z (case-folded to lowercase, ignoring punctuation/whitespace).
 */
export function extractWordChainEdges(raw: string, lang: 'zh' | 'en'): { head: string; tail: string } | null {
  const norm = raw.normalize('NFKC').trim();
  if (lang === 'zh') {
    const chars = [...norm].filter((ch) => /[\u4e00-\u9fff\u3400-\u4dbf]/.test(ch));
    if (!chars.length) return null;
    return { head: chars[0]!, tail: chars[chars.length - 1]! };
  }
  const letters = norm.toLowerCase().replace(/[^a-z]/g, '');
  if (!letters.length) return null;
  return { head: letters[0]!, tail: letters[letters.length - 1]! };
}

/** Server-side judge index for one pinned category version. Never send it to clients. */
export interface CategoryIndex {
  categoryId: string;
  version: number;
  profile: string;
  categoryType: CategoryType;
  /** normalised value -> answer */
  accepted: Map<string, { answerId: string; canonical: string }>;
  rejected: Map<string, 'CONFUSABLE' | 'BANNED'>;
  /** number of distinct answers */
  size: number;
}

/**
 * Builds the index. Throws when two answers share a normalised value or a rejected value overlaps an accepted one,
 * so a bank that slipped past authoring validation can never judge ambiguously.
 */
export function buildCategoryIndex(bank: CategoryBank): CategoryIndex {
  if (bank.schemaVersion !== CATEGORY_BANK_SCHEMA_VERSION) throw new Error(`category ${bank.id}: unknown schema`);
  const accepted = new Map<string, { answerId: string; canonical: string }>();
  const ids = new Set<string>();
  for (const a of bank.answers) {
    if (ids.has(a.id)) throw new Error(`category ${bank.id}: duplicate answer id ${a.id}`);
    ids.add(a.id);
    for (const v of acceptedValues(a)) {
      const k = categoryKey(v, bank.profile);
      if (!k) throw new Error(`category ${bank.id}: ${a.id} has an empty value`);
      const prev = accepted.get(k);
      if (prev && prev.answerId !== a.id)
        throw new Error(`category ${bank.id}: "${v}" resolves to ${prev.answerId} and ${a.id}`);
      accepted.set(k, { answerId: a.id, canonical: a.canonical });
    }
  }
  const rejected = new Map<string, 'CONFUSABLE' | 'BANNED'>();
  for (const [kind, list] of [
    ['CONFUSABLE', bank.confusables ?? []],
    ['BANNED', bank.banned ?? []],
  ] as const) {
    for (const r of list) {
      const k = categoryKey(r.value, bank.profile);
      if (accepted.has(k)) throw new Error(`category ${bank.id}: ${kind.toLowerCase()} "${r.value}" is accepted`);
      if (k && rejected.get(k) !== 'BANNED') rejected.set(k, kind);
    }
  }
  return {
    categoryId: bank.id,
    version: bank.version,
    profile: bank.profile,
    categoryType: resolveCategoryType(bank),
    accepted,
    rejected,
    size: ids.size,
  };
}

/** Build an empty custom category index for Custom Category Mode (A02). Never contributes to official banks. */
export function buildCustomCategoryIndex(categoryId = 'custom', profile = 'default-v1'): CategoryIndex {
  return {
    categoryId,
    version: 0,
    profile,
    categoryType: 'CUSTOM',
    accepted: new Map(),
    rejected: new Map(),
    size: 0,
  };
}

export type CategoryJudgement =
  | { kind: 'VALID'; answerId: string; canonical: string }
  | { kind: 'DUPLICATE'; answerId: string; canonical: string }
  | { kind: 'INVALID'; reason: 'NOT_IN_CATEGORY' | 'CONFUSABLE' | 'BANNED' | 'EMPTY' | 'MALFORMED' };

/**
 * Judge one submission against the pinned index and the answer ids already accepted in this game. A rejection does
 * not consume the turn or move the deadline (the caller's job). BANNED text is never echoed to other players.
 */
export function judgeCategory(raw: string, index: CategoryIndex, used: ReadonlySet<string>): CategoryJudgement {
  const bad = validateInput(raw, DEFAULT_INPUT_LIMITS);
  if (bad === 'EMPTY') return { kind: 'INVALID', reason: 'EMPTY' };
  if (bad) return { kind: 'INVALID', reason: 'MALFORMED' };
  const k = categoryKey(raw, index.profile);
  if (!k) return { kind: 'INVALID', reason: 'EMPTY' };
  const hit = index.accepted.get(k);
  if (hit) return used.has(hit.answerId) ? { kind: 'DUPLICATE', ...hit } : { kind: 'VALID', ...hit };
  const rej = index.rejected.get(k);
  return { kind: 'INVALID', reason: rej ?? 'NOT_IN_CATEGORY' };
}

/** What bankPlayable reads: a whole bank, or its head with the number of answers. */
export type BankHead = Omit<CategoryBank, 'answers' | 'confusables' | 'banned'> & { answers: { length: number } };

/** `aiDrafts`: flags.aiQuestionsLive, the Owner's switch for content nobody checked one by one (ADR 0038, ADR 0042). */
export interface BankPolicy {
  aiDrafts?: boolean;
}

/** Room size is independent of content volume. Only approved, complete banks may enter a game. */
export function bankPlayable(
  bank: BankHead,
  players: number,
  policy: BankPolicy = {},
):
  | { ok: true }
  | { ok: false; reason: 'NOT_PUBLISHED' | 'NOT_APPROVED' | 'TEST_DATA' | 'INVALID_PLAYERS' | 'INVALID_BANK' } {
  if (!Number.isInteger(players) || players < 2 || players > 8) return { ok: false, reason: 'INVALID_PLAYERS' };
  if (bank.publishStatus !== 'PUBLISHED' || !bank.enabled) return { ok: false, reason: 'NOT_PUBLISHED' };
  if (
    bank.review.status !== 'APPROVED' ||
    !bank.review.reviewer?.trim() ||
    !bank.review.reviewedAt ||
    !(bank.origin === 'HUMAN' || (policy.aiDrafts && bank.origin === 'AI_DRAFT'))
  )
    return { ok: false, reason: 'NOT_APPROVED' };
  if (bank.isTestData) return { ok: false, reason: 'TEST_DATA' };
  if (!bank.answers.length || (bank.closedSet && bank.answers.length !== bank.closedSet.expectedTotal))
    return { ok: false, reason: 'INVALID_BANK' };
  return { ok: true };
}

/** Server-only selection from the current published versions. Never fall back to another explicit selection. */
export function selectCategory(
  banks: readonly CategoryBank[],
  id: string,
  players: number,
  rng: Rng = cryptoRng(),
  policy: BankPolicy = {},
): CategoryBank | null {
  const eligible = banks.filter((b) => (id === 'random' || b.id === id) && bankPlayable(b, players, policy).ok);
  return eligible.length ? eligible[randomInt(rng, eligible.length)]! : null;
}
