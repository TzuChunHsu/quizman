/**
 * Category Survival (逛三園) answer bank: format, validation and the server-side judge index (spec §23.5, §23.6).
 *
 * A bank is one JSON file per category under `content/category-bank/categories/<categoryId>.json`. Judging is
 * deterministic and server-only: a submission is normalised with the `category-v1` profile and looked up in an index
 * of canonical answers and aliases, each pointing to one answer id. No fuzzy matching, substring matching or live AI.
 * The full bank never leaves the server; clients only see accepted answers' canonical text.
 */
import { DEFAULT_INPUT_LIMITS, normalizeAnswer, validateInput, type NormalizationProfile } from './matcher';

export const CATEGORY_BANK_SCHEMA_VERSION = 1;

/** Review state. AI-generated drafts must say AI_DRAFT; only APPROVED banks can be published to players. */
export type CategoryBankStatus = 'AI_DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED';
export type CategoryDifficulty = 'easy' | 'medium' | 'hard';

export interface CategoryAnswer {
  /** Stable id within the category: lower-case ASCII slug, e.g. "tomato". Never reused for a different item. */
  id: string;
  /** Canonical zh-TW text shown to players once accepted, e.g. "番茄". */
  canonical: string;
  /** Other accepted spellings: synonyms, regional names, simplified forms, English, common variants. */
  aliases: string[];
  /** Optional reviewer note (why an alias is accepted, scope decisions). Not shown to players. */
  note?: string;
}

export interface DisputedEntry {
  /** The text players might type. */
  text: string;
  /** The written policy decision. ACCEPT must point to an answer id that lists this text as an alias or canonical. */
  decision: 'ACCEPT' | 'REJECT';
  answerId?: string;
  reason: string;
}

export interface CategoryBank {
  schemaVersion: number;
  /** Lower-case ASCII slug, e.g. "animals", "taiwan-snacks". */
  categoryId: string;
  nameZh: string;
  nameEn: string;
  difficulty: CategoryDifficulty;
  /** Lowest suitable player age (0, 7, 12, 15 or 18). */
  minAge: 0 | 7 | 12 | 15 | 18;
  status: CategoryBankStatus;
  /** Content version; bump on every change. Rooms pin the version they started with. */
  version: number;
  /** Where the items came from and how they were checked. AI drafts must say so; never invent a human reviewer. */
  source: { kind: 'AI_DRAFT' | 'HUMAN' | 'MIXED'; notes: string };
  /** Reviewer account or name, only once a real person has reviewed it; null otherwise. */
  reviewedBy: string | null;
  coverAssetId: string;
  iconAssetId: string;
  /** The bank is unplayable (kept draft/disabled) below this many answers. */
  minPlayableAnswers: number;
  answers: CategoryAnswer[];
  /** Inputs never accepted in this category even if they look plausible (inappropriate, out of scope). */
  banned: string[];
  /** Borderline items with a written decision, so judging never depends on a live call. */
  disputed: DisputedEntry[];
}

/** Normalisation for category answers: NFKC, no whitespace, approved punctuation stripped, Latin case folded. */
export const CATEGORY_PROFILE: NormalizationProfile = {
  id: 'category-v1',
  version: 1,
  form: 'NFKC',
  whitespace: 'REMOVE',
  punctuation: 'STRIP_APPROVED',
  latinCaseFold: true,
  variantMap: 'tw-variants-v1',
};

export function normalizeCategoryInput(raw: string): string {
  return normalizeAnswer(raw, CATEGORY_PROFILE);
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
const ANSWER_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ASSET = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface BankIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
}

/** Every structural and judging problem in a bank. A bank with errors cannot be published or played. */
export function validateCategoryBank(input: unknown): BankIssue[] {
  const issues: BankIssue[] = [];
  const err = (code: string, message: string) => issues.push({ level: 'error', code, message });
  const warn = (code: string, message: string) => issues.push({ level: 'warning', code, message });
  if (!input || typeof input !== 'object')
    return [{ level: 'error', code: 'NOT_OBJECT', message: 'bank must be an object' }];
  const b = input as Partial<CategoryBank>;
  if (b.schemaVersion !== CATEGORY_BANK_SCHEMA_VERSION)
    err('SCHEMA_VERSION', `schemaVersion must be ${CATEGORY_BANK_SCHEMA_VERSION}`);
  if (typeof b.categoryId !== 'string' || !SLUG.test(b.categoryId))
    err('CATEGORY_ID', 'categoryId must be a lower-case slug');
  if (typeof b.nameZh !== 'string' || !b.nameZh.trim()) err('NAME_ZH', 'nameZh is required');
  if (typeof b.nameEn !== 'string' || !b.nameEn.trim()) err('NAME_EN', 'nameEn is required');
  if (!['easy', 'medium', 'hard'].includes(String(b.difficulty)))
    err('DIFFICULTY', 'difficulty must be easy, medium or hard');
  if (![0, 7, 12, 15, 18].includes(Number(b.minAge))) err('MIN_AGE', 'minAge must be 0, 7, 12, 15 or 18');
  if (!['AI_DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED'].includes(String(b.status))) err('STATUS', 'unknown status');
  if (!Number.isInteger(b.version) || (b.version ?? 0) < 1) err('VERSION', 'version must be a positive integer');
  if (!b.source || !['AI_DRAFT', 'HUMAN', 'MIXED'].includes(String(b.source.kind)))
    err('SOURCE', 'source.kind is required');
  if (b.source && typeof b.source.notes !== 'string') err('SOURCE_NOTES', 'source.notes must be a string');
  if (b.reviewedBy !== null && (typeof b.reviewedBy !== 'string' || !b.reviewedBy.trim()))
    err('REVIEWED_BY', 'reviewedBy must be null or a non-empty string');
  if (b.status === 'APPROVED' && !b.reviewedBy) err('APPROVED_WITHOUT_REVIEW', 'APPROVED needs reviewedBy');
  if (b.source?.kind === 'AI_DRAFT' && b.status === 'APPROVED')
    err('AI_DRAFT_APPROVED', 'an AI_DRAFT source cannot be APPROVED; change source.kind to MIXED after human review');
  if (b.status === 'AI_DRAFT' && b.reviewedBy) err('AI_DRAFT_REVIEWER', 'an AI_DRAFT bank must not name a reviewer');
  if (typeof b.coverAssetId !== 'string' || !ASSET.test(b.coverAssetId))
    err('COVER', 'coverAssetId must be an asset id');
  if (typeof b.iconAssetId !== 'string' || !ASSET.test(b.iconAssetId)) err('ICON', 'iconAssetId must be an asset id');
  if (!Number.isInteger(b.minPlayableAnswers) || (b.minPlayableAnswers ?? 0) < 20)
    err('MIN_PLAYABLE', 'minPlayableAnswers must be an integer ≥ 20');
  if (!Array.isArray(b.answers)) {
    err('ANSWERS', 'answers must be an array');
    return issues;
  }
  if (!Array.isArray(b.banned)) err('BANNED', 'banned must be an array');
  if (!Array.isArray(b.disputed)) err('DISPUTED', 'disputed must be an array');

  const ids = new Set<string>();
  const owner = new Map<string, string>(); // normalised text -> answer id
  for (const [i, a] of b.answers.entries()) {
    const where = `answers[${i}]`;
    if (!a || typeof a !== 'object') {
      err('ANSWER', `${where} must be an object`);
      continue;
    }
    if (typeof a.id !== 'string' || !ANSWER_SLUG.test(a.id)) err('ANSWER_ID', `${where}.id must be a lower-case slug`);
    else if (ids.has(a.id)) err('DUPLICATE_ID', `${where}.id "${a.id}" is used twice`);
    else ids.add(a.id);
    if (!Array.isArray(a.aliases)) {
      err('ALIASES', `${where}.aliases must be an array`);
      continue;
    }
    for (const text of [a.canonical, ...a.aliases]) {
      if (typeof text !== 'string') {
        err('TEXT', `${where} has a non-string answer`);
        continue;
      }
      const bad = validateInput(text, DEFAULT_INPUT_LIMITS);
      if (bad) {
        err('TEXT_INVALID', `${where} "${text}": ${bad}`);
        continue;
      }
      const n = normalizeCategoryInput(text);
      const prev = owner.get(n);
      if (prev !== undefined && prev !== a.id)
        err('ALIAS_COLLISION', `"${text}" normalises to "${n}", already used by answer "${prev}"`);
      else if (prev === a.id) warn('ALIAS_REPEAT', `${where} lists "${text}" more than once after normalisation`);
      else owner.set(n, a.id);
    }
  }
  for (const text of b.banned ?? []) {
    const n = normalizeCategoryInput(String(text));
    if (owner.has(n)) err('BANNED_IS_ANSWER', `banned "${text}" is also an accepted answer (${owner.get(n)})`);
  }
  for (const d of b.disputed ?? []) {
    const n = normalizeCategoryInput(String(d.text));
    if (d.decision === 'ACCEPT') {
      if (!d.answerId || owner.get(n) !== d.answerId)
        err('DISPUTED_ACCEPT', `disputed "${d.text}" is ACCEPT but is not an alias of answer "${d.answerId ?? '?'}"`);
    } else if (d.decision === 'REJECT') {
      if (owner.has(n)) err('DISPUTED_REJECT', `disputed "${d.text}" is REJECT but is an accepted answer`);
    } else err('DISPUTED_DECISION', `disputed "${d.text}" needs ACCEPT or REJECT`);
    if (!d.reason || !String(d.reason).trim()) err('DISPUTED_REASON', `disputed "${d.text}" needs a reason`);
  }
  if (b.answers.length < (b.minPlayableAnswers ?? 0))
    warn(
      'BELOW_MIN_PLAYABLE',
      `${b.answers.length} answers is below minPlayableAnswers (${b.minPlayableAnswers}); keep it disabled`,
    );
  return issues;
}

/** Server-side judge index for one pinned bank version. */
export interface CategoryIndex {
  categoryId: string;
  version: number;
  /** normalised text -> answer id */
  lookup: Map<string, string>;
  banned: Set<string>;
  canonical: Map<string, string>;
  size: number;
}

export function buildCategoryIndex(bank: CategoryBank): CategoryIndex {
  const errors = validateCategoryBank(bank).filter((i) => i.level === 'error');
  if (errors.length) throw new Error(`category bank ${bank.categoryId} is invalid: ${errors[0]!.message}`);
  const lookup = new Map<string, string>();
  const canonical = new Map<string, string>();
  for (const a of bank.answers) {
    canonical.set(a.id, a.canonical);
    for (const t of [a.canonical, ...a.aliases]) lookup.set(normalizeCategoryInput(t), a.id);
  }
  return {
    categoryId: bank.categoryId,
    version: bank.version,
    lookup,
    banned: new Set(bank.banned.map(normalizeCategoryInput)),
    canonical,
    size: bank.answers.length,
  };
}

export type CategoryJudgement =
  | { kind: 'VALID'; answerId: string; canonical: string }
  | { kind: 'DUPLICATE'; answerId: string; canonical: string }
  | { kind: 'INVALID'; reason: 'NOT_IN_CATEGORY' | 'BANNED' | 'EMPTY' | 'MALFORMED' };

/** Judge one submission against the pinned index and the set of answer ids already used in this game. */
export function judgeCategory(raw: string, index: CategoryIndex, used: ReadonlySet<string>): CategoryJudgement {
  const bad = validateInput(raw, DEFAULT_INPUT_LIMITS);
  if (bad === 'EMPTY') return { kind: 'INVALID', reason: 'EMPTY' };
  if (bad) return { kind: 'INVALID', reason: 'MALFORMED' };
  const n = normalizeCategoryInput(raw);
  if (!n) return { kind: 'INVALID', reason: 'EMPTY' };
  if (index.banned.has(n)) return { kind: 'INVALID', reason: 'BANNED' };
  const id = index.lookup.get(n);
  if (!id) return { kind: 'INVALID', reason: 'NOT_IN_CATEGORY' };
  const canonical = index.canonical.get(id)!;
  return used.has(id) ? { kind: 'DUPLICATE', answerId: id, canonical } : { kind: 'VALID', answerId: id, canonical };
}

/**
 * Whether a bank can host a game: no validation errors, published status, and enough answers for the room. The
 * capacity rule keeps a margin so a full room cannot exhaust the bank in normal play: at least `perPlayer` distinct
 * answers per seat, and never below the bank's own `minPlayableAnswers`.
 */
export function bankPlayable(bank: CategoryBank, players: number, perPlayer = 8): { ok: boolean; reason?: string } {
  if (validateCategoryBank(bank).some((i) => i.level === 'error')) return { ok: false, reason: 'INVALID' };
  if (bank.status !== 'APPROVED') return { ok: false, reason: 'NOT_APPROVED' };
  const need = Math.max(bank.minPlayableAnswers, players * perPlayer);
  if (bank.answers.length < need) return { ok: false, reason: 'TOO_FEW_ANSWERS' };
  return { ok: true };
}
