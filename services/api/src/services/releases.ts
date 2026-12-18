/**
 * Signed content/config publishing (plan §06 發布, §07.3, T01-07, T02A-04, T02A-09, T02A-V14-01).
 * Directus (draft → review → approve) builds an immutable manifest and signs it. Here we:
 *   verify signature (route) → validate manifest hash → dedupe by release_id (same hash = ACK, different = reject)
 *   → enforce seq monotonicity (old manifests cannot overwrite) → validate config, answers, options, media,
 *   pool gates → insert immutable rows in ONE transaction → optional CAS switch of the active pointer.
 * Failure leaves the previous release active. Rollback = CAS back to an already VERIFIED release.
 */
import { z } from 'zod';
import type { Sql, TxSql } from '@ka/db';
import { minPoolPerTier, validateAnswerKey, type AnswerMode, type Difficulty } from '@ka/game-engine';
import {
  AchievementDefZ,
  ANNOUNCEMENT_ACTIONS,
  ANNOUNCEMENT_ACTIONS_0060,
  ANNOUNCEMENT_AUDIENCES,
  announcementLinkAllowed,
  catalogProblems,
  MissionCatalogZ,
  MAX_ACHIEVEMENTS,
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_PLATFORMS,
  APP_VERSION_RE,
  ApiError,
  canonicalJson,
  compareAppVersions,
  LAUNCH_HOME_THEMES,
  resolveConfig,
  sha256,
  ThemeManifestZ,
  type GameConfig,
} from '@ka/shared';
import { clearConfigCache } from './config-provider';
import { iapProviderErrors } from './iap-provider';
import { announcementTargetingAvailable, cosmeticAssetsAvailable, operationsReadyAvailable } from './schema-caps';
import { resetCatalogCache } from './catalogs';
import {
  assertCosmeticSchema,
  CosmeticAssetVersionZ,
  cosmeticManifestProblems,
  cosmeticStoreReview,
  insertCosmeticVersions,
  type CosmeticPreview,
} from './cosmetic-release';
import type { MediaStore } from '../deps';

const uuid = z.string().uuid();
const OptionZ = z.strictObject({
  id: z.string().regex(/^[a-z0-9]{1,16}$/),
  text: z.string().min(1).max(120),
  correct: z.boolean(),
});
const TextKeyZ = z.strictObject({
  canonical: z.string().min(1).max(64),
  aliases: z.array(z.string().min(1).max(64)).max(30),
  negatives: z.array(z.string().min(1).max(64)).max(50),
  /** Omitted → the release ruleset's text.defaultProfile (KI-CFG-09). Stored resolved, so judging never guesses. */
  profile: z.string().optional(),
  categoryLabel: z.string().max(20).optional(),
  lengthHint: z
    .strictObject({
      kind: z.enum(['none', 'range', 'exact']),
      min: z.number().int().min(1).optional(),
      max: z.number().int().max(64).optional(),
    })
    .optional(),
});
const VariantZ = z.strictObject({
  variantId: uuid,
  promptVersionId: uuid,
  answerMode: z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']),
  difficulty: z.enum(['EASY', 'NORMAL', 'HARD']),
  rankedEligible: z.boolean(),
  options: z.array(OptionZ).optional(),
  text: TextKeyZ.optional(),
});
const QuestionZ = z.strictObject({
  questionVersionId: uuid,
  questionId: uuid,
  version: z.number().int().positive(),
  factFamilyId: uuid,
  category: z.string().regex(/^[a-z_]+$/),
  locale: z.string(),
  region: z.string(),
  explanation: z.string().min(1).max(600),
  source: z.strictObject({ text: z.string().min(1).max(300), url: z.string().url().startsWith('https://').optional() }),
  license: z.string().min(1).max(100),
  verifiedAt: z.string(),
  reviewer: z.string().min(1).max(100),
  /** Time-sensitive fact: re-verified on pool.verificationDays.volatile instead of .stable (KI-CFG-06). */
  volatile: z.boolean().optional(),
  /** Who wrote it (QUESTION_IMPORT_SPEC.md origin rules); absent means HUMAN. Only HUMAN may reach players (KI-QB-01). */
  origin: z.enum(['HUMAN', 'AI_DRAFT', 'PLACEHOLDER']).optional(),
  validFrom: z.string().optional(),
  validTo: z.string().optional(),
  prompts: z
    .array(
      z.strictObject({
        promptVersionId: uuid,
        type: z.enum(['TEXT', 'IMAGE', 'IMAGE_TEXT']),
        text: z.string().max(300).optional(),
        mediaVersionId: uuid.optional(),
        instructionKey: z.string().max(60).optional(),
      }),
    )
    .min(1),
  variants: z.array(VariantZ).min(1).max(2),
});
const MediaZ = z.strictObject({
  mediaVersionId: uuid,
  objectKey: z.string().regex(/^[a-f0-9]{64}\.(webp|png|jpg)$/), // content-hash key: never reveals the answer
  sha256: z.string().length(64),
  mime: z.enum(['image/webp', 'image/png', 'image/jpeg']),
  width: z.number().int(),
  height: z.number().int(),
  bytes: z.number().int().max(2_000_000),
  alt: z.string().max(200),
  rightsRef: z.string().min(1),
});
const TopicZ = z.strictObject({
  topicId: uuid,
  slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().min(1).max(30),
  description: z.string().max(200).default(''),
  category: z.string(),
  sort: z.number().int().default(0),
  /** Omitted → the modes the release ruleset enables in topic.enabledAnswerModesDefault (KI-CFG-01). */
  answerModes: z
    .array(z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']))
    .min(1)
    .optional(),
  tags: z.array(z.string()).default([]),
  visibleFrom: z.string().optional(),
  visibleTo: z.string().optional(),
  variantIds: z.array(uuid),
  /** 16:9 cover (topic detail) and a small list thumbnail; both must be media of this manifest. */
  coverMediaVersionId: uuid.optional(),
  coverThumbMediaVersionId: uuid.optional(),
  /** 1 = first in the 推薦 row; omitted = not featured. */
  featuredRank: z.number().int().min(1).max(20).optional(),
  /**
   * Play counts are public unless false; pass rates stay in the back office unless true. Optional without a schema
   * default on purpose: the manifest hash is taken over the parsed manifest, so a default would change the hash of
   * every manifest that omits the field (all of them before 2026-12-11).
   */
  showPlayCount: z.boolean().optional(),
  showPassRate: z.boolean().optional(),
});
export const ACQUISITION_CHANNELS = [
  'SHOP',
  'ACHIEVEMENT',
  'MISSION',
  'EVENT',
  'REDEEM',
  'MAIL',
  'STARTER_PACK',
  'LEVEL',
  'REFERRAL',
] as const;
const ShopItemZ = z.strictObject({
  itemId: z.string().regex(/^[a-z0-9_-]{1,64}$/),
  type: z.enum([
    'avatar',
    'frame',
    'nameplate',
    'profile_background',
    'battle_background',
    'vs_banner',
    'answer_effect',
    'victory_animation',
    'emote_pack',
    'title',
    'bundle',
    'home_theme',
  ]),
  name: z.string().min(1).max(40),
  description: z.string().max(200).default(''),
  rarity: z.enum(['common', 'rare', 'epic', 'legendary', 'limited']),
  currency: z.enum(['coins', 'gems']).optional(),
  price: z.number().int().positive().max(100_000).optional(),
  priceVersion: z.number().int().positive().default(1),
  assetId: z.string().regex(/^[a-z0-9_-]+$/),
  sort: z.number().int().default(0),
  availableFrom: z.string().optional(),
  availableTo: z.string().optional(),
  isDefault: z.boolean().default(false),
  bundleItems: z.array(z.string()).default([]),
  themeManifest: ThemeManifestZ.optional(),
  // ASSET-05: optional without a default, so manifests without cosmetic art keep their hash
  assetVersionId: uuid.optional(),
  // operations-ready (migration 0060): optional without defaults, so older manifests keep their hash
  /** obtainable only from achievements, missions, events, codes or mail; never sold, carries no price */
  unlockOnly: z.boolean().optional(),
  /** where players can get it, shown on the item page */
  acquisition: z.array(z.enum(ACQUISITION_CHANNELS)).min(1).max(9).optional(),
  /** shop section; ROTATION items enter the daily featured pool */
  shopSection: z.enum(['PERMANENT', 'ROTATION', 'EVENT', 'BUNDLE']).optional(),
  /** weight in the daily featured pool (1–100) */
  rotationWeight: z.number().int().min(1).max(100).optional(),
});
const SkuZ = z.strictObject({
  platform: z.enum(['app_store', 'play_store']),
  productId: z.string().min(1).max(100),
  gems: z.number().int().positive(),
  visible: z.boolean().default(true),
});

export const ManifestZ = z.strictObject({
  releaseId: z.string().regex(/^[A-Za-z0-9._-]{3,64}$/),
  seq: z.number().int().positive(),
  schemaVersion: z.literal(1),
  createdAt: z.string(),
  approvedBy: z.array(z.string()).min(1),
  config: z.record(z.string(), z.unknown()),
  media: z.array(MediaZ).default([]),
  questions: z.array(QuestionZ),
  topics: z.array(TopicZ),
  shopItems: z.array(ShopItemZ).default([]),
  // ASSET-05: immutable cosmetic asset versions; optional without a default (old manifest hashes unchanged)
  cosmeticAssets: z.array(CosmeticAssetVersionZ).optional(),
  storeSkus: z.array(SkuZ).default([]),
  announcements: z
    .array(
      z.strictObject({
        announcementId: uuid,
        title: z.string().max(60),
        body: z.string().max(1000),
        startsAt: z.string().optional(),
        endsAt: z.string().optional(),
        linkUrl: z.string().url().startsWith('https://').optional(),
        // V2 fields (migration 0049). Optional without defaults, so V1 manifests keep their hash.
        category: z.enum(ANNOUNCEMENT_CATEGORIES).optional(),
        priority: z.number().int().min(0).max(100).optional(),
        pinned: z.boolean().optional(),
        urgent: z.boolean().optional(),
        audience: z.enum(ANNOUNCEMENT_AUDIENCES).optional(),
        platforms: z.array(z.enum(ANNOUNCEMENT_PLATFORMS)).min(1).max(2).optional(),
        minAppVersion: z.string().regex(APP_VERSION_RE).optional(),
        maxAppVersion: z.string().regex(APP_VERSION_RE).optional(),
        actionScreen: z.enum(ANNOUNCEMENT_ACTIONS).optional(),
        mediaVersionId: uuid.optional(),
        // operations-ready (migration 0060): home banner and the once-per-player login popup
        homeBanner: z.boolean().optional(),
        popup: z.boolean().optional(),
      }),
    )
    .default([]),
  officialOffers: z
    .array(
      z.strictObject({
        offerId: z.string(),
        platform: z.enum(['app_store', 'play_store']),
        productId: z.string(),
        displayName: z.string().max(60),
        startsAt: z.string().optional(),
        endsAt: z.string().optional(),
      }),
    )
    .default([]),
  tutorialVariantIds: z.array(uuid).max(10).default([]),
  // operations-ready (migration 0060): CMS-managed achievement and mission catalogs. Optional without defaults: a
  // release without them keeps the built-in achievements and has no missions.
  achievements: z.array(AchievementDefZ).max(MAX_ACHIEVEMENTS).optional(),
  missions: MissionCatalogZ.optional(),
});
export type Manifest = z.infer<typeof ManifestZ>;

type RankedCandidate = { familyId: string; questionId: string; difficulty: Difficulty; category: string };

/** Most questions one ranked match can ask of a weight: largest remainder gives floor or floor + 1. */
const perMatchMax = (count: number, weight: number, total: number) => Math.ceil((count * weight) / total);

/**
 * Categories and difficulties with fewer distinct fact families than one ranked match may ask of them. The planner
 * picks one question per family and fills these quotas exactly, so any entry here makes ranked planning fail.
 */
export function rankedQuotaShortfalls(eligible: RankedCandidate[], config: GameConfig, mode: AnswerMode): string[] {
  const count = (mode === 'MULTIPLE_CHOICE' ? config.pvp.mc : config.pvp.text).questionCount;
  const out: string[] = [];
  const families = (keep: (v: RankedCandidate) => boolean) =>
    new Set(eligible.filter(keep).map((v) => v.familyId)).size;
  const cw = config.ranked.categoryWeights;
  const cTotal = Object.values(cw).reduce((a, b) => a + b, 0);
  for (const [c, w] of Object.entries(cw)) {
    if (w <= 0) continue;
    const need = perMatchMax(count, w, cTotal);
    const have = families((v) => v.category === c);
    if (have < need) out.push(`category ${c}: ${have} fact families < ${need} one match may need`);
  }
  const dw = config.ranked.difficultyWeights;
  const dTotal = dw.EASY + dw.NORMAL + dw.HARD;
  for (const d of ['EASY', 'NORMAL', 'HARD'] as const) {
    if (dw[d] <= 0) continue;
    const need = perMatchMax(count, dw[d], dTotal);
    const have = families((v) => v.difficulty === d);
    if (have < need) out.push(`difficulty ${d}: ${have} fact families < ${need} one match may need`);
  }
  return out;
}

/**
 * Categories and difficulties with fewer questions than their weighted share of `minUniquePerMode`. Matches can still
 * be planned, but players in that slice see repeats sooner. Reported as warnings only; the queue rule is unchanged.
 */
export function rankedMixWarnings(eligible: RankedCandidate[], config: GameConfig, needR: number): string[] {
  const out: string[] = [];
  const questions = (keep: (v: RankedCandidate) => boolean) =>
    new Set(eligible.filter(keep).map((v) => v.questionId)).size;
  const cw = config.ranked.categoryWeights;
  const cTotal = Object.values(cw).reduce((a, b) => a + b, 0);
  for (const [c, w] of Object.entries(cw)) {
    if (w <= 0) continue;
    const share = Math.ceil((needR * w) / cTotal);
    const have = questions((v) => v.category === c);
    if (have < share) out.push(`category ${c}: ${have} eligible < ${share} weighted share (repeats sooner)`);
  }
  const dw = config.ranked.difficultyWeights;
  const dTotal = dw.EASY + dw.NORMAL + dw.HARD;
  for (const d of ['EASY', 'NORMAL', 'HARD'] as const) {
    if (dw[d] <= 0) continue;
    const share = Math.ceil((needR * dw[d]) / dTotal);
    const have = questions((v) => v.difficulty === d);
    if (have < share) out.push(`difficulty ${d}: ${have} eligible < ${share} weighted share (repeats sooner)`);
  }
  return out;
}

export interface ValidationReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  configHash: string;
  manifestHash: string;
  pool: {
    topicId: string;
    answerMode: AnswerMode;
    difficulty: Difficulty;
    families: number;
    need: number;
    ok: boolean;
  }[];
  rankedReady: Record<AnswerMode, { unique: number; need: number; ok: boolean; short?: string[] }>;
  config: GameConfig | null;
  /** release preview for cosmetic art (ASSET-11); set by the database review, null when the release has none */
  cosmetics?: CosmeticPreview | null;
}

export async function manifestHash(m: unknown): Promise<string> {
  return sha256(canonicalJson(m));
}

/** Pure validation (dry-run). Pool gates: enforce → error; warn (non-production only) → warning. */
const PLACEHOLDER_LICENCE = /^\s*(synthetic|placeholder|tbd)\b/i;
const PLACEHOLDER_REVIEWER = /^\s*(synthetic|placeholder)\b/i;

/** Markers used by the synthetic generator and the CSV placeholder rows; see QUESTION_IMPORT_SPEC.md. */
export function isPlaceholderContent(q: {
  license: string;
  reviewer: string;
  explanation: string;
  prompts: { text?: string | null }[];
}): boolean {
  return (
    PLACEHOLDER_LICENCE.test(q.license) ||
    PLACEHOLDER_REVIEWER.test(q.reviewer) ||
    [q.explanation, ...q.prompts.map((p) => p.text ?? '')].some((t) => t.includes('PLACEHOLDER'))
  );
}

/**
 * Topic cover rules (NEW-TOPIC-01): the cover is a 16:9 picture between 640 and 2048 px wide; the thumbnail is the
 * same picture made small (16:9, 240–800 px wide) so a phone list stays light. Both must be media of the manifest,
 * which already requires an approved rights record. A thumbnail without a cover is refused (the app would have
 * nothing to show on the detail page).
 */
export function coverProblems(
  t: Pick<Manifest['topics'][number], 'coverMediaVersionId' | 'coverThumbMediaVersionId'>,
  media: Manifest['media'],
): string[] {
  const out: string[] = [];
  const check = (id: string | undefined, label: string, minW: number, maxW: number) => {
    if (!id) return;
    const md = media.find((x) => x.mediaVersionId === id);
    if (!md) return void out.push(`${label} ${id} is not in this release's media`);
    const ratio = md.width / md.height;
    if (ratio < 1.7 || ratio > 1.85) out.push(`${label} must be 16:9 (got ${md.width}×${md.height})`);
    if (md.width < minW || md.width > maxW) out.push(`${label} must be ${minW}–${maxW} px wide (got ${md.width})`);
  };
  check(t.coverMediaVersionId, 'cover', 640, 2048);
  check(t.coverThumbMediaVersionId, 'cover thumbnail', 240, 800);
  if (t.coverThumbMediaVersionId && !t.coverMediaVersionId) out.push('cover thumbnail without a cover');
  return out;
}

type ManifestAnnouncement = Manifest['announcements'][number];
const OPS_ANNOUNCEMENT_FIELDS = ['homeBanner', 'popup'] as const;
const V2_ANNOUNCEMENT_FIELDS = [
  'category',
  'priority',
  'pinned',
  'urgent',
  'audience',
  'platforms',
  'minAppVersion',
  'maxAppVersion',
  'actionScreen',
  'mediaVersionId',
] as const satisfies readonly (keyof ManifestAnnouncement)[];

/** True when a notice uses anything beyond V1 (which needs migration 0049 to be stored). */
export function usesAnnouncementV2(a: ManifestAnnouncement): boolean {
  return V2_ANNOUNCEMENT_FIELDS.some((k) => a[k] !== undefined);
}

/** Rules the database also enforces (0049), checked first so the CMS gets a readable reason instead of a SQL error. */
export function announcementProblems(m: Pick<Manifest, 'announcements' | 'media'>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const a of m.announcements) {
    const at = `announcement ${a.announcementId}`;
    if (seen.has(a.announcementId)) out.push(`${at}: listed twice`);
    seen.add(a.announcementId);
    const starts = a.startsAt ? Date.parse(a.startsAt) : null;
    const ends = a.endsAt ? Date.parse(a.endsAt) : null;
    if (starts !== null && Number.isNaN(starts)) out.push(`${at}: startsAt is not a date`);
    if (ends !== null && Number.isNaN(ends)) out.push(`${at}: endsAt is not a date`);
    if (starts !== null && ends !== null && !(starts < ends)) out.push(`${at}: endsAt must be after startsAt`);
    if (a.urgent && ends === null) out.push(`${at}: an urgent notice needs an end time`);
    if (a.linkUrl && a.actionScreen) out.push(`${at}: choose either an external link or an in-app screen`);
    if (a.minAppVersion && a.maxAppVersion && compareAppVersions(a.minAppVersion, a.maxAppVersion) > 0)
      out.push(`${at}: minAppVersion is above maxAppVersion`);
    if (a.platforms && new Set(a.platforms).size !== a.platforms.length) out.push(`${at}: platform listed twice`);
    if (a.linkUrl && !announcementLinkAllowed(a.linkUrl))
      out.push(`${at}: external links may only point to the studio site, the app stores or their help pages`);
    if (a.popup && ends === null) out.push(`${at}: a login popup needs an end time`);
    if (a.mediaVersionId) {
      const md = m.media.find((x) => x.mediaVersionId === a.mediaVersionId);
      if (!md) out.push(`${at}: picture ${a.mediaVersionId} is not in this release's media`);
      else if (md.width < 320 || md.width > 2048) out.push(`${at}: picture must be 320–2048 px wide (got ${md.width})`);
    }
  }
  return out;
}

/** How a home theme is obtained, for economy.home_theme_manifests (an unlock-only theme names its first channel). */
function themeChannel(s: { isDefault: boolean; currency?: string; unlockOnly?: boolean; acquisition?: string[] }) {
  if (s.isDefault) return 'FREE_DEFAULT';
  if (s.unlockOnly) return s.acquisition?.[0] ?? 'ACHIEVEMENT';
  return s.currency!.toUpperCase();
}

/** The CMS achievement and mission catalogs (operations-ready §1, §3), checked against this release's items. */
export function catalogManifestProblems(
  m: Pick<Manifest, 'achievements' | 'missions' | 'shopItems'>,
  itemIds?: Set<string>,
) {
  const ids = itemIds ?? new Set(m.shopItems.map((s) => s.itemId));
  const out: string[] = [];
  if (m.achievements) for (const p of catalogProblems(m.achievements, { itemIds: ids })) out.push(`achievements: ${p}`);
  if (m.missions) {
    const seen = new Set<string>();
    for (const x of m.missions) {
      if (seen.has(x.missionId)) out.push(`missions: ${x.missionId} listed twice`);
      seen.add(x.missionId);
      for (const item of x.reward.items ?? [])
        if (!ids.has(item)) out.push(`missions: ${x.missionId} rewards ${item}, which is not in this release`);
    }
  }
  return out;
}

export async function validateManifest(
  m: Manifest,
  poolGate: 'enforce' | 'warn',
  now = Date.now(),
): Promise<ValidationReport> {
  const errors: string[] = [];
  const warnings: string[] = [];
  let config: GameConfig | null = null;
  try {
    config = resolveConfig(m.config as never);
    errors.push(...iapProviderErrors(config));
    const policy = config.rewards.classicV2;
    if (policy) {
      const pool = m.topics.find((t) => t.topicId === policy.topicId);
      if (!pool || pool.slug !== 'classic-general' || !pool.variantIds.length)
        errors.push('Classic requires a reviewed classic-general pool');
      if (config.classic.questionsPerLevel !== 5 || config.classic.checkpoint.everyLevels !== 3)
        errors.push('Classic V2 requires five questions and three levels per chest');
      const drops = policy.items.map((i) => m.shopItems.find((s) => s.itemId === i.id));
      for (const item of drops)
        if (
          !item ||
          item.availableFrom ||
          item.availableTo ||
          item.isDefault ||
          item.type === 'bundle' ||
          !(item.currency === 'coins' || (item.unlockOnly && item.acquisition?.includes('LEVEL')))
        )
          errors.push('Invalid classic drop item');
      for (const [i, r] of ['common', 'rare', 'epic'].entries())
        if (policy.tiers.some((t) => t.rates[i]) && !drops.some((d) => d?.rarity === r))
          errors.push('Missing classic drop pool: ' + r);
    }
  } catch (e) {
    errors.push(`config: ${(e as Error).message}`);
  }
  const mediaIds = new Set(m.media.map((x) => x.mediaVersionId));
  const variantInfo = new Map<
    string,
    {
      familyId: string;
      questionId: string;
      mode: AnswerMode;
      difficulty: Difficulty;
      ranked: boolean;
      category: string;
    }
  >();
  const seenQuestions = new Set<string>();
  const seenChildren = new Set<string>();
  for (const q of m.questions) {
    // one version per question per release, and child ids are unique across the whole manifest (KI-REV-01)
    if (seenQuestions.has(q.questionId)) errors.push(`question ${q.questionId}: more than one version in this release`);
    seenQuestions.add(q.questionId);
    for (const id of [...q.prompts.map((p) => p.promptVersionId), ...q.variants.map((v) => v.variantId)]) {
      if (seenChildren.has(id)) errors.push(`question ${q.questionId}: child id ${id} used twice in this release`);
      seenChildren.add(id);
    }
    const prompts = new Map(q.prompts.map((p) => [p.promptVersionId, p]));
    for (const p of q.prompts) {
      if (p.type !== 'TEXT' && (!p.mediaVersionId || !mediaIds.has(p.mediaVersionId)))
        errors.push(`question ${q.questionId}: prompt ${p.promptVersionId} media missing`);
      if (p.type !== 'IMAGE' && !p.text)
        errors.push(`question ${q.questionId}: prompt ${p.promptVersionId} text missing`);
    }
    // Placeholder/synthetic content is for local development only (QUESTION_IMPORT_SPEC.md § Publication gate).
    // The pool gate is always 'enforce' in staging and production, so such a release can never go live there.
    if (config) {
      // already past its verification age at build time: published, but not served until it is re-reviewed
      const maxDays = q.volatile ? config.pool.verificationDays.volatile : config.pool.verificationDays.stable;
      const ageDays = (Date.parse(m.createdAt) - Date.parse(q.verifiedAt)) / 86_400_000;
      if (ageDays >= maxDays)
        warnings.push(
          `question ${q.questionId}: verified ${Math.floor(ageDays)} days ago (limit ${maxDays}); not served until re-reviewed`,
        );
    }
    if (q.origin && q.origin !== 'HUMAN') {
      const msg = `question ${q.questionId}: origin ${q.origin} (not written and checked by an editor)`;
      if (q.variants.some((v) => v.rankedEligible)) errors.push(`${msg} can never be ranked-eligible`);
      if (poolGate === 'enforce') errors.push(`${msg} cannot be published`);
      else warnings.push(`${msg}; development only`);
    }
    if (isPlaceholderContent(q)) {
      const msg = `question ${q.questionId}: placeholder or synthetic content (licence/reviewer/text marker)`;
      if (poolGate === 'enforce') errors.push(`${msg} cannot be published`);
      else warnings.push(`${msg}; development only`);
    }
    const modes = new Set<string>();
    for (const v of q.variants) {
      if (!prompts.has(v.promptVersionId)) errors.push(`variant ${v.variantId}: unknown prompt`);
      if (modes.has(v.answerMode)) errors.push(`question ${q.questionId}: duplicate ${v.answerMode} variant`);
      modes.add(v.answerMode);
      if (v.answerMode === 'MULTIPLE_CHOICE') {
        const opts = v.options ?? [];
        if (opts.length !== 4) errors.push(`variant ${v.variantId}: MC needs exactly 4 options`);
        if (opts.filter((o) => o.correct).length !== 1)
          errors.push(`variant ${v.variantId}: MC needs exactly 1 correct option`);
        if (new Set(opts.map((o) => o.text.trim())).size !== opts.length)
          errors.push(`variant ${v.variantId}: duplicate option texts`);
        if (new Set(opts.map((o) => o.id)).size !== opts.length)
          errors.push(`variant ${v.variantId}: duplicate option ids`);
        if (v.text) errors.push(`variant ${v.variantId}: MC must not carry text keys`);
      } else {
        if (!v.text) errors.push(`variant ${v.variantId}: TEXT_ENTRY needs a reviewed answer key`);
        else {
          const profile = effectiveProfile(v.text, config);
          if (!profile) errors.push(`variant ${v.variantId}: no profile and no valid ruleset default`);
          else if (config && !config.text.allowedProfiles.includes(profile))
            errors.push(`variant ${v.variantId}: profile ${profile} not allowed`);
          else {
            for (const issue of validateAnswerKey({
              canonical: v.text.canonical,
              aliases: v.text.aliases,
              negatives: v.text.negatives,
              profileId: profile,
            })) {
              errors.push(`variant ${v.variantId}: ${issue.code} (${issue.value})`);
            }
          }
          // hints must not leak the answer
          if (v.text.categoryLabel && v.text.categoryLabel.includes(v.text.canonical))
            errors.push(`variant ${v.variantId}: category label leaks the answer`);
        }
        if (v.options) errors.push(`variant ${v.variantId}: TEXT_ENTRY must not carry options`);
      }
      // media metadata must not leak the answer
      const p = prompts.get(v.promptVersionId);
      const media = p?.mediaVersionId ? m.media.find((x) => x.mediaVersionId === p.mediaVersionId) : undefined;
      const answers =
        v.answerMode === 'TEXT_ENTRY' && v.text
          ? [v.text.canonical, ...v.text.aliases]
          : (v.options ?? []).filter((o) => o.correct).map((o) => o.text);
      if (media && answers.some((a) => a.length >= 2 && media.alt.includes(a)))
        errors.push(`variant ${v.variantId}: media alt text leaks the answer`);
      variantInfo.set(v.variantId, {
        familyId: q.factFamilyId,
        questionId: q.questionId,
        mode: v.answerMode,
        difficulty: v.difficulty,
        ranked: v.rankedEligible,
        category: q.category,
      });
    }
  }
  // pool gates per enabled topic × answer mode × difficulty
  const pool: ValidationReport['pool'] = [];
  const need = config
    ? minPoolPerTier(config.topic.questionCount, config.pool.minPerTierFloor, config.pool.minPerTierFactor)
    : 60;
  for (const t of m.topics) {
    for (const vId of t.variantIds) if (!variantInfo.has(vId)) errors.push(`topic ${t.slug}: unknown variant ${vId}`);
    for (const e of coverProblems(t, m.media)) errors.push(`topic ${t.slug}: ${e}`);
    const modes = topicAnswerModes(t, config);
    if (modes.length === 0) errors.push(`topic ${t.slug}: no answer modes and the ruleset default enables none`);
    for (const mode of modes) {
      for (const d of ['EASY', 'NORMAL', 'HARD'] as const) {
        const fams = new Set(
          t.variantIds
            .map((id) => variantInfo.get(id))
            .filter((x) => x && x.mode === mode && x.difficulty === d)
            .map((x) => x!.familyId),
        );
        const ok = fams.size >= need;
        if (!ok && poolGate === 'enforce' && t.topicId === config?.rewards.classicV2?.topicId)
          errors.push('Undersized classic pool: ' + mode + '/' + d);
        pool.push({ topicId: t.topicId, answerMode: mode, difficulty: d, families: fams.size, need, ok });
        // a short tier never blocks the whole release: in enforce mode that topic's answer mode is simply not opened
        if (!ok)
          warnings.push(
            `topic ${t.slug} ${mode}/${d}: ${fams.size} fact families < ${need}${poolGate === 'enforce' ? ' — mode not opened' : ' (dev: kept open)'}`,
          );
      }
    }
  }
  const rankedReady = {} as ValidationReport['rankedReady'];
  for (const mode of ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const) {
    const eligible = [...variantInfo.values()].filter((v) => v.mode === mode && v.ranked);
    const uniq = new Set(eligible.map((v) => v.questionId));
    const needR = config?.ranked.minUniquePerMode ?? 600;
    // The ranked planner fills each category and difficulty to its exact quota (KI-REV-07), so a release that is short
    // of one can open the queue and then fail every match. `short` lists what one match could need and not get.
    const short = config ? rankedQuotaShortfalls(eligible, config, mode) : [];
    rankedReady[mode] = { unique: uniq.size, need: needR, ok: uniq.size >= needR && short.length === 0, short };
    if (uniq.size < needR)
      warnings.push(`ranked ${mode}: ${uniq.size} eligible < ${needR} — queue stays closed for this mode`);
    for (const x of short) warnings.push(`ranked ${mode}: ${x} — queue stays closed for this mode`);
    if (config) for (const x of rankedMixWarnings(eligible, config, needR)) warnings.push(`ranked ${mode}: ${x}`);
  }
  const releaseItemIds = new Set(m.shopItems.map((s) => s.itemId));
  for (const s of m.shopItems) {
    if (s.unlockOnly) {
      if (s.isDefault) errors.push(`shop ${s.itemId}: an unlock-only item cannot also be a default item`);
      if (s.price || s.currency)
        errors.push(`shop ${s.itemId}: unlock-only items are never sold, so they carry no price`);
      if (s.acquisition?.includes('SHOP')) errors.push(`shop ${s.itemId}: unlock-only items are not sold in the shop`);
      if (s.shopSection) errors.push(`shop ${s.itemId}: unlock-only items have no shop section`);
    } else if (!s.isDefault && (!s.price || !s.currency)) errors.push(`shop ${s.itemId}: price/currency required`);
    if (s.acquisition && new Set(s.acquisition).size !== s.acquisition.length)
      errors.push(`shop ${s.itemId}: acquisition channel listed twice`);
    if (s.rotationWeight !== undefined && s.shopSection !== 'ROTATION')
      warnings.push(`shop ${s.itemId}: rotation weight is ignored outside the ROTATION section`);
    if (s.isDefault && s.price) errors.push(`shop ${s.itemId}: default items are free`);
    const theme = s.themeManifest;
    if (s.type === 'home_theme') {
      if (!theme || s.assetId !== `${theme.theme_id}-v${theme.version}`)
        errors.push(`shop ${s.itemId}: versioned theme manifest required`);
      if (theme && LAUNCH_HOME_THEMES.some((t) => t.channel === 'FREE_DEFAULT' && t.themeId === theme.theme_id))
        errors.push(`shop ${s.itemId}: reserved built-in theme`);
      if (
        theme &&
        (Object.keys(theme.asset_hashes).length ||
          Object.keys(theme.asset_sizes).length ||
          Object.values(theme.asset_references).some((v) => (Array.isArray(v) ? v.length > 0 : v !== null)) ||
          Object.keys(theme.animation_references).length ||
          Object.keys(theme.audio_references).length)
      )
        errors.push(`shop ${s.itemId}: only declarative color themes are supported by this client`);
    } else if (theme) errors.push(`shop ${s.itemId}: theme manifest requires home_theme type`);
    if (
      s.type === 'bundle' &&
      s.bundleItems.some((id) => m.shopItems.some((item) => item.itemId === id && item.type === 'home_theme'))
    )
      errors.push(`shop ${s.itemId}: home themes must be purchased separately`);
  }
  const cosmetic = cosmeticManifestProblems(m, config, now);
  errors.push(...cosmetic.errors);
  warnings.push(...cosmetic.warnings);
  for (const id of m.tutorialVariantIds) if (!variantInfo.has(id)) errors.push(`tutorial variant ${id} unknown`);
  for (const problem of announcementProblems(m)) errors.push(problem);
  for (const problem of catalogManifestProblems(m, releaseItemIds)) errors.push(problem);
  const { configHash } = { configHash: config ? await sha256(canonicalJson(config)) : '' };
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    configHash,
    manifestHash: await manifestHash(m),
    pool,
    rankedReady,
    config,
  };
}

/**
 * Hash of everything that defines a question version's content. Review dates, reviewer, the volatile flag and
 * validity windows are excluded: they are per-release facts (release_variants) so a re-review does not need a new version.
 */
export async function questionContentHash(
  q: Manifest['questions'][number],
  config?: Pick<GameConfig, 'text'> | null,
): Promise<string> {
  const { verifiedAt: _v, reviewer: _r, validFrom: _f, validTo: _t, volatile: _vo, origin: _o, ...content } = q;
  // hash the profile that will actually judge answers, so "omitted" and "explicit default" are the same content and a
  // ruleset that changes text.defaultProfile cannot silently re-judge an already published version
  const resolved = {
    ...content,
    variants: content.variants.map((v) =>
      v.text ? { ...v, text: { ...v.text, profile: effectiveProfile(v.text, config ?? null) } } : v,
    ),
  };
  return sha256(canonicalJson(resolved));
}

/** A topic's answer modes: its own list, else the modes the ruleset enables by default. */
export function topicAnswerModes(
  t: { answerModes?: AnswerMode[] | undefined },
  config: Pick<GameConfig, 'topic'> | null,
): AnswerMode[] {
  if (t.answerModes) return t.answerModes;
  if (!config) return [];
  return (['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const).filter((m) => config.topic.enabledAnswerModesDefault[m]);
}

/** The normalization profile a text variant is judged with: its own, else the ruleset's text.defaultProfile. */
export function effectiveProfile(
  text: { profile?: string | undefined },
  config: Pick<GameConfig, 'text'> | null,
): string | undefined {
  return text.profile ?? config?.text.defaultProfile;
}

// Keep bind counts and individual request sizes bounded, including large topic memberships.
const PUBLICATION_BATCH_QUESTIONS = 250;
const PUBLICATION_BATCH_ROWS = 1_000;

type PublishedQuestionVersion = {
  question_version_id: string;
  question_id: string;
  version: number;
  fact_family_id: string;
  content_hash: string | null;
};

type Question = Manifest['questions'][number];
type NewVersion = { q: Question; hash: string };

async function verifyPublishedQuestionVersion(
  tx: TxSql,
  q: Question,
  contentHash: string,
  existing: PublishedQuestionVersion,
) {
  const conflict = () =>
    new ApiError('CONFLICT', `question version ${q.questionVersionId} already published with different content`, {
      questionId: q.questionId,
      hint: 'an edited question needs a new questionVersionId (the CMS derives it from the content)',
    });
  if (
    existing.question_id !== q.questionId ||
    existing.version !== q.version ||
    existing.fact_family_id !== q.factFamilyId
  )
    throw conflict();
  if (existing.content_hash === null) {
    // Published before hashes were stored. Match all child IDs before setting the immutable hash.
    const promptIds = q.prompts.map((p) => p.promptVersionId);
    const variantIds = q.variants.map((v) => v.variantId);
    const [c] = await tx<{ prompts: number; variants: number }[]>`
      SELECT (SELECT count(*)::int FROM content.prompt_versions WHERE question_version_id = ${q.questionVersionId} AND prompt_version_id = ANY(${promptIds}::uuid[])) AS prompts,
             (SELECT count(*)::int FROM content.answer_variants WHERE question_version_id = ${q.questionVersionId} AND variant_id = ANY(${variantIds}::uuid[])) AS variants`;
    if (c!.prompts !== promptIds.length || c!.variants !== variantIds.length) throw conflict();
    await tx`UPDATE content.question_versions SET content_hash = ${contentHash} WHERE question_version_id = ${q.questionVersionId}`;
  } else if (existing.content_hash !== contentHash) throw conflict();
}

async function insertRows(
  tx: TxSql,
  table:
    | 'question_versions'
    | 'prompt_versions'
    | 'answer_variants'
    | 'variant_options'
    | 'answer_aliases'
    | 'answer_negatives',
  rows: Record<string, string | number | boolean | null>[],
) {
  for (let offset = 0; offset < rows.length; offset += PUBLICATION_BATCH_ROWS) {
    await tx`INSERT INTO ${tx(`content.${table}`)} ${tx(rows.slice(offset, offset + PUBLICATION_BATCH_ROWS))}`;
  }
}

async function insertNewVersions(tx: TxSql, versions: NewVersion[], config: GameConfig) {
  if (!versions.length) return;
  const childOwners = new Map<string, Question>();
  const promptIds: string[] = [];
  const variantIds: string[] = [];
  for (const { q } of versions) {
    for (const p of q.prompts) promptIds.push(p.promptVersionId);
    for (const v of q.variants) variantIds.push(v.variantId);
    for (const id of [...q.prompts.map((p) => p.promptVersionId), ...q.variants.map((v) => v.variantId)]) {
      if (childOwners.has(id.toLowerCase()))
        throw new ApiError('CONFLICT', `question version ${q.questionVersionId} reuses child id ${id}`, {
          questionId: q.questionId,
        });
      childOwners.set(id.toLowerCase(), q);
    }
  }
  const childCount = Math.max(promptIds.length, variantIds.length);
  for (let offset = 0; offset < childCount; offset += PUBLICATION_BATCH_ROWS) {
    const prompts = promptIds.slice(offset, offset + PUBLICATION_BATCH_ROWS);
    const variants = variantIds.slice(offset, offset + PUBLICATION_BATCH_ROWS);
    const [reused] = await tx<{ id: string }[]>`
      SELECT prompt_version_id::text AS id FROM content.prompt_versions WHERE prompt_version_id = ANY(${prompts}::uuid[])
      UNION ALL
      SELECT variant_id::text FROM content.answer_variants WHERE variant_id = ANY(${variants}::uuid[])
      LIMIT 1`;
    if (reused) {
      const q = childOwners.get(reused.id)!;
      throw new ApiError('CONFLICT', `question version ${q.questionVersionId} reuses published child id ${reused.id}`, {
        questionId: q.questionId,
      });
    }
  }

  await insertRows(
    tx,
    'question_versions',
    versions.map(({ q, hash }) => ({
      question_version_id: q.questionVersionId,
      question_id: q.questionId,
      version: q.version,
      fact_family_id: q.factFamilyId,
      primary_category: q.category,
      locale: q.locale,
      region: q.region,
      explanation: q.explanation,
      source_text: q.source.text,
      source_url: q.source.url ?? null,
      license: q.license,
      valid_from: q.validFrom ?? null,
      valid_to: q.validTo ?? null,
      verified_at: q.verifiedAt,
      reviewer: q.reviewer,
      content_hash: hash,
    })),
  );
  await insertRows(
    tx,
    'prompt_versions',
    versions.flatMap(({ q }) =>
      q.prompts.map((p) => ({
        prompt_version_id: p.promptVersionId,
        question_version_id: q.questionVersionId,
        prompt_type: p.type,
        prompt_text: p.text ?? null,
        media_version_id: p.mediaVersionId ?? null,
        instruction_key: p.instructionKey ?? null,
      })),
    ),
  );
  const variants = versions.flatMap(({ q }) => q.variants.map((v) => ({ questionVersionId: q.questionVersionId, v })));
  await insertRows(
    tx,
    'answer_variants',
    variants.map(({ questionVersionId, v }) => ({
      variant_id: v.variantId,
      question_version_id: questionVersionId,
      prompt_version_id: v.promptVersionId,
      answer_mode: v.answerMode,
      difficulty: v.difficulty,
      ranked_eligible: v.rankedEligible,
      canonical_answer: v.text?.canonical ?? null,
      normalization_profile: v.text ? effectiveProfile(v.text, config)! : null,
      category_label: v.text?.categoryLabel ?? null,
      length_hint_kind: v.text?.lengthHint?.kind ?? null,
      length_min: v.text?.lengthHint?.min ?? null,
      length_max: v.text?.lengthHint?.max ?? null,
    })),
  );
  await insertRows(
    tx,
    'variant_options',
    variants.flatMap(({ v }) =>
      (v.options ?? []).map((o) => ({
        variant_id: v.variantId,
        option_id: o.id,
        text: o.text,
        is_correct: o.correct,
      })),
    ),
  );
  await insertRows(
    tx,
    'answer_aliases',
    variants.flatMap(({ v }) =>
      (v.text?.aliases ?? []).map((value) => ({
        variant_id: v.variantId,
        value,
      })),
    ),
  );
  await insertRows(
    tx,
    'answer_negatives',
    variants.flatMap(({ v }) =>
      (v.text?.negatives ?? []).map((value) => ({
        variant_id: v.variantId,
        value,
      })),
    ),
  );
}

function variantMembership(q: Manifest['questions'][number]) {
  const promptType = new Map(q.prompts.map((p) => [p.promptVersionId, p.type]));
  return q.variants.map((v) => ({
    variant_id: v.variantId,
    question_id: q.questionId,
    fact_family_id: q.factFamilyId,
    answer_mode: v.answerMode,
    difficulty: v.difficulty,
    category: q.category,
    prompt_type: promptType.get(v.promptVersionId)!,
    ranked_eligible: v.rankedEligible,
    locale: q.locale,
    region: q.region,
    valid_from: q.validFrom ?? null,
    valid_to: q.validTo ?? null,
    verified_at: q.verifiedAt,
    volatile: q.volatile ?? false,
  }));
}

function publishedTopics(m: Manifest, report: ValidationReport, poolGate: 'enforce' | 'warn') {
  const failing = new Set(report.pool.filter((row) => !row.ok).map((row) => `${row.topicId}:${row.answerMode}`));
  return m.topics.flatMap((topic) => {
    const modes = topicAnswerModes(topic, report.config!).filter(
      (mode) => poolGate === 'warn' || !failing.has(`${topic.topicId}:${mode}`),
    );
    return modes.length ? [{ topic, modes }] : [];
  });
}

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Hash the actual bank projection, in bounded chunks independent of input ordering and release metadata. */
async function bankHash(m: Manifest, topics: ReturnType<typeof publishedTopics>) {
  const questionChunks: string[] = [];
  const questions = [...m.questions].sort((a, b) => compareIds(a.questionVersionId, b.questionVersionId));
  for (let offset = 0; offset < questions.length; offset += PUBLICATION_BATCH_QUESTIONS) {
    const projection = questions.slice(offset, offset + PUBLICATION_BATCH_QUESTIONS).map((q) => ({
      version: q.questionVersionId,
      variants: variantMembership(q).sort((a, b) => compareIds(a.variant_id, b.variant_id)),
    }));
    questionChunks.push(await sha256(canonicalJson(projection)));
  }

  const topicHashes: string[] = [];
  for (const { topic } of [...topics].sort((a, b) => compareIds(a.topic.topicId, b.topic.topicId))) {
    const chunks: string[] = [];
    const ids = [...new Set(topic.variantIds)].sort(compareIds);
    for (let offset = 0; offset < ids.length; offset += PUBLICATION_BATCH_ROWS) {
      chunks.push(await sha256(canonicalJson(ids.slice(offset, offset + PUBLICATION_BATCH_ROWS))));
    }
    topicHashes.push(await sha256(canonicalJson({ id: topic.topicId, chunks })));
  }
  return sha256(canonicalJson({ format: 'quizman-question-bank-v1', questionChunks, topicHashes }));
}

async function insertManifest(
  tx: TxSql,
  m: Manifest,
  report: ValidationReport,
  poolGate: 'enforce' | 'warn',
  reuseContentBanks: boolean,
) {
  const config = report.config!;
  const topics = publishedTopics(m, report, poolGate);
  let hash: string | undefined;
  let owner: string | undefined;
  if (reuseContentBanks) {
    const [schema] = await tx<{ ready: boolean }[]>`SELECT to_regclass('content.question_banks') IS NOT NULL AS ready`;
    if (schema?.ready) {
      hash = await bankHash(m, topics);
      const [bank] = await tx<{ owner_release_id: string }[]>`
        SELECT owner_release_id FROM content.question_banks WHERE bank_hash = ${hash}`;
      owner = bank?.owner_release_id;
    }
  }

  const summary = {
    pool: report.pool,
    rankedReady: report.rankedReady,
    warnings: report.warnings,
    tutorialVariantIds: m.tutorialVariantIds,
    approvedBy: m.approvedBy,
    ...(owner ? { bankMembershipReleaseId: owner } : {}),
  };
  await tx`
    INSERT INTO content.releases (release_id, seq, manifest_hash, schema_version, status, config, config_hash, summary, verified_at
      ${owner ? tx`, bank_owner_release_id` : tx``})
    VALUES (${m.releaseId}, ${m.seq}, ${report.manifestHash}, ${m.schemaVersion}, 'VERIFIED', ${tx.json(config as never)}, ${report.configHash},
      ${tx.json(summary as never)}, now() ${owner ? tx`, ${owner}` : tx``})`;
  for (const md of m.media) {
    await tx`INSERT INTO content.media_versions (media_version_id, object_key, sha256, mime, width, height, bytes, alt, rights_ref, review_status)
             VALUES (${md.mediaVersionId}, ${md.objectKey}, ${md.sha256}, ${md.mime}, ${md.width}, ${md.height}, ${md.bytes}, ${md.alt}, ${md.rightsRef}, 'APPROVED')
             ON CONFLICT (media_version_id) DO NOTHING`;
  }
  for (let offset = 0; offset < m.questions.length; offset += PUBLICATION_BATCH_QUESTIONS) {
    const batch = m.questions.slice(offset, offset + PUBLICATION_BATCH_QUESTIONS);
    const ids = batch.map((q) => q.questionVersionId);
    const published = await tx<PublishedQuestionVersion[]>`
      SELECT question_version_id, question_id, version, fact_family_id, content_hash
      FROM content.question_versions
      WHERE question_version_id = ANY(${ids}::uuid[])`;
    const existingById = new Map(published.map((q) => [q.question_version_id, q]));
    const newVersions: NewVersion[] = [];
    const seen = new Set<string>();
    for (const q of batch) {
      const id = q.questionVersionId.toLowerCase();
      if (seen.has(id)) throw new ApiError('CONFLICT', `question version ${q.questionVersionId} is repeated`);
      seen.add(id);
      const contentHash = await questionContentHash(q, config);
      const existing = existingById.get(id);
      if (existing) await verifyPublishedQuestionVersion(tx, q, contentHash, existing);
      else newVersions.push({ q, hash: contentHash });
    }
    await insertNewVersions(tx, newVersions, config);
    if (!owner) {
      const rows = batch.flatMap((q) => variantMembership(q).map((row) => ({ release_id: m.releaseId, ...row })));
      await tx`INSERT INTO content.release_variants ${tx(rows)}`;
    }
  }
  for (const { topic: t, modes } of topics) {
    await tx`INSERT INTO content.release_topics (release_id, topic_id, slug, name, description, category, sort, visible_from, visible_to, answer_modes, tags,
                                                 cover_media_id, cover_thumb_media_id, featured_rank, show_play_count, show_pass_rate)
             VALUES (${m.releaseId}, ${t.topicId}, ${t.slug}, ${t.name}, ${t.description}, ${t.category}, ${t.sort}, ${t.visibleFrom ?? null}, ${t.visibleTo ?? null}, ${modes}, ${t.tags},
                     ${t.coverMediaVersionId ?? null}, ${t.coverThumbMediaVersionId ?? null}, ${t.featuredRank ?? null}, ${t.showPlayCount ?? true}, ${t.showPassRate ?? false})`;
    if (owner) continue;
    const ids = [...new Set(t.variantIds)];
    for (let offset = 0; offset < ids.length; offset += PUBLICATION_BATCH_ROWS) {
      const batch = ids.slice(offset, offset + PUBLICATION_BATCH_ROWS);
      await tx`INSERT INTO content.release_topic_variants (release_id, topic_id, variant_id)
        SELECT ${m.releaseId}, ${t.topicId}, variant_id FROM unnest(${batch}::uuid[]) AS v(variant_id)`;
    }
  }
  if (hash && !owner) {
    await tx`INSERT INTO content.question_banks (bank_hash, owner_release_id) VALUES (${hash}, ${m.releaseId})`;
  }
  const builtInThemes = config.flags.dynamicHomeThemes
    ? LAUNCH_HOME_THEMES.filter((t) => t.channel === 'FREE_DEFAULT').map((t) =>
        ShopItemZ.parse({
          itemId: `home-theme-${t.themeId}`,
          type: 'home_theme',
          name: t.nameZhTW,
          rarity: 'common',
          assetId: `${t.themeId}-v${t.manifest.version}`,
          isDefault: true,
          themeManifest: t.manifest,
        }),
      )
    : [];
  // ASSET-05: versions first (release items reference them); the column is written only when 0056 is present
  const carriesArt = await assertCosmeticSchema(tx, m);
  if (carriesArt) await insertCosmeticVersions(tx, m);
  const cosmeticColumn = carriesArt || (await cosmeticAssetsAvailable(tx));
  const opsReady = await operationsReadyAvailable(tx);
  if (config.rewards.classicV2 && !opsReady) throw new ApiError('VALIDATION_FAILED', 'Classic V2 needs migration 0060');
  for (const s of [...m.shopItems, ...builtInThemes]) {
    if (s.themeManifest) {
      const t = s.themeManifest;
      const hash = await sha256(canonicalJson(t));
      await tx`INSERT INTO economy.home_theme_manifests
        (theme_id, version, schema_version, min_app_version, rarity, acquisition_channel, publish_status, manifest_json, manifest_sha256, published_at)
        VALUES (${t.theme_id}, ${t.version}, ${t.schema_version}, ${t.min_app_version},
          ${s.rarity === 'limited' ? 'COLLECTOR' : s.rarity.toUpperCase()}, ${themeChannel(s)},
          'PUBLISHED', ${tx.json(t)}, ${hash}, now()) ON CONFLICT (theme_id, version) DO NOTHING`;
      const [stored] = await tx<
        { manifest_sha256: string }[]
      >`SELECT manifest_sha256 FROM economy.home_theme_manifests WHERE theme_id = ${t.theme_id} AND version = ${t.version}`;
      if (stored?.manifest_sha256 !== hash)
        throw new ApiError('CONFLICT', 'theme version already exists with different content');
    }
    const ops = 'unlockOnly' in s && (s.unlockOnly || s.acquisition || s.shopSection || s.rotationWeight);
    if (ops && !opsReady)
      throw new ApiError('FEATURE_UNAVAILABLE', 'unlock-only items and shop sections need database migration 0060');
    await tx`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, description, rarity, currency, price, price_version, asset_id, sort, available_from, available_to, is_default, bundle_items
               ${cosmeticColumn ? tx`, asset_version_id` : tx``}
               ${opsReady ? tx`, unlock_only, acquisition, shop_section, rotation_weight` : tx``})
             VALUES (${m.releaseId}, ${s.itemId}, ${s.type}, ${s.name}, ${s.description}, ${s.rarity}, ${s.currency ?? null}, ${s.price ?? null}, ${s.priceVersion}, ${s.assetId}, ${s.sort},
                     ${s.availableFrom ?? null}, ${s.availableTo ?? null}, ${s.isDefault}, ${s.bundleItems}
                     ${cosmeticColumn ? tx`, ${s.assetVersionId ?? null}` : tx``}
                     ${
                       opsReady
                         ? tx`, ${'unlockOnly' in s ? (s.unlockOnly ?? false) : false}, ${('acquisition' in s ? s.acquisition : undefined) ?? []}::text[],
                              ${('shopSection' in s ? s.shopSection : null) ?? null}, ${('rotationWeight' in s ? s.rotationWeight : null) ?? null}`
                         : tx``
                     })`;
  }
  for (const k of m.storeSkus) {
    await tx`INSERT INTO content.release_store_skus (release_id, platform, product_id, gems, visible) VALUES (${m.releaseId}, ${k.platform}, ${k.productId}, ${k.gems}, ${k.visible})`;
    // historic mapping is append-only: an existing SKU may never change its gem amount (new SKU required)
    const [h] = await tx<
      { gems: number }[]
    >`SELECT gems FROM content.store_sku_history WHERE platform = ${k.platform} AND product_id = ${k.productId}`;
    if (h && h.gems !== k.gems)
      throw new ApiError('CONFLICT', `SKU ${k.productId} gem amount changed; create a new SKU`);
    if (!h)
      await tx`INSERT INTO content.store_sku_history (platform, product_id, gems, first_release) VALUES (${k.platform}, ${k.productId}, ${k.gems}, ${m.releaseId})`;
  }
  const v2 = m.announcements.length > 0 && (await announcementTargetingAvailable(tx));
  if (!v2 && m.announcements.some(usesAnnouncementV2))
    throw new ApiError('FEATURE_UNAVAILABLE', 'announcement targeting needs database migration 0049');
  const opsAnnouncements = m.announcements.some(
    (a) =>
      OPS_ANNOUNCEMENT_FIELDS.some((k) => a[k] !== undefined) ||
      ANNOUNCEMENT_ACTIONS_0060.includes(a.actionScreen as never),
  );
  if (opsAnnouncements && !opsReady)
    throw new ApiError(
      'FEATURE_UNAVAILABLE',
      'home banners, login popups and the new notice screens need database migration 0060',
    );
  for (const a of m.announcements) {
    if (v2)
      await tx`INSERT INTO content.release_announcements (release_id, announcement_id, title, body, starts_at, ends_at, link_url,
                 category, priority, pinned, urgent, audience, platforms, min_app_version, max_app_version, action_screen, media_version_id
                 ${opsReady ? tx`, home_banner, popup` : tx``})
               VALUES (${m.releaseId}, ${a.announcementId}, ${a.title}, ${a.body}, ${a.startsAt ?? null}, ${a.endsAt ?? null}, ${a.linkUrl ?? null},
                 ${a.category ?? 'NOTICE'}, ${a.priority ?? 0}, ${a.pinned ?? false}, ${a.urgent ?? false}, ${a.audience ?? 'ALL'},
                 ${a.platforms ?? null}::text[], ${a.minAppVersion ?? null}, ${a.maxAppVersion ?? null}, ${a.actionScreen ?? null}, ${a.mediaVersionId ?? null}
                 ${opsReady ? tx`, ${a.homeBanner ?? false}, ${a.popup ?? false}` : tx``})`;
    else
      await tx`INSERT INTO content.release_announcements (release_id, announcement_id, title, body, starts_at, ends_at, link_url) VALUES (${m.releaseId}, ${a.announcementId}, ${a.title}, ${a.body}, ${a.startsAt ?? null}, ${a.endsAt ?? null}, ${a.linkUrl ?? null})`;
  }
  if ((m.achievements || m.missions) && !opsReady)
    throw new ApiError('FEATURE_UNAVAILABLE', 'achievement and mission catalogs need database migration 0060');
  for (const [kind, payload] of [
    ['ACHIEVEMENTS', m.achievements],
    ['MISSIONS', m.missions],
  ] as const)
    if (payload)
      await tx`INSERT INTO content.release_catalogs (release_id, kind, payload)
               VALUES (${m.releaseId}, ${kind}, ${tx.json(payload as never)})`;
  resetCatalogCache();
  for (const o of m.officialOffers) {
    await tx`INSERT INTO content.release_official_offers (release_id, offer_id, platform, product_id, display_name, starts_at, ends_at) VALUES (${m.releaseId}, ${o.offerId}, ${o.platform}, ${o.productId}, ${o.displayName}, ${o.startsAt ?? null}, ${o.endsAt ?? null})`;
  }
}

export async function activate(
  tx: TxSql,
  releaseId: string,
  expectedActive: string | null,
  actor: string,
  reason: string,
  now: number = Date.now(),
) {
  const [r] = await tx<
    { status: string; seq: number; ranked_scoring_version: string | null }[]
  >`SELECT status, seq, config #>> '{ranked,scoringVersion}' AS ranked_scoring_version
      FROM content.releases WHERE release_id = ${releaseId}`;
  if (!r || r.status !== 'VERIFIED') throw new ApiError('INVALID_STATE', 'only VERIFIED releases can be activated');
  const [cur] = await tx<
    { release_id: string }[]
  >`SELECT release_id FROM content.active_release WHERE id = 1 FOR UPDATE`;
  if ((cur?.release_id ?? null) !== expectedActive)
    throw new ApiError('CONFLICT', 'active release changed (CAS failed)', { active: cur?.release_id ?? null });
  const [previous] = cur
    ? await tx<
        { ranked_scoring_version: string | null }[]
      >`SELECT config #>> '{ranked,scoringVersion}' AS ranked_scoring_version
        FROM content.releases WHERE release_id = ${cur.release_id}`
    : [];
  if ((previous?.ranked_scoring_version ?? null) !== r.ranked_scoring_version) {
    // Share the season rollover lock so the previous rules cannot start a new season during this switch.
    await tx`SELECT pg_advisory_xact_lock(hashtext('season.rollover'))`;
    const [running] = await tx`SELECT season_id FROM game.seasons
      WHERE status = 'ACTIVE' AND ends_at > ${new Date(now)}`;
    if (running) throw new ApiError('CONFLICT', 'ranked scoring version may change only between seasons');
  }
  if (cur)
    await tx`UPDATE content.active_release SET release_id = ${releaseId}, seq = ${r.seq}, updated_at = ${new Date(now)}, updated_by = ${actor} WHERE id = 1`;
  else
    await tx`INSERT INTO content.active_release (id, release_id, seq, updated_by) VALUES (1, ${releaseId}, ${r.seq}, ${actor})`;
  // the activation time is when the release's rules start to apply (credit regeneration reads it, KI-REV-08)
  await tx`INSERT INTO content.active_release_history (from_release, to_release, reason, actor, created_at) VALUES (${cur?.release_id ?? null}, ${releaseId}, ${reason}, ${actor}, ${new Date(now)})`;
  await tx`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail) VALUES (${actor}, 'publisher', 'release.activate', ${releaseId}, ${tx.json({ from: cur?.release_id ?? null, reason } as never)})`;
  clearConfigCache();
}

export async function publish(
  sql: Sql,
  raw: unknown,
  opts: {
    poolGate: 'enforce' | 'warn';
    reuseContentBanks?: boolean;
    activate?: { expectedActive: string | null };
    actor: string;
    now?: number;
    /** cosmetic bucket for the file check (ASSET-05); `requireCosmeticFiles` makes a missing file an error */
    cosmeticStore?: MediaStore | null;
    requireCosmeticFiles?: boolean;
  },
) {
  const parsed = ManifestZ.safeParse((raw as { manifest?: unknown })?.manifest);
  if (!parsed.success)
    throw new ApiError('VALIDATION_FAILED', 'manifest schema invalid', {
      issues: parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.')}: ${i.message}`),
    });
  const m = parsed.data;
  const claimedHash = (raw as { manifestHash?: string }).manifestHash;
  const hash = await manifestHash(m);
  if (claimedHash !== hash) throw new ApiError('VALIDATION_FAILED', 'manifest hash mismatch');
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('content.publish'))`;
    const [prior] = await tx<
      { manifest_hash: string; status: string }[]
    >`SELECT manifest_hash, status FROM content.releases WHERE release_id = ${m.releaseId}`;
    if (prior) {
      if (prior.manifest_hash !== hash)
        throw new ApiError('CONFLICT', 'release id already used with a different manifest');
      if (opts.activate) {
        const [cur] = await tx<{ release_id: string }[]>`SELECT release_id FROM content.active_release WHERE id = 1`;
        if (cur?.release_id !== m.releaseId)
          await activate(tx, m.releaseId, opts.activate.expectedActive, opts.actor, 'publish-retry', opts.now);
      }
      return { releaseId: m.releaseId, status: prior.status, replayed: true };
    }
    const [maxSeq] = await tx<{ seq: number | null }[]>`SELECT max(seq)::bigint AS seq FROM content.releases`;
    if (maxSeq?.seq && m.seq <= maxSeq.seq)
      throw new ApiError('CONFLICT', 'stale manifest (seq not newer than latest release)', { latestSeq: maxSeq.seq });
    const now = opts.now ?? Date.now();
    const report = await validateManifest(m, opts.poolGate, now);
    const review = await cosmeticStoreReview(tx, m, {
      config: report.config,
      now,
      store: opts.cosmeticStore ?? null,
      requireFiles: opts.requireCosmeticFiles === true,
    });
    report.errors.push(...review.errors);
    report.warnings.push(...review.warnings);
    report.ok = report.errors.length === 0;
    if (!report.ok) {
      throw new ApiError('VALIDATION_FAILED', 'release rejected', { errors: report.errors.slice(0, 50) });
    }
    await insertManifest(tx, m, report, opts.poolGate, opts.reuseContentBanks === true);
    await tx`INSERT INTO ops.release_publish_log (release_id, outcome, detail) VALUES (${m.releaseId}, 'VERIFIED', ${tx.json({ warnings: report.warnings } as never)})`;
    if (opts.activate) await activate(tx, m.releaseId, opts.activate.expectedActive, opts.actor, 'publish', opts.now);
    return {
      releaseId: m.releaseId,
      status: 'VERIFIED',
      replayed: false,
      warnings: report.warnings,
      rankedReady: report.rankedReady,
      configHash: report.configHash,
    };
  });
}
