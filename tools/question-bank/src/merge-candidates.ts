/**
 * Category Survival V2: build the next private bank version from Owner-approved community answers.
 *
 * Input is the reviewed-candidate hand-off file that the Directus moderation module downloads
 * (format `quizman-cs-reviewed-candidates`, version 1) and the current human-reviewed bank JSON for one category.
 * Only candidates in state PENDING_NEXT_VERSION are considered, and every one is checked again against the input
 * bank, because the hand-off can be older than the bank in hand.
 *
 * - APPROVED adds a new answer with the next unused answer ID. IDs are append-only and never reused.
 * - MERGED adds the value to the reviewed canonical answer: Han text as a synonym, anything else as an alias.
 * - A value the bank already accepts, lists as confusable or banned, or that fails the content-safety check is skipped
 *   with a reason, never forced in.
 *
 * The result is a new immutable version (version + 1) attributed to the named human reviewer. This module writes
 * nothing and uploads nothing; feed its output to export-private-banks, then a human uploads the objects and switches
 * the approval digest. Rooms already running keep the version they pinned.
 */
import { buildCategoryIndex, categoryKey, isContentSafeAnswer, type CategoryBank } from '@ka/game-engine';
import { z } from 'zod';
import { CategoryZ, validateCategory, type CapacityPolicy, type Category } from './category-bank';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const ReviewedCandidatesFileZ = z.strictObject({
  format: z.literal('quizman-cs-reviewed-candidates'),
  version: z.literal(1),
  generatedAt: z.string().min(1).max(40),
  currentVersions: z.record(z.string(), z.number().int().min(1).nullable()),
  candidates: z
    .array(
      z.strictObject({
        candidateId: z.string().regex(UUID),
        categoryId: z.string().min(1).max(64),
        status: z.enum(['APPROVED', 'MERGED']),
        displayAnswer: z.string().min(1).max(512),
        canonicalAnswerId: z.string().min(1).max(128).nullable(),
        reviewedAt: z.string().max(40).nullable(),
        distinctMatchCount: z.number().int().min(0).nullable(),
        distinctAccountCount: z.number().int().min(0).nullable(),
        state: z.enum(['IN_CURRENT_BANK', 'PENDING_NEXT_VERSION', 'CONFLICT', 'NO_CURRENT_BANK']),
        detail: z.string().max(200).nullable(),
      }),
    )
    .max(1000),
});
export type ReviewedCandidatesFile = z.infer<typeof ReviewedCandidatesFileZ>;

export interface MergeOutcome {
  candidateId: string;
  displayAnswer: string;
  result: 'ADDED' | 'MERGED' | 'SKIPPED';
  answerId: string | null;
  reason: string | null;
}

export interface MergeResult {
  /** null when nothing was applied: no new version is needed */
  bank: Category | null;
  outcomes: MergeOutcome[];
}

const HAN = /\p{Script=Han}/u;

export function mergeApprovedCandidates(
  current: unknown,
  handoff: unknown,
  opts: { reviewer: string; reviewedAt: string; policy: CapacityPolicy },
): MergeResult {
  const reviewer = opts.reviewer.trim();
  if (!reviewer || reviewer.length > 80) throw new Error('name the human reviewer (1–80 characters)');
  if (Number.isNaN(Date.parse(opts.reviewedAt))) throw new Error('reviewedAt must be an ISO date');
  const input = validateCategory(current, opts.policy);
  if (!input.category || input.issues.some((i) => i.level === 'error'))
    throw new Error(`current bank is invalid: ${input.issues.map((i) => i.message).join('; ')}`);
  const base = input.category;
  if (base.origin !== 'HUMAN' || base.review.status !== 'APPROVED' || base.publishStatus !== 'PUBLISHED')
    throw new Error('current bank must be the human-approved, published version');
  const file = ReviewedCandidatesFileZ.parse(handoff);
  const exportedAgainst = file.currentVersions[base.id];
  if (exportedAgainst !== base.version)
    throw new Error(
      `the hand-off was made against version ${exportedAgainst ?? 'none'} of ${base.id}, but the input bank is version ${base.version}; download a fresh hand-off`,
    );

  const next: Category = structuredClone(base);
  const index = buildCategoryIndex(base as unknown as CategoryBank);
  const taken = new Map<string, string>(); // normalized key -> answer id, including values added in this run
  for (const [key, hit] of index.accepted) taken.set(key, hit.answerId);
  let seq = Math.max(0, ...next.answers.map((a) => Number(a.id.slice(base.id.length + 1))));
  const width = Math.max(4, ...next.answers.map((a) => a.id.length - base.id.length - 1));
  const outcomes: MergeOutcome[] = [];

  for (const c of file.candidates) {
    if (c.categoryId !== base.id) continue;
    const value = c.displayAnswer.normalize('NFC').trim();
    const skip = (reason: string) =>
      outcomes.push({ candidateId: c.candidateId, displayAnswer: value, result: 'SKIPPED', answerId: null, reason });
    if (c.state !== 'PENDING_NEXT_VERSION') {
      skip(`hand-off state ${c.state}${c.detail ? ` (${c.detail})` : ''}`);
      continue;
    }
    if (!isContentSafeAnswer(value) || value.length > 64) {
      skip('fails the content-safety check');
      continue;
    }
    const key = categoryKey(value, base.profile);
    if (!key) {
      skip('normalizes to an empty value');
      continue;
    }
    const owner = taken.get(key);
    if (owner) {
      skip(`already accepted as ${owner}`);
      continue;
    }
    const rejected = index.rejected.get(key);
    if (rejected) {
      skip(`listed as ${rejected.toLowerCase()}; remove it from that list in review first`);
      continue;
    }
    if (c.status === 'APPROVED') {
      seq += 1;
      const id = `${base.id}.${String(seq).padStart(width, '0')}`;
      next.answers.push({
        id,
        canonical: value,
        synonyms: [],
        aliases: [],
        variants: [],
        note: `community candidate ${c.candidateId}`,
      });
      taken.set(key, id);
      outcomes.push({ candidateId: c.candidateId, displayAnswer: value, result: 'ADDED', answerId: id, reason: null });
    } else {
      const target = next.answers.find((a) => a.id === c.canonicalAnswerId);
      if (!target) {
        skip(`merge target ${c.canonicalAnswerId ?? '(none)'} is not in this bank`);
        continue;
      }
      const list = HAN.test(value) ? target.synonyms : target.aliases;
      if (list.length >= 30) {
        skip(`${target.id} already has 30 ${HAN.test(value) ? 'synonyms' : 'aliases'}`);
        continue;
      }
      list.push(value);
      taken.set(key, target.id);
      outcomes.push({
        candidateId: c.candidateId,
        displayAnswer: value,
        result: 'MERGED',
        answerId: target.id,
        reason: null,
      });
    }
  }

  if (!outcomes.some((o) => o.result !== 'SKIPPED')) return { bank: null, outcomes };
  next.version = base.version + 1;
  next.review = { status: 'APPROVED', reviewer, reviewedAt: opts.reviewedAt };
  const checked = validateCategory(next, opts.policy);
  if (!checked.category || checked.issues.some((i) => i.level === 'error'))
    throw new Error(`next version failed validation: ${checked.issues.map((i) => i.message).join('; ')}`);
  buildCategoryIndex(checked.category as unknown as CategoryBank); // throws on any judge collision
  return { bank: CategoryZ.parse(checked.category), outcomes };
}
