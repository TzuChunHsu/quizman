/**
 * Layered configuration resolve (plan §07.3):
 *   default seed < approved global < whitelisted region/locale/mode/topic override < room allowed settings.
 * Result is a complete immutable snapshot with a content hash. Player preferences never override rules.
 */
import { DEFAULT_CONFIG, GameConfigSchema, RETIRED_KEYS, type GameConfig } from './schema';

export type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** Override paths allowed for region/locale/mode/topic layers. Everything else is global-only. */
export const OVERRIDE_WHITELIST = [
  'global.modeEnabled',
  'global.answerModeAvailability',
  'topic.questionCount',
  'topic.timeMs',
  'ranked.schedule',
  'flags',
  'ui.homeCards',
] as const;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === undefined) return base;
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = deepMerge((base as Record<string, unknown>)[k], v);
  return out as T;
}

export function flattenKeys(obj: unknown, prefix = ''): string[] {
  if (!isPlainObject(obj)) return [prefix];
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) keys.push(...flattenKeys(v, prefix ? `${prefix}.${k}` : k));
  return keys;
}

export class ConfigValidationError extends Error {
  constructor(public readonly issues: { path: string; message: string }[]) {
    super(`invalid configuration: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  }
}

export function assertNoRetiredKeys(raw: unknown): void {
  const keys = flattenKeys(raw);
  const hits = keys.filter((k) => RETIRED_KEYS.some((r) => k === r || k.startsWith(`${r}.`)));
  if (hits.length)
    throw new ConfigValidationError(hits.map((h) => ({ path: h, message: 'retired key (plan §19.7) — refused' })));
}

export function validateConfig(candidate: unknown): GameConfig {
  assertNoRetiredKeys(candidate);
  const r = GameConfigSchema.safeParse(candidate);
  if (!r.success) {
    throw new ConfigValidationError(r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

/**
 * Groups added after releases were already published, and only ever read for display. A stored release that
 * predates one of them gets the default for that group when it is loaded, so publishing a new app version never
 * takes the API down on an old snapshot. Anything that touches scoring, money or eligibility must never be listed
 * here: a missing rule group still fails validation.
 */
export const ADDITIVE_DISPLAY_GROUPS = ['copy', 'auth'] as const satisfies readonly (keyof GameConfig)[];

/** Flags added after releases were already stored; a stored release without one reads it as false. */
export const FLAGS_ADDED_OFF = [
  'officialMail',
  'rewardedAds',
  'clubPass',
  'starterPack',
  'weeklySupply',
  'dailyPlays',
  'roomSharedEntry',
  'categorySurvival',
  'retentionV3',
  'csConsensus',
  'csCustomCategories',
  'csCommunityCollection',
  'csCoopMode',
  'csWordChainMode',
  'longTermExposure',
  'dynamicHomeThemes',
  'cosmeticCollections',
  'dynamicLoadingThemes',
  'retentionV5',
  'customRedeem',
  'customRedeemIos',
  'csChallenge',
  'paidRename',
  'supplyPopup',
  'shopRotation',
  'wardrobe',
  'appearancePresets',
  'hudFeedback',
  'achievementHints',
  'rankedProgress',
  'shareCard',
  'cosmeticAssets',
  'friends',
  'referrals',
  'missions',
  'achievementRewards',
  'opponentCosmetics',
  'accountCenter',
  'quizDuel',
] as const satisfies readonly (keyof GameConfig['flags'])[];

/** Rule groups added later whose feature is gated by one of {@link FLAGS_ADDED_OFF} (survival → categorySurvival). */
export const GROUPS_ADDED_BEHIND_FLAG = [
  'survival',
  'experience',
  'cosmetics',
  'social',
  'missions',
  'quizDuel',
] as const satisfies readonly (keyof GameConfig)[];

/**
 * Keys added inside existing rule groups by the 2026Q4 economy rework. A release stored before them is read with
 * the value that keeps its old behaviour (legacy), never the new default: an upgrade must not change a published
 * ruleset. Features with their own flag in {@link FLAGS_ADDED_OFF} get the new default, because the flag keeps
 * them off for that release.
 */
const LEGACY_FILLS: { path: readonly string[]; legacy: (stored: Record<string, unknown>) => unknown }[] = [
  {
    path: ['classic', 'revive', 'livesByUse'],
    legacy: (c) => {
      const lives = (c.classic as { revive?: { restoredLives?: unknown } } | undefined)?.revive?.restoredLives;
      return typeof lives === 'number' ? [lives, lives] : [];
    },
  },
  { path: ['classic', 'revive', 'keepStreak'], legacy: () => false },
  { path: ['classic', 'revive', 'ad'], legacy: () => ({ enabled: false, restoredLives: 1 }) },
  { path: ['credits', 'levelUpGrant'], legacy: () => 0 },
  // ranked network-quality limit (ADR 0025): off for every release stored before it existed
  { path: ['matchmaking', 'maxRttMs'], legacy: () => 0 },
  { path: ['rewards', 'streakBreaker'], legacy: () => ({ minOpponentStreak: 3, coins: 0 }) },
  { path: ['rewards', 'weeklySupply'], legacy: () => structuredClone(DEFAULT_CONFIG.rewards.weeklySupply) },
  { path: ['rewards', 'dailyPlays'], legacy: () => structuredClone(DEFAULT_CONFIG.rewards.dailyPlays) },
  { path: ['shop', 'ads'], legacy: () => ({ ...structuredClone(DEFAULT_CONFIG.shop.ads), provider: 'none' }) },
  { path: ['shop', 'clubPass'], legacy: () => structuredClone(DEFAULT_CONFIG.shop.clubPass) },
  // ADR 0030: every release stored before these keys sold top-ups through RevenueCat whenever flags.purchases was on
  { path: ['shop', 'iap'], legacy: () => ({ enabled: true, provider: 'revenuecat' }) },
  { path: ['shop', 'iap', 'enabled'], legacy: () => true },
  // no bundle products for an old release: its SKUs grant 汪鑽 only, as they did
  { path: ['shop', 'products'], legacy: () => [] },
  { path: ['shop', 'recommendedProductIds'], legacy: () => [] },
  // V5 Category Survival extensions: safe defaults for stored releases predating V5
  { path: ['survival', 'voteSeconds'], legacy: () => DEFAULT_CONFIG.survival.voteSeconds },
  { path: ['survival', 'maxVotesPerTurn'], legacy: () => DEFAULT_CONFIG.survival.maxVotesPerTurn },
  { path: ['survival', 'maxMatchMs'], legacy: () => DEFAULT_CONFIG.survival.maxMatchMs },
  { path: ['survival', 'speedTurnSeconds'], legacy: () => DEFAULT_CONFIG.survival.speedTurnSeconds },
  { path: ['survival', 'coopTargetOptions'], legacy: () => [...DEFAULT_CONFIG.survival.coopTargetOptions] },
  // V7 Category Survival V3: a release stored before it keeps the V5 unanimous vote and no duel fallback
  { path: ['survival', 'challengeSeconds'], legacy: () => DEFAULT_CONFIG.survival.challengeSeconds },
  { path: ['survival', 'votePolicy'], legacy: () => 'UNANIMOUS' },
  { path: ['survival', 'duelStrict'], legacy: () => false },
  { path: ['survival', 'maxDisputeSkipsPerPlayer'], legacy: () => DEFAULT_CONFIG.survival.maxDisputeSkipsPerPlayer },
  { path: ['survival', 'maxDisputesPerMatch'], legacy: () => DEFAULT_CONFIG.survival.maxDisputesPerMatch },
  { path: ['survival', 'collectUnchallenged'], legacy: () => false },
  { path: ['survival', 'defaultValidationMode'], legacy: () => 'SYSTEM_STRICT' },
  { path: ['survival', 'candidateReviewGroups'], legacy: () => DEFAULT_CONFIG.survival.candidateReviewGroups },
  // V7 paid rename keys: the flag (read as false) keeps the original free-change behaviour for an old release
  { path: ['user', 'freeNicknameChanges'], legacy: () => 1 },
  { path: ['user', 'nicknameChangePrice'], legacy: () => DEFAULT_CONFIG.user.nicknameChangePrice },
  { path: ['user', 'nicknameChangeCurrency'], legacy: () => DEFAULT_CONFIG.user.nicknameChangeCurrency },
  { path: ['user', 'nicknameDiscountPct'], legacy: () => 0 },
  { path: ['user', 'freeRenameUntil'], legacy: () => '' },
  { path: ['rewards', 'supplyPopup'], legacy: () => structuredClone(DEFAULT_CONFIG.rewards.supplyPopup) },
  { path: ['shop', 'rotation'], legacy: () => structuredClone(DEFAULT_CONFIG.shop.rotation) },
];

function fillMissing(root: Record<string, unknown>, path: readonly string[], value: () => unknown): void {
  let node: Record<string, unknown> = root;
  for (let i = 0; i < path.length - 1; i++) {
    const next = node[path[i]!];
    if (!isPlainObject(next)) return; // the group itself is missing or malformed: let validation report it
    const copy = { ...next };
    node[path[i]!] = copy;
    node = copy;
  }
  const leaf = path[path.length - 1]!;
  if (node[leaf] === undefined) node[leaf] = value();
}

/** Validate a config snapshot read back from a stored release (see {@link ADDITIVE_DISPLAY_GROUPS}). */
export function validateStoredConfig(candidate: unknown): GameConfig {
  if (!isPlainObject(candidate)) return validateConfig(candidate);
  const filled: Record<string, unknown> = { ...candidate };
  for (const g of ADDITIVE_DISPLAY_GROUPS) if (filled[g] === undefined) filled[g] = structuredClone(DEFAULT_CONFIG[g]);
  // feature flags added after a release was stored stay OFF for that release (never switched on by an upgrade)
  if (isPlainObject(filled.flags)) {
    const flags: Record<string, unknown> = { ...filled.flags };
    for (const f of FLAGS_ADDED_OFF) if (flags[f] === undefined) flags[f] = false;
    filled.flags = flags;
  }
  // groups whose whole feature sits behind a flag in FLAGS_ADDED_OFF: an older release gets the defaults, and the
  // flag (read as false above) keeps the feature off for it
  for (const g of GROUPS_ADDED_BEHIND_FLAG) if (filled[g] === undefined) filled[g] = structuredClone(DEFAULT_CONFIG[g]);
  const original = candidate;
  for (const f of LEGACY_FILLS) fillMissing(filled, f.path, () => f.legacy(original));
  return validateConfig(filled);
}

export interface OverrideLayer {
  scope: string; // e.g. "region:TW", "topic:<uuid>", "mode:RANKED"
  patch: DeepPartial<GameConfig>;
}

export function assertWhitelisted(layer: OverrideLayer): void {
  const keys = flattenKeys(layer.patch);
  const bad = keys.filter((k) => !OVERRIDE_WHITELIST.some((w) => k === w || k.startsWith(`${w}.`)));
  if (bad.length)
    throw new ConfigValidationError(bad.map((b) => ({ path: b, message: `not overridable in ${layer.scope}` })));
}

export function resolveConfig(
  global: DeepPartial<GameConfig> | undefined,
  overrides: OverrideLayer[] = [],
): GameConfig {
  let merged: GameConfig = deepMerge(DEFAULT_CONFIG, global);
  for (const o of overrides) {
    assertWhitelisted(o);
    merged = deepMerge(merged, o.patch);
  }
  return Object.freeze(validateConfig(merged)) as GameConfig;
}

/** Canonical JSON (sorted keys) for hashing/signing. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (isPlainObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function configHash(c: GameConfig): Promise<string> {
  return sha256Hex(canonicalJson(c));
}

/** Whitelisted public DTO — no private weights, seeds, secrets or answer data (plan §09.1). */
export function publicConfig(c: GameConfig, version: string) {
  return {
    version,
    minClientVersion: c.global.minClientVersion,
    minProtocol: c.global.minProtocol,
    maintenance: c.global.maintenance,
    modeEnabled: c.global.modeEnabled,
    answerModeAvailability: c.global.answerModeAvailability,
    flags: { ...c.flags },
    resources: rebrandResources(c.resources),
    ui: c.ui,
    presentation: c.presentation,
    copy: c.copy,
    emotes: { cooldownMs: c.emotes.cooldownMs, perMatchCap: c.emotes.perMatchCap, ids: c.emotes.defaultIds },
    classic: {
      initialLives: c.classic.initialLives,
      questionsPerLevel: c.classic.questionsPerLevel,
      stages: c.classic.stages.map((s) => ({ fromLevel: s.fromLevel, timeMs: s.timeMs })),
      revive: {
        enabled: c.classic.revive.enabled && c.flags.revive,
        maxUses: c.classic.revive.maxUses,
        prices: c.classic.revive.prices,
        restoredLives: c.classic.revive.restoredLives,
        livesByUse: c.classic.revive.livesByUse,
        keepStreak: c.classic.revive.keepStreak,
        ad: {
          enabled: c.classic.revive.ad.enabled && c.flags.rewardedAds,
          restoredLives: c.classic.revive.ad.restoredLives,
          perDay: c.shop.ads.placements.reviveClassic.perDay,
        },
        windowMs: c.classic.revive.windowMs,
      },
      checkpoint: c.classic.checkpoint,
    },
    topic: {
      questionCount: c.topic.questionCount,
      timeMs: c.topic.timeMs,
      starThresholdsPct: c.topic.starThresholdsPct,
      firstClearCoins: c.topic.firstClearCoins,
      firstThreeStarCoins: c.topic.firstThreeStarCoins,
    },
    pvp: { mc: c.pvp.mc, text: c.pvp.text },
    room: {
      maxPlayers: c.room.maxPlayers,
      allowedQuestionCounts: c.room.allowedQuestionCounts,
      allowedTimesMs: c.room.allowedTimesMs,
      defaultTimeMs: c.room.defaultTimeMs,
    },
    ranked: { timezone: c.ranked.timezone, schedule: c.ranked.schedule },
    // 極限攻防: the rules players see before they start; the room and the API apply the same published values
    quizDuel: {
      initialSeconds: c.quizDuel.initialSeconds,
      wrongPenaltySeconds: c.quizDuel.wrongPenaltySeconds,
      skipPenaltySeconds: c.quizDuel.skipPenaltySeconds,
      maxWrongPerQuestion: c.quizDuel.maxWrongPerQuestion,
      legs: c.quizDuel.legs,
      deciderSeconds: c.quizDuel.deciderSeconds ?? 30,
      friendRooms: c.flags.quizDuel && c.quizDuel.friendRooms,
    },
    credits: {
      freeCap: c.credits.freeCap,
      reserveCap: c.credits.reserveCap,
      regenIntervalMs: c.credits.regenIntervalMs,
      entryCost: c.credits.entryCost,
      levelUpGrant: c.credits.levelUpGrant,
    },
    ads: {
      enabled: c.flags.rewardedAds && c.shop.ads.provider !== 'none',
      provider: c.shop.ads.provider,
      placements: c.shop.ads.placements,
    },
    clubPass: c.flags.clubPass
      ? {
          dailyGems: c.shop.clubPass.dailyGems,
          sparksCapBonus: c.shop.clubPass.sparksCapBonus,
          adFreeTicketsPerDay: c.shop.clubPass.adFreeTicketsPerDay,
        }
      : null,
    /** store page (破冰首儲包, 月卡, 汪鑽 packs): which products carry extras, and which pack is marked recommended */
    storeProducts: {
      products: c.shop.products
        .filter((p) => (p.kind === 'STARTER' ? c.flags.starterPack : c.flags.clubPass))
        .map((p) => ({
          productId: p.productId,
          kind: p.kind,
          label: p.label,
          credits: p.credits,
          itemIds: p.itemIds,
          passDays: p.passDays,
          purchaseLimit: p.purchaseLimit,
        })),
      recommendedProductIds: c.shop.recommendedProductIds,
    },
    rewards: {
      dailyChests: c.rewards.dailyChests,
      dailyChestCoins: c.rewards.dailyChestCoins,
      rankedWDL: [c.rewards.rankedWin, c.rewards.rankedDraw, c.rewards.rankedLoss],
      friendMatch: c.rewards.friendMatch,
      weeklySupply: c.flags.weeklySupply ? c.rewards.weeklySupply.days : null,
      dailyPlays: c.flags.dailyPlays ? c.rewards.dailyPlays.tiers : null,
      streakBreaker: c.rewards.streakBreaker,
    },
    user: c.user,
    leaderboard: { pageSize: c.leaderboard.pageSize },
    text: { maxScalars: c.text.maxScalars, hints: c.text.hints },
    /** ADR 0029: art URLs come with each payload; the app only needs the prefetch default */
    cosmetics: { prefetchNextPage: c.flags.cosmeticAssets && c.cosmetics.prefetchNextPage },
    /** sign-in buttons and the guest bind reminder; display only (docs/AUTH_VERIFICATION.md) */
    auth: c.auth,
  };
}
export type PublicConfig = ReturnType<typeof publicConfig>;

/**
 * 2026Q4 rebrand: a release published before it (or a Directus `resources` row still holding the old wording) must not
 * show old and new names side by side. Only the exact old default names and icon ids are replaced; any other custom
 * name an operator chose is kept. Internal keys (play_credit / coins / gems) never change.
 */
export const LEGACY_RESOURCE_NAMES: Readonly<Record<string, string>> = {
  愛的小手: '靈感',
  好寶寶貼紙: '柯基幣',
  滿分考卷: '汪鑽',
};
export const LEGACY_ICON_IDS: Readonly<Record<string, string>> = {
  'hand-high-five': 'spark',
  'sticker-star': 'corgi-coin',
  'exam-100': 'woof-gem',
};
export function rebrandResources<T extends { displayNames: Record<string, string>; iconIds: Record<string, string> }>(
  r: T,
): T {
  const names = Object.fromEntries(Object.entries(r.displayNames).map(([k, v]) => [k, LEGACY_RESOURCE_NAMES[v] ?? v]));
  const icons = Object.fromEntries(Object.entries(r.iconIds).map(([k, v]) => [k, LEGACY_ICON_IDS[v] ?? v]));
  return { ...r, displayNames: names, iconIds: icons };
}
