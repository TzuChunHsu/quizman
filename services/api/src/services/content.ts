/** Release-pinned config and public question DTOs (no answers before reveal). */
import type { AnySql } from '@ka/db';
import {
  ApiError,
  canonicalJson,
  hmacHex,
  sha256,
  validateConfig,
  type GameConfig,
  type PublicQuestion,
} from '@ka/shared';
import { readableReleaseConfig } from './config-provider';
import { variantContent } from './variant-cache';

const releaseConfigCache = new Map<string, GameConfig>();

/** Rules for an in-progress run/match come from ITS release, never the current global config. */
/** Release ids whose config this isolate has parsed (sent by hot-path reads so the config is returned only on a miss). */
export function cachedReleaseIds(): string[] {
  return [...releaseConfigCache.keys()];
}

/** Cache a release config that arrived inside another query. A published release's config never changes. */
export function primeReleaseConfig(releaseId: string, config: unknown): void {
  if (!releaseConfigCache.has(releaseId))
    releaseConfigCache.set(releaseId, validateConfig(readableReleaseConfig(config)));
}

export async function releaseConfig(sql: AnySql, releaseId: string): Promise<GameConfig> {
  const hit = releaseConfigCache.get(releaseId);
  if (hit) return hit;
  const [r] = await sql<{ config: unknown }[]>`SELECT config FROM content.releases WHERE release_id = ${releaseId}`;
  if (!r) throw new ApiError('NOT_FOUND', 'release not found');
  const cfg = validateConfig(readableReleaseConfig(r.config));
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
  const v = await variantContent(sql, plan.variant_id);
  const base = {
    questionId: plan.question_id,
    variantId: plan.variant_id,
    questionIndex: plan.question_index,
    promptType: v.promptType,
    ...(v.promptText ? { promptText: v.promptText } : {}),
    ...(v.instructionKey ? { instructionKey: v.instructionKey } : {}),
    ...(v.category ? { category: v.category } : {}),
    ...(v.media && media
      ? {
          media: {
            url: await signedMediaUrl(media, v.media.objectKey, now),
            width: v.media.width,
            height: v.media.height,
            alt: v.media.alt ?? '',
            mediaVersion: v.media.mediaVersionId,
          },
        }
      : {}),
    opensAt: plan.opened_at.toISOString(),
    deadlineAt: plan.deadline_at.toISOString(),
    limitMs: plan.limit_ms,
  };
  if (v.answerMode === 'MULTIPLE_CHOICE') {
    // option ids and texts only: the correct flag stays on the server
    const byId = new Map(v.options.map((o) => [o.id, o.text]));
    return {
      ...base,
      answerMode: 'MULTIPLE_CHOICE',
      options: (plan.option_order ?? []).map((id) => ({ id, text: byId.get(id)! })),
    };
  }
  return {
    ...base,
    answerMode: 'TEXT_ENTRY',
    ...(cfg.text.hints.categoryLabel && v.categoryLabel ? { categoryLabel: v.categoryLabel } : {}),
    ...(cfg.text.hints.lengthHint && v.lengthHintKind && v.lengthHintKind !== 'none'
      ? {
          lengthHint: {
            kind: v.lengthHintKind,
            ...(v.lengthMin !== null ? { min: v.lengthMin } : {}),
            ...(v.lengthMax !== null ? { max: v.lengthMax } : {}),
          },
        }
      : {}),
  };
}

/** Reveal payload: official answer, explanation and source — only after the answer locked or timed out. */
export async function revealFor(sql: AnySql, variantId: string) {
  const v = await variantContent(sql, variantId);
  return {
    correctOptionId: v.options.find((o) => o.correct)?.id ?? null,
    officialAnswer: v.canonical,
    explanation: v.explanation,
    source: { text: v.sourceText, url: v.sourceUrl },
  };
}
