/**
 * Server-side judging (plan §02.3 答案判定). Consumer of config.text (limits + allowed profiles).
 * Answer keys are loaded from immutable content rows; never cached in clients, logs or analytics.
 */
import type { AnySql } from '@ka/db';
import { judgeText, validateInput, type AnswerKind } from '@ka/game-engine';
import { ApiError, type AnswerSubmission, type GameConfig } from '@ka/shared';

export interface VariantKey {
  variantId: string;
  answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  correctOptionId: string | null;
  optionIds: string[];
  canonical: string | null;
  aliases: string[];
  negatives: string[];
  profile: string | null;
}

export async function loadVariantKey(sql: AnySql, variantId: string): Promise<VariantKey> {
  const [v] = await sql<
    {
      answer_mode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
      canonical_answer: string | null;
      normalization_profile: string | null;
    }[]
  >`
    SELECT answer_mode, canonical_answer, normalization_profile FROM content.answer_variants WHERE variant_id = ${variantId}`;
  if (!v) throw new ApiError('NOT_FOUND', 'variant not found');
  const opts = await sql<
    { option_id: string; is_correct: boolean }[]
  >`SELECT option_id, is_correct FROM content.variant_options WHERE variant_id = ${variantId}`;
  const aliases = await sql<
    { value: string }[]
  >`SELECT value FROM content.answer_aliases WHERE variant_id = ${variantId}`;
  const negatives = await sql<
    { value: string }[]
  >`SELECT value FROM content.answer_negatives WHERE variant_id = ${variantId}`;
  return {
    variantId,
    answerMode: v.answer_mode,
    correctOptionId: opts.find((o) => o.is_correct)?.option_id ?? null,
    optionIds: opts.map((o) => o.option_id),
    canonical: v.canonical_answer,
    aliases: aliases.map((a) => a.value),
    negatives: negatives.map((n) => n.value),
    profile: v.normalization_profile,
  };
}

export interface Judgement {
  kind: AnswerKind;
  correct: boolean;
  optionId: string | null;
  privateText: string | null;
  matched: string | null;
}

/**
 * Validate & judge a submission. Empty/whitespace text is "not submitted": INVALID_ANSWER_PAYLOAD,
 * the question stays open and its deadline is NOT extended (plan §02.3).
 */
export function judgeSubmission(cfg: GameConfig, key: VariantKey, sub: AnswerSubmission): Judgement {
  if (sub.answerMode !== key.answerMode)
    throw new ApiError('ANSWER_MODE_MISMATCH', 'answer mode does not match the question');
  if (sub.answerMode === 'MULTIPLE_CHOICE') {
    if (!key.optionIds.includes(sub.optionId)) throw new ApiError('INVALID_ANSWER_PAYLOAD', 'unknown option');
    return {
      kind: 'OPTION',
      correct: sub.optionId === key.correctOptionId,
      optionId: sub.optionId,
      privateText: null,
      matched: null,
    };
  }
  if (sub.action === 'PASS') return { kind: 'PASS', correct: false, optionId: null, privateText: null, matched: null };
  const raw = sub.answerText ?? '';
  const rejection = validateInput(raw, { maxScalars: cfg.text.maxScalars, maxBytes: cfg.text.maxBytes });
  if (rejection)
    throw new ApiError(
      'INVALID_ANSWER_PAYLOAD',
      rejection === 'EMPTY' ? 'answer is empty (not submitted)' : `answer rejected: ${rejection}`,
      { reason: rejection },
    );
  if (!key.canonical || !key.profile) throw new ApiError('INTERNAL', 'text key missing');
  if (!cfg.text.allowedProfiles.includes(key.profile))
    throw new ApiError('INTERNAL', 'profile not allowed by active ruleset');
  const r = judgeText(raw, {
    canonical: key.canonical,
    aliases: key.aliases,
    negatives: key.negatives,
    profileId: key.profile,
  });
  return {
    kind: 'TEXT',
    correct: r.correct,
    optionId: null,
    privateText: raw,
    matched: r.matched === null ? null : String(r.matched),
  };
}
