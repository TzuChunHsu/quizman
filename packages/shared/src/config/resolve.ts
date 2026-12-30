/**
 * Layered configuration resolve (plan §07.3):
 *   default seed < approved global < whitelisted region/locale/mode/topic override < room allowed settings.
 * Result is a complete immutable snapshot with a content hash. Player preferences never override rules.
 */
import { rankedScoringRules } from './ranked-scoring';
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
    resources: c.resources,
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
      comboClimaxDefault: c.room.comboClimaxDefault,
      finalBonusDefault: c.room.finalBonusDefault ?? c.room.comboClimaxDefault,
      maxPlayers: c.room.maxPlayers,
      allowedQuestionCounts: c.room.allowedQuestionCounts,
      allowedTimesMs: c.room.allowedTimesMs,
      defaultTimeMs: c.room.defaultTimeMs,
    },
    ranked: {
      timezone: c.ranked.timezone,
      schedule: c.ranked.schedule,
      ...(c.ranked.scoringVersion
        ? { mc: rankedScoringRules(c, 'MULTIPLE_CHOICE'), text: rankedScoringRules(c, 'TEXT_ENTRY') }
        : {}),
    },
    ...(c.matchmaking.rivals?.enabled
      ? {
          rivals: {
            MULTIPLE_CHOICE: c.matchmaking.rivals.mcEnabled,
            TEXT_ENTRY: c.matchmaking.rivals.duelEnabled,
            ranked: true,
          },
        }
      : {}),
    // 極限攻防: the rules players see before they start; the room and the API apply the same published values
    quizDuel: {
      initialSeconds: c.quizDuel.initialSeconds,
      wrongPenaltySeconds: c.quizDuel.wrongPenaltySeconds,
      skipPenaltySeconds: c.quizDuel.skipPenaltySeconds,
      maxWrongPerQuestion: c.quizDuel.maxWrongPerQuestion,
      legs: c.quizDuel.legs,
      deciderSeconds: c.quizDuel.deciderSeconds ?? 30,
      friendRooms: c.flags.quizDuel && c.quizDuel.friendRooms,
      rankedTopicPick: c.flags.quizDuel && c.quizDuel.rankedTopicPick,
      topicPickSeconds: c.quizDuel.topicPickSeconds,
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
          dailyCoins: c.shop.clubPass.dailyCoins,
          sparksCapBonus: c.shop.clubPass.sparksCapBonus,
        }
      : null,
    /** store page (首儲大禮包, 月卡, 汪鑽 packs): which products carry extras, and which pack is marked recommended */
    storeProducts: {
      products: c.shop.products

        // the starter pack and the club pass have their own switches
        .filter((p) => (p.kind === 'STARTER' ? c.flags.starterPack : p.kind !== 'CLUB_PASS' || c.flags.clubPass))
        .map((p) => ({
          productId: p.productId,
          kind: p.kind,
          label: p.label,
          note: p.note,
          bonusGems: p.bonusGems,
          coins: p.coins,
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

/** Unversioned snapshots predate fixed final awards. Resolve them identically on both
 * Workers during rolling deploys. A running match already owns its scored rules. */
export function withDefaultScoring(config: GameConfig): GameConfig {
  if (config.ranked.scoringVersion !== undefined) return config;
  const pvp = { ...config.pvp };
  for (const mode of ['mc', 'text'] as const) {
    const { questionCount, answerTimeMs } = pvp[mode];
    pvp[mode] = { ...structuredClone(DEFAULT_CONFIG.pvp[mode]), questionCount, answerTimeMs };
  }
  return {
    ...config,
    pvp,
    ranked: { ...config.ranked, scoringVersion: DEFAULT_CONFIG.ranked.scoringVersion },
    room: { ...config.room, finalBonusDefault: config.room.finalBonusDefault ?? config.room.comboClimaxDefault },
  };
}
