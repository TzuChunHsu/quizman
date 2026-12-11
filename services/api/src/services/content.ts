/** Release-pinned config and public question DTOs (no answers before reveal). */
import type { AnySql } from '@ka/db';
import {
  ApiError,
  canonicalJson,
  hmacHex,
  sha256,
  validateStoredConfig,
  type GameConfig,
  type PublicQuestion,
} from '@ka/shared';

const releaseConfigCache = new Map<string, GameConfig>();

/** Rules for an in-progress run/match come from ITS release, never the current global config. */
export async function releaseConfig(sql: AnySql, releaseId: string): Promise<GameConfig> {
  const hit = releaseConfigCache.get(releaseId);
  if (hit) return hit;
  const [r] = await sql<{ config: unknown }[]>`SELECT config FROM content.releases WHERE release_id = ${releaseId}`;
  if (!r) throw new ApiError('NOT_FOUND', 'release not found');
  const cfg = validateStoredConfig(r.config);
  releaseConfigCache.set(releaseId, cfg);
  return cfg;
}

export async function rulesetId(kind: 'classic' | 'topic', answerMode: string, cfg: GameConfig): Promise<string> {
  const subset =
    kind === 'classic'
      ? {
          q: cfg.classic.questionsPerLevel,
          lives: cfg.classic.initialLives,
          cap: cfg.classic.lifeCap,
          s: cfg.classic.scorePerLevel,
          c: cfg.classic.comboTiers,
          st: cfg.classic.stages,
          rv: cfg.classic.revive.restoredLives,
          max: cfg.classic.maxLevel,
        }
      : { n: cfg.topic.questionCount, t: cfg.topic.timeMs, p: cfg.topic.starThresholdsPct };
  return `${kind}:${answerMode}:${(await sha256(canonicalJson(subset))).slice(0, 12)}`;
}

export interface MediaSigner {
  baseUrl: string;
  secret: string;
  ttlMs: number;
}

export async function signedMediaUrl(m: MediaSigner, objectKey: string, now: number): Promise<string> {
  const exp = now + m.ttlMs;
  const sig = await hmacHex(m.secret, `${objectKey}.${exp}`);
  return `${m.baseUrl}/v1/media/${encodeURIComponent(objectKey)}?exp=${exp}&sig=${sig}`;
}

export async function publicQuestion(
  sql: AnySql,
  cfg: GameConfig,
  plan: {
    variant_id: string;
    question_id: string;
    question_index: number;
    option_order: string[] | null;
    opened_at: Date;
    deadline_at: Date;
    limit_ms: number;
  },
  media: MediaSigner | null,
  now: number,
): Promise<PublicQuestion> {
  const [v] = await sql<
    {
      answer_mode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
      prompt_type: 'TEXT' | 'IMAGE' | 'IMAGE_TEXT';
      prompt_text: string | null;
      instruction_key: string | null;
      category_label: string | null;
      length_hint_kind: 'none' | 'range' | 'exact' | null;
      length_min: number | null;
      length_max: number | null;
      object_key: string | null;
      width: number | null;
      height: number | null;
      alt: string | null;
      media_version_id: string | null;
    }[]
  >`
    SELECT av.answer_mode, pv.prompt_type, pv.prompt_text, pv.instruction_key, av.category_label, av.length_hint_kind, av.length_min, av.length_max,
           mv.object_key, mv.width, mv.height, mv.alt, mv.media_version_id
    FROM content.answer_variants av
    JOIN content.prompt_versions pv ON pv.prompt_version_id = av.prompt_version_id
    LEFT JOIN content.media_versions mv ON mv.media_version_id = pv.media_version_id
    WHERE av.variant_id = ${plan.variant_id}`;
  if (!v) throw new ApiError('NOT_FOUND', 'variant not found');
  const base = {
    questionId: plan.question_id,
    variantId: plan.variant_id,
    questionIndex: plan.question_index,
    promptType: v.prompt_type,
    ...(v.prompt_text ? { promptText: v.prompt_text } : {}),
    ...(v.instruction_key ? { instructionKey: v.instruction_key } : {}),
    ...(v.object_key && media
      ? {
          media: {
            url: await signedMediaUrl(media, v.object_key, now),
            width: v.width!,
            height: v.height!,
            alt: v.alt ?? '',
            mediaVersion: v.media_version_id!,
          },
        }
      : {}),
    opensAt: plan.opened_at.toISOString(),
    deadlineAt: plan.deadline_at.toISOString(),
    limitMs: plan.limit_ms,
  };
  if (v.answer_mode === 'MULTIPLE_CHOICE') {
    const opts = await sql<
      { option_id: string; text: string }[]
    >`SELECT option_id, text FROM content.variant_options WHERE variant_id = ${plan.variant_id}`;
    const byId = new Map(opts.map((o) => [o.option_id, o.text]));
    return {
      ...base,
      answerMode: 'MULTIPLE_CHOICE',
      options: (plan.option_order ?? []).map((id) => ({ id, text: byId.get(id)! })),
    };
  }
  return {
    ...base,
    answerMode: 'TEXT_ENTRY',
    ...(cfg.text.hints.categoryLabel && v.category_label ? { categoryLabel: v.category_label } : {}),
    ...(cfg.text.hints.lengthHint && v.length_hint_kind && v.length_hint_kind !== 'none'
      ? {
          lengthHint: {
            kind: v.length_hint_kind,
            ...(v.length_min !== null ? { min: v.length_min } : {}),
            ...(v.length_max !== null ? { max: v.length_max } : {}),
          },
        }
      : {}),
  };
}

/** Reveal payload: official answer, explanation and source — only after the answer locked or timed out. */
export async function revealFor(sql: AnySql, variantId: string) {
  const [r] = await sql<
    {
      answer_mode: string;
      canonical_answer: string | null;
      explanation: string;
      source_text: string;
      source_url: string | null;
    }[]
  >`
    SELECT av.answer_mode, av.canonical_answer, qv.explanation, qv.source_text, qv.source_url
    FROM content.answer_variants av JOIN content.question_versions qv ON qv.question_version_id = av.question_version_id
    WHERE av.variant_id = ${variantId}`;
  const [opt] = await sql<
    { option_id: string }[]
  >`SELECT option_id FROM content.variant_options WHERE variant_id = ${variantId} AND is_correct`;
  return {
    correctOptionId: opt?.option_id ?? null,
    officialAnswer: r?.canonical_answer ?? null,
    explanation: r?.explanation ?? '',
    source: { text: r?.source_text ?? '', url: r?.source_url ?? null },
  };
}
