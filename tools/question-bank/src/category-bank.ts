/**
 * Category Answer Bank (Category Survival / 逛三園, owner spec §23.5–23.6).
 *
 * A category is a set of accepted answers. Each accepted answer has a stable answer id and any number of synonyms,
 * aliases and Traditional/Simplified/character variants that all resolve to that one id, so 番茄 and 西紅柿 count as the
 * same answer within a game. Confusable values (look plausible but fall outside the category boundary) and banned
 * values (inappropriate or forbidden) are listed so the judge can explain a rejection and so the collision gate can
 * prove they never overlap an accepted key.
 *
 * This module is pure: schema, validation (collisions, capacity, publication gate) and a reference judge that the
 * Category Survival server can use or port. It never marks anything reviewed: review is a human step.
 * Format: content/category-bank/FORMAT.md.
 */
import { createHash } from 'node:crypto';
import { normalizeAnswer, PROFILES, validateInput } from '@ka/game-engine';
import { z } from 'zod';

const value = z.string().min(1).max(64);
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const CategoryAnswerZ = z.strictObject({
  /** stable id `<categoryId>.<4+ digit sequence>`; never reused or renumbered */
  id: z.string().regex(/^[a-z0-9-]+\.\d{4,}$/, 'answer id must be <categoryId>.<0001>'),
  canonical: value,
  /** other common words for the same thing (番茄 → 西紅柿) */
  synonyms: z.array(value).max(30).default([]),
  /** abbreviations, English or romanised names, brand-neutral nicknames */
  aliases: z.array(value).max(30).default([]),
  /** Traditional/Simplified and character variants of the canonical answer or a synonym */
  variants: z.array(value).max(30).default([]),
  /** optional reviewer note; never sent to players */
  note: z.string().max(200).optional(),
});
export type CategoryAnswer = z.infer<typeof CategoryAnswerZ>;

const rejected = z.strictObject({ value, reason: z.string().min(1).max(200) });

export const CategoryZ = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.string().regex(ID_RE, 'kebab-case id').max(48),
  nameZhTW: z.string().min(1).max(20),
  nameEn: z.string().min(1).max(40),
  /** what counts and what does not; shown to reviewers and, in short form, to players */
  boundaryZhTW: z.string().min(1).max(300),
  difficulty: z.enum(['EASY', 'NORMAL', 'HARD']),
  /** minimum suitable age band */
  ageRating: z.enum(['ALL', '12+', '16+']),
  /** art is produced separately; ids of the cover and icon assets once they exist */
  coverAssetId: z.string().min(1).max(80).nullable().default(null),
  iconAssetId: z.string().min(1).max(80).nullable().default(null),
  /** matcher profile shared with the question bank (packages/game-engine/src/matcher.ts) */
  profile: z.string().default('default-v1'),
  /**
   * A closed set has a known complete list (台灣縣市, 美國州). expectedTotal is the size of the full list as of the
   * date; the capacity check then requires completeness instead of an open-set minimum.
   */
  closedSet: z
    .strictObject({ expectedTotal: z.number().int().min(2).max(2000), asOf: z.string().min(4).max(20) })
    .nullable()
    .default(null),
  /** content that changes over time (stations, products): needs periodic re-review */
  volatile: z.boolean().default(false),
  sources: z
    .array(
      z.strictObject({ text: z.string().min(1).max(300), url: z.string().url().startsWith('https://').optional() }),
    )
    .min(1),
  license: z.string().min(1).max(100),
  origin: z.enum(['HUMAN', 'AI_DRAFT', 'PLACEHOLDER']),
  isTestData: z.boolean().default(false),
  review: z.strictObject({
    status: z.enum(['UNREVIEWED', 'IN_REVIEW', 'APPROVED', 'REJECTED']),
    reviewer: z.string().min(1).max(80).nullable(),
    reviewedAt: z.string().nullable(),
  }),
  publishStatus: z.enum(['DRAFT', 'PUBLISHED', 'RETIRED']),
  enabled: z.boolean(),
  /** bumped on every content change; a game pins the version it started with */
  version: z.number().int().min(1),
  answers: z.array(CategoryAnswerZ).min(1).max(2000),
  confusables: z.array(rejected).max(200).default([]),
  banned: z.array(rejected).max(200).default([]),
});
export type Category = z.infer<typeof CategoryZ>;

export const CapacityPolicyZ = z.strictObject({
  schemaVersion: z.literal(1),
  /** mirrors room.maxPlayers in packages/shared/src/config/schema.ts; the server should read the live value */
  roomMaxPlayers: z.number().int().min(2).max(12),
  /** a category must hold enough answers for every player to answer this many times */
  minTurnsPerPlayer: z.number().int().min(1).max(20),
  /** open sets must cover what players are likely to say, not just outlast the game */
  openSetMinimumByDifficulty: z.strictObject({
    EASY: z.number().int().min(1),
    NORMAL: z.number().int().min(1),
    HARD: z.number().int().min(1),
  }),
});
export type CapacityPolicy = z.infer<typeof CapacityPolicyZ>;

export type CapacityStatus = 'CAPACITY_OK' | 'CAPACITY_LIMITED' | 'INSUFFICIENT';
export interface CapacityResult {
  status: CapacityStatus;
  answers: number;
  required: number;
  /** largest room size the category can serve; 0 when insufficient */
  maxSupportedPlayers: number;
  reason: string;
}

export interface CategoryIssue {
  category: string;
  level: 'error' | 'warning';
  message: string;
}

/** Same normalisation the server uses for typed answers. */
export function categoryKey(raw: string, profileId = 'default-v1'): string {
  const p = PROFILES[profileId];
  if (!p) throw new Error(`unknown normalization profile ${profileId}`);
  return normalizeAnswer(raw, p);
}

export function capacityOf(c: Category, policy: CapacityPolicy): CapacityResult {
  const n = c.answers.length;
  const perRoom = policy.roomMaxPlayers * policy.minTurnsPerPlayer;
  const fit = Math.min(policy.roomMaxPlayers, Math.floor(n / policy.minTurnsPerPlayer));
  if (c.closedSet) {
    if (n < c.closedSet.expectedTotal)
      return {
        status: 'INSUFFICIENT',
        answers: n,
        required: c.closedSet.expectedTotal,
        maxSupportedPlayers: 0,
        reason: `closed set lists ${n} of ${c.closedSet.expectedTotal} expected answers`,
      };
    if (fit < 2)
      return {
        status: 'INSUFFICIENT',
        answers: n,
        required: 2 * policy.minTurnsPerPlayer,
        maxSupportedPlayers: 0,
        reason: 'too few answers for a two-player game',
      };
    return fit < policy.roomMaxPlayers
      ? {
          status: 'CAPACITY_LIMITED',
          answers: n,
          required: perRoom,
          maxSupportedPlayers: fit,
          reason: `complete closed set; supports rooms of up to ${fit} players`,
        }
      : {
          status: 'CAPACITY_OK',
          answers: n,
          required: perRoom,
          maxSupportedPlayers: fit,
          reason: 'complete closed set',
        };
  }
  const required = Math.max(perRoom, policy.openSetMinimumByDifficulty[c.difficulty]);
  if (n < required)
    return {
      status: 'INSUFFICIENT',
      answers: n,
      required,
      maxSupportedPlayers: 0,
      reason: `open set has ${n} answers; ${c.difficulty} needs at least ${required} to cover common answers`,
    };
  return { status: 'CAPACITY_OK', answers: n, required, maxSupportedPlayers: fit, reason: 'open set meets minimum' };
}

const SYNTHETIC_RE = /^(synthetic|placeholder|tbd|test)/i;

function acceptedValues(a: CategoryAnswer): string[] {
  return [a.canonical, ...a.synonyms, ...a.aliases, ...a.variants];
}

/**
 * Validates one category: structure, answer-id uniqueness, alias collisions (two answers resolving to the same key),
 * accepted/confusable/banned overlaps, input limits, capacity and the publication gate.
 */
export function validateCategory(raw: unknown, policy: CapacityPolicy) {
  const issues: CategoryIssue[] = [];
  const parsed = CategoryZ.safeParse(raw);
  const label = (raw as { id?: string })?.id ?? '?';
  if (!parsed.success) {
    issues.push({
      category: label,
      level: 'error',
      message: parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; '),
    });
    return { category: null, issues, capacity: null };
  }
  const c = parsed.data;
  const err = (message: string) => issues.push({ category: c.id, level: 'error', message });
  const warn = (message: string) => issues.push({ category: c.id, level: 'warning', message });
  if (!PROFILES[c.profile]) {
    err(`unknown matcher profile ${c.profile}`);
    return { category: c, issues, capacity: null };
  }

  // answer ids
  const ids = new Set<string>();
  for (const a of c.answers) {
    if (!a.id.startsWith(`${c.id}.`)) err(`answer id ${a.id} must start with ${c.id}.`);
    if (ids.has(a.id)) err(`duplicate answer id ${a.id}`);
    ids.add(a.id);
  }

  // accepted keys → answer id; alias collision detection
  const owner = new Map<string, string>();
  for (const a of c.answers) {
    const own = new Set<string>();
    for (const v of acceptedValues(a)) {
      const rej = validateInput(v);
      if (rej) err(`${a.id}: value "${v}" is not valid player input (${rej})`);
      const k = categoryKey(v, c.profile);
      if (!k) {
        err(`${a.id}: value "${v}" is empty after normalisation`);
        continue;
      }
      const prev = owner.get(k);
      if (prev && prev !== a.id) err(`alias collision: "${v}" resolves to both ${prev} and ${a.id}`);
      else if (own.has(k) && v !== a.canonical) warn(`${a.id}: "${v}" repeats another value of the same answer`);
      owner.set(k, a.id);
      own.add(k);
    }
  }
  const rejectedKeys = new Map<string, string>();
  for (const [kind, list] of [
    ['confusable', c.confusables],
    ['banned', c.banned],
  ] as const) {
    for (const r of list) {
      const k = categoryKey(r.value, c.profile);
      if (!k) {
        err(`${kind} "${r.value}" is empty after normalisation`);
        continue;
      }
      const acc = owner.get(k);
      if (acc) err(`${kind} "${r.value}" collides with accepted answer ${acc}`);
      const prev = rejectedKeys.get(k);
      if (prev && prev !== kind) err(`"${r.value}" is listed as both ${prev} and ${kind}`);
      rejectedKeys.set(k, kind);
    }
  }

  // capacity
  const capacity = capacityOf(c, policy);
  if (capacity.status === 'INSUFFICIENT') warn(`capacity: ${capacity.reason}`);

  // provenance and publication gate
  const synthetic = c.isTestData || c.origin === 'PLACEHOLDER' || SYNTHETIC_RE.test(c.license) || /^test-/.test(c.id);
  const live = c.publishStatus === 'PUBLISHED' || c.enabled;
  const approved = c.review.status === 'APPROVED';
  if (approved && (!c.review.reviewer || !c.review.reviewedAt))
    err('review.status APPROVED needs reviewer and reviewedAt');
  if (c.origin !== 'HUMAN' && approved)
    err(`${c.origin} categories cannot be APPROVED; a human must take over the list and set origin HUMAN`);
  if (c.origin === 'AI_DRAFT' && (c.review.reviewer || c.review.reviewedAt))
    err('AI_DRAFT categories must not carry a reviewer or review date');
  if (synthetic && live) err('test, synthetic or placeholder categories can never be published or enabled');
  if (live && !approved) err('only APPROVED categories can be published or enabled');
  if (live && capacity.status === 'INSUFFICIENT')
    err('a category with insufficient capacity must stay DRAFT and disabled');
  if (c.enabled && c.publishStatus !== 'PUBLISHED') err('enabled requires publishStatus PUBLISHED');
  if (c.volatile && !c.closedSet) warn('volatile open set: schedule periodic re-review');
  if (c.origin !== 'HUMAN' && !approved) warn(`${c.origin}: needs human review before publication`);
  return { category: c, issues, capacity };
}

/** Validates a whole bank: per-category checks plus duplicate category ids. */
export function validateCategoryBank(raw: unknown[], policy: CapacityPolicy) {
  const results = raw.map((r) => validateCategory(r, policy));
  const issues = results.flatMap((r) => r.issues);
  const seen = new Set<string>();
  for (const r of results) {
    if (!r.category) continue;
    if (seen.has(r.category.id))
      issues.push({ category: r.category.id, level: 'error', message: 'duplicate category id' });
    seen.add(r.category.id);
  }
  return {
    results,
    issues,
    errors: issues.filter((i) => i.level === 'error').length,
  };
}

/** sha256 over a stable JSON serialisation (sorted object keys). */
export function contentHash(v: unknown): string {
  const stable = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(stable);
    if (x && typeof x === 'object')
      return Object.fromEntries(
        Object.keys(x as Record<string, unknown>)
          .sort()
          .map((k) => [k, stable((x as Record<string, unknown>)[k])]),
      );
    return x;
  };
  return createHash('sha256')
    .update(JSON.stringify(stable(v)))
    .digest('hex');
}

// ── Reference judge ─────────────────────────────────────────────────────────────────────────────────────────────

export interface CategoryIndex {
  categoryId: string;
  version: number;
  profile: string;
  accepted: Map<string, { answerId: string; canonical: string }>;
  rejected: Map<string, { kind: 'CONFUSABLE' | 'BANNED'; reason: string }>;
}

/** Builds the server-side lookup for one pinned category version. Never send this to clients. */
export function buildCategoryIndex(c: Category): CategoryIndex {
  const accepted = new Map<string, { answerId: string; canonical: string }>();
  for (const a of c.answers)
    for (const v of acceptedValues(a))
      accepted.set(categoryKey(v, c.profile), { answerId: a.id, canonical: a.canonical });
  const rejected = new Map<string, { kind: 'CONFUSABLE' | 'BANNED'; reason: string }>();
  for (const r of c.confusables)
    rejected.set(categoryKey(r.value, c.profile), { kind: 'CONFUSABLE', reason: r.reason });
  for (const r of c.banned) rejected.set(categoryKey(r.value, c.profile), { kind: 'BANNED', reason: r.reason });
  return { categoryId: c.id, version: c.version, profile: c.profile, accepted, rejected };
}

export type CategoryJudgement =
  | { result: 'ACCEPTED'; answerId: string; canonical: string }
  | { result: 'DUPLICATE'; answerId: string; canonical: string }
  | { result: 'NOT_SUBMITTED'; reason: string }
  | { result: 'BANNED' }
  | { result: 'CONFUSABLE' }
  | { result: 'NOT_IN_CATEGORY' };

/**
 * Deterministic judging: normalised exact match only (no fuzzy, no live AI). `used` holds the answer ids already
 * accepted in this game. A rejected submission does not consume the turn or reset the deadline; that is the
 * caller's job. BANNED never echoes the value back to other players.
 */
export function judgeCategoryAnswer(index: CategoryIndex, raw: string, used: ReadonlySet<string>): CategoryJudgement {
  const bad = validateInput(raw);
  if (bad) return { result: 'NOT_SUBMITTED', reason: bad };
  const k = categoryKey(raw, index.profile);
  if (!k) return { result: 'NOT_SUBMITTED', reason: 'EMPTY' };
  const hit = index.accepted.get(k);
  if (hit) return used.has(hit.answerId) ? { result: 'DUPLICATE', ...hit } : { result: 'ACCEPTED', ...hit };
  const rej = index.rejected.get(k);
  if (rej) return { result: rej.kind };
  return { result: 'NOT_IN_CATEGORY' };
}

/** Import bundle for the CMS or DB loader: categories plus their capacity and a content hash per version. */
export function buildBundle(categories: Category[], policy: CapacityPolicy, generatedAt: string) {
  const items = categories.map((c) => ({
    id: c.id,
    version: c.version,
    contentHash: contentHash(c),
    capacity: capacityOf(c, policy),
    category: c,
  }));
  return {
    schemaVersion: 1 as const,
    generatedAt,
    policy,
    bankHash: contentHash(items.map((i) => i.contentHash)),
    items,
  };
}
