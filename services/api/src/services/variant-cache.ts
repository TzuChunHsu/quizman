/**
 * Immutable variant content, read in one query and kept per isolate (docs/DATABASE_SCALABILITY_AUDIT.md F-SOLO-02).
 *
 * content.answer_variants, prompt_versions, question_versions, variant_options, answer_aliases, answer_negatives and
 * media_versions are append-only: database triggers reject UPDATE and DELETE (migrations 0002, 0009). A variant id
 * therefore always names the same prompt, options, answer key and explanation, and a cached copy cannot go stale.
 * Before this, one solo question read them in up to nine separate statements.
 *
 * The cache lives in Worker memory only. It holds answer keys, so nothing from it is ever returned to a client
 * except through publicQuestion() (no answer fields) or revealFor() (after the answer locked) in content.ts.
 * Emergency takedowns (content.revoked_questions) act on planning, which never reads this cache.
 */
import type { AnySql } from '@ka/db';
import { ApiError } from '@ka/shared';

export interface VariantContent {
  variantId: string;
  answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  promptType: 'TEXT' | 'IMAGE' | 'IMAGE_TEXT';
  promptText: string | null;
  instructionKey: string | null;
  categoryLabel: string | null;
  lengthHintKind: 'none' | 'range' | 'exact' | null;
  lengthMin: number | null;
  lengthMax: number | null;
  media: { objectKey: string; width: number; height: number; alt: string | null; mediaVersionId: string } | null;
  /** sorted by option id */
  options: { id: string; text: string; correct: boolean }[];
  canonical: string | null;
  profile: string | null;
  aliases: string[];
  negatives: string[];
  explanation: string;
  sourceText: string;
  sourceUrl: string | null;
}

/** At most this many variants per isolate (about 1–2 KB each), least recently used evicted first. */
export const VARIANT_CACHE_MAX = 5000;
const cache = new Map<string, VariantContent>();

export function clearVariantCache() {
  cache.clear();
  runHints.clear();
}

function remember(v: VariantContent) {
  cache.delete(v.variantId);
  cache.set(v.variantId, v);
  while (cache.size > VARIANT_CACHE_MAX) cache.delete(cache.keys().next().value!);
}

interface Row {
  variant_id: string;
  answer_mode: VariantContent['answerMode'];
  canonical_answer: string | null;
  normalization_profile: string | null;
  category_label: string | null;
  length_hint_kind: VariantContent['lengthHintKind'];
  length_min: number | null;
  length_max: number | null;
  prompt_type: VariantContent['promptType'];
  prompt_text: string | null;
  instruction_key: string | null;
  object_key: string | null;
  width: number | null;
  height: number | null;
  alt: string | null;
  media_version_id: string | null;
  explanation: string;
  source_text: string;
  source_url: string | null;
  options: { id: string; text: string; correct: boolean }[];
  aliases: string[];
  negatives: string[];
}

/** The select list and joins for one or more variants; append a WHERE on av.variant_id. */
export const VARIANT_SELECT = (sql: AnySql) => sql`
    SELECT av.variant_id, av.answer_mode, av.canonical_answer, av.normalization_profile, av.category_label,
           av.length_hint_kind, av.length_min, av.length_max,
           pv.prompt_type, pv.prompt_text, pv.instruction_key,
           mv.object_key, mv.width, mv.height, mv.alt, mv.media_version_id,
           qv.explanation, qv.source_text, qv.source_url,
           COALESCE((SELECT json_agg(json_build_object('id', o.option_id, 'text', o.text, 'correct', o.is_correct) ORDER BY o.option_id)
                     FROM content.variant_options o WHERE o.variant_id = av.variant_id), '[]'::json) AS options,
           COALESCE((SELECT array_agg(a.value ORDER BY a.value) FROM content.answer_aliases a WHERE a.variant_id = av.variant_id), '{}') AS aliases,
           COALESCE((SELECT array_agg(n.value ORDER BY n.value) FROM content.answer_negatives n WHERE n.variant_id = av.variant_id), '{}') AS negatives
    FROM content.answer_variants av
    JOIN content.prompt_versions pv ON pv.prompt_version_id = av.prompt_version_id
    JOIN content.question_versions qv ON qv.question_version_id = av.question_version_id
    LEFT JOIN content.media_versions mv ON mv.media_version_id = pv.media_version_id`;

export type VariantRow = Row;

export function hasVariant(variantId: string): boolean {
  return cache.has(variantId);
}

/**
 * Variant ids this isolate prefetched for a run when it planned them (insertPlan). A hot-path query sends them so the
 * database returns a planned variant's content inline only when this isolate has not cached it (another isolate
 * planned the level). Bounded like the cache; losing an entry only costs those bytes inline, never a round trip.
 */
const runHints = new Map<string, string[]>();
const RUN_HINTS_MAX = 2000;
export function rememberRunVariants(runId: string, variantIds: string[]): void {
  const prev = runHints.get(runId) ?? [];
  runHints.delete(runId);
  runHints.set(runId, [...new Set([...prev, ...variantIds])].slice(-120));
  while (runHints.size > RUN_HINTS_MAX) runHints.delete(runHints.keys().next().value!);
}
/** Cached variant ids of the run (only those still in the cache). */
export function cachedRunVariants(runId: string): string[] {
  return (runHints.get(runId) ?? []).filter((id) => cache.has(id));
}

/** Load the variants not yet cached, in one round trip. */
export async function prefetchVariants(sql: AnySql, variantIds: string[]): Promise<void> {
  const missing = [...new Set(variantIds)].filter((id) => !cache.has(id));
  if (!missing.length) return;
  const rows = await sql<Row[]>`${VARIANT_SELECT(sql)} WHERE av.variant_id = ANY(${missing}::uuid[])`;
  rows.forEach(rememberRow);
}

/** Cache one variant row as returned by VARIANT_SELECT (also used for rows that arrive inside a hot-path query). */
export function rememberRow(r: Row): void {
  remember({
    variantId: r.variant_id,
    answerMode: r.answer_mode,
    promptType: r.prompt_type,
    promptText: r.prompt_text,
    instructionKey: r.instruction_key,
    categoryLabel: r.category_label,
    lengthHintKind: r.length_hint_kind,
    lengthMin: r.length_min,
    lengthMax: r.length_max,
    media:
      r.object_key && r.media_version_id
        ? {
            objectKey: r.object_key,
            width: r.width!,
            height: r.height!,
            alt: r.alt,
            mediaVersionId: r.media_version_id,
          }
        : null,
    options: r.options,
    canonical: r.canonical_answer,
    profile: r.normalization_profile,
    aliases: r.aliases,
    negatives: r.negatives,
    explanation: r.explanation,
    sourceText: r.source_text,
    sourceUrl: r.source_url,
  });
}

export async function variantContent(sql: AnySql, variantId: string): Promise<VariantContent> {
  let v = cache.get(variantId);
  if (!v) {
    await prefetchVariants(sql, [variantId]);
    v = cache.get(variantId);
  } else remember(v);
  if (!v) throw new ApiError('NOT_FOUND', 'variant not found');
  return v;
}
