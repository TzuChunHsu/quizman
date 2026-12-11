/**
 * Server-side judging (plan §02.3 答案判定). Consumer of config.text (limits + allowed profiles).
 * Answer keys are loaded from immutable content rows; never cached in clients, logs or analytics.
 */
import type { AnySql } from '@ka/db';
import { judgeText, validateInput, type AnswerKind } from '@ka/game-engine';
import { ApiError, type AnswerSubmission, type GameConfig } from '@ka/shared';
import { variantContent } from './variant-cache';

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
  const v = await variantContent(sql, variantId);
  return {
    variantId,
    answerMode: v.answerMode,
    correctOptionId: v.options.find((o) => o.correct)?.id ?? null,
    optionIds: v.options.map((o) => o.id),
    canonical: v.canonical,
    aliases: [...v.aliases],
    negatives: [...v.negatives],
    profile: v.profile,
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
