import { DEFAULT_RIVALS, RivalRulesSchema } from './rivals';
import { ClassicV2 } from './classic-v2';
/**
 * Game configuration contract (plan §07.2, §07.3, §07.4, §19.7).
 * - Every operational value has a typed field, a default seed and HARD bounds enforced server-side.
 * - Unknown keys are rejected (strictObject). Retired keys (§19.7) are rejected explicitly.
 * - Cross-field invariants are validated together; illegal combinations never become active.
 */
import { RewardSpecZ } from '../rewards';
import { z } from 'zod';
import {
  cosmeticBudgetProblems,
  defaultCosmeticBudgets,
  isAllowedCosmeticCdn,
  COSMETIC_DEFAULT_CDN,
} from '../cosmetics/registry';
import {
  DEFAULT_CLASSIC_RULES,
  DEFAULT_CREDIT_POLICY,
  DEFAULT_MATCHMAKING_RULES,
  DEFAULT_PERFORMANCE_RULES,
  DEFAULT_RATING_RULES,
  DEFAULT_TIER_RULES,
  DEFAULT_TOPIC_RULES,
  DEFAULT_XP_RULES,
  PROFILES,
  RANKED_CATEGORY_WEIGHTS,
  RANKED_DIFFICULTY_WEIGHTS,
  LAUNCH_MC_RULES,
  LAUNCH_TEXT_RULES,
  validatePvpRules,
} from '@ka/game-engine';

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const ms = (minS: number, maxS: number) => int(minS * 1000, maxS * 1000);
const answerModeRecord = <T extends z.ZodType>(t: T) => z.strictObject({ MULTIPLE_CHOICE: t, TEXT_ENTRY: t });
const difficultyRecord = <T extends z.ZodType>(t: T) => z.strictObject({ EASY: t, NORMAL: t, HARD: t });
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const semver = z.string().regex(/^\d+\.\d+\.\d+$/);

export const GlobalSchema = z.strictObject({
  // One gameplay content identity; these fields are not storefront or player regions.
  locales: z.array(z.enum(['zh-TW'])).length(1),
  regions: z.array(z.enum(['TW'])).length(1),
  rewardTimezone: z.enum(['Asia/Taipei']),
  modeEnabled: z.strictObject({ CLASSIC: z.boolean(), TOPIC: z.boolean(), ROOM: z.boolean(), RANKED: z.boolean() }),
  answerModeAvailability: z.strictObject({
    CLASSIC: answerModeRecord(z.boolean()),
    TOPIC: answerModeRecord(z.boolean()),
    ROOM: answerModeRecord(z.boolean()),
    RANKED: answerModeRecord(z.boolean()),
  }),
  maintenance: z.boolean(),
  minClientVersion: semver,
  minProtocol: int(1, 100),
});

const ComboTierSchema = z.strictObject({ minStreak: int(1, 20), multiplierTenths: int(10, 20) });
const StageSchema = z.strictObject({
  fromLevel: int(1, 100),
  quota: difficultyRecord(int(0, 10)),
  timeMs: z.strictObject({ MULTIPLE_CHOICE: ms(5, 60), TEXT_ENTRY: ms(10, 60) }),
});

export const ClassicSchema = z
  .strictObject({
    questionsPerLevel: int(3, 10),
    initialLives: int(1, 5),
    lifeCap: int(1, 5),
    wrongPenalty: int(1, 5),
    timeoutPenalty: int(1, 5),
    scorePerLevel: int(1, 10_000),
    comboTiers: z.array(ComboTierSchema).max(4),
    textComboScores: z.literal(false),
    stages: z.array(StageSchema).min(1).max(20),
    maxLevel: int(1, 100),
    maxQuestions: int(5, 500),
    maxSessionMs: ms(600, 8 * 3600),
    idleTimeoutMs: ms(60, 1800),
    revive: z.strictObject({
      enabled: z.boolean(),
      maxUses: int(0, 2),
      prices: z.array(int(1, 10_000)).max(2),
      restoredLives: int(1, 5),
      /** lives per paid use (index = paid revives used); 2026Q4 default [2, 3] = +2, then full */
      livesByUse: z.array(int(1, 5)).max(2),
      /** a paid revive restores the streak from before the fatal miss */
      keepStreak: z.boolean(),
      /** rewarded-ad revive: first death only, streak resets; per-day quota in shop.ads.placements.reviveClassic */
      ad: z.strictObject({ enabled: z.boolean(), restoredLives: int(1, 5) }),
      windowMs: ms(30, 300),
    }),
    checkpoint: z.strictObject({
      everyLevels: int(1, 10),
      base: int(0, 1000),
      noDamageBonus: int(0, 1000),
      comboBonus: int(0, 1000),
      comboTarget: int(2, 50),
      fastBonus: int(0, 1000),
      speedFractionPct: int(10, 100),
    }),
  })
  .superRefine((c, ctx) => {
    const err = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path });
    if (c.initialLives > c.lifeCap) err('initialLives must be ≤ lifeCap', ['initialLives']);
    if (c.wrongPenalty > c.lifeCap || c.timeoutPenalty > c.lifeCap) err('penalty must be ≤ lifeCap', ['wrongPenalty']);
    if (c.revive.restoredLives > c.lifeCap) err('restoredLives must be ≤ lifeCap', ['revive', 'restoredLives']);
    if (c.revive.prices.length < c.revive.maxUses) err('revive price table shorter than maxUses', ['revive', 'prices']);
    if (c.revive.livesByUse.some((l) => l > c.lifeCap)) err('livesByUse must be ≤ lifeCap', ['revive', 'livesByUse']);
    if (c.revive.ad.restoredLives > c.lifeCap) err('ad restoredLives must be ≤ lifeCap', ['revive', 'ad']);
    if (c.stages[0]?.fromLevel !== 1) err('first stage must start at level 1', ['stages', 0, 'fromLevel']);
    c.stages.forEach((s, i) => {
      if (i > 0 && s.fromLevel <= c.stages[i - 1]!.fromLevel) err('stages must ascend', ['stages', i, 'fromLevel']);
      if (s.quota.EASY + s.quota.NORMAL + s.quota.HARD !== c.questionsPerLevel)
        err('stage quota must equal questionsPerLevel', ['stages', i, 'quota']);
    });
    c.comboTiers.forEach((t, i) => {
      if (
        i > 0 &&
        (t.minStreak <= c.comboTiers[i - 1]!.minStreak || t.multiplierTenths < c.comboTiers[i - 1]!.multiplierTenths)
      )
        err('combo tiers must ascend', ['comboTiers', i]);
    });
    if (c.maxQuestions > c.maxLevel * c.questionsPerLevel)
      err('maxQuestions exceeds maxLevel × questionsPerLevel', ['maxQuestions']);
    const maxScore = c.scorePerLevel * c.maxLevel * c.maxLevel * 2;
    if (!Number.isSafeInteger(maxScore)) err('score may overflow', ['scorePerLevel']);
  });

export const TopicSchema = z
  .strictObject({
    questionCount: z.union([z.literal(10), z.literal(20), z.literal(30)]),
    timeMs: z.strictObject({ MULTIPLE_CHOICE: difficultyRecord(ms(5, 60)), TEXT_ENTRY: difficultyRecord(ms(10, 60)) }),
    starThresholdsPct: z.tuple([int(1, 100), int(1, 100), int(1, 100)]),
    firstClearCoins: difficultyRecord(int(0, 1000)),
    firstThreeStarCoins: difficultyRecord(int(0, 1000)),
    enabledAnswerModesDefault: answerModeRecord(z.boolean()),
  })
  .superRefine((t, ctx) => {
    const [a, b, c] = t.starThresholdsPct;
    if (!(a < b && b < c))
      ctx.addIssue({ code: 'custom', message: 'star thresholds must strictly ascend', path: ['starThresholdsPct'] });
    if (c !== 100)
      ctx.addIssue({ code: 'custom', message: '3★ must mean all correct (100%)', path: ['starThresholdsPct', 2] });
  });

const PvpRulesSchema = z
  .strictObject({
    answerMode: z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']),
    questionCount: z.literal(10),
    answerTimeMs: ms(5, 30),
    baseScore: int(1, 10_000),
    speedThresholdsMs: z.array(ms(1, 30)).max(4),
    speedBonuses: z.array(int(0, 10_000)).max(5),
    comboThresholds: z.array(int(1, 20)).max(4),
    comboBonuses: z.array(int(0, 10_000)).max(4),
    climaxTenths: z.array(int(10, 20)).max(3),
    climaxAppliesTo: z.enum(['BASE_AND_SPEED', 'BASE_ONLY']),
    finalBonusPoints: int(0, 10_000).optional(),
    speedEnabled: z.boolean(),
  })
  .superRefine((r, ctx) => {
    for (const e of validatePvpRules(r)) ctx.addIssue({ code: 'custom', message: e });
    if (r.answerMode === 'TEXT_ENTRY') {
      if (r.comboBonuses.length > 0)
        ctx.addIssue({ code: 'custom', message: 'ranked TEXT combo is presentation only' });
      if (r.climaxAppliesTo !== 'BASE_ONLY')
        ctx.addIssue({ code: 'custom', message: 'ranked TEXT climax applies to base only' });
    }
  });

export const PvpSchema = z.strictObject({
  mc: PvpRulesSchema,
  text: PvpRulesSchema,
  tiePolicy: z.literal('DRAW'),
  validAnswerRatioPct: int(0, 100),
  rematchRewardLimit: int(0, 20),
});

export const RoomSchema = z
  .strictObject({
    minPlayers: z.literal(2),
    maxPlayers: int(2, 12),
    allowedQuestionCounts: z.array(z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(30)])).min(1),
    allowedTimesMs: z.strictObject({
      MULTIPLE_CHOICE: z
        .array(z.union([z.literal(10_000), z.literal(15_000), z.literal(20_000), z.literal(30_000)]))
        .min(1),
      TEXT_ENTRY: z.array(z.union([z.literal(20_000), z.literal(25_000), z.literal(30_000), z.literal(40_000)])).min(1),
    }),
    defaultTimeMs: z.strictObject({ MULTIPLE_CHOICE: ms(10, 30), TEXT_ENTRY: ms(20, 40) }),
    textSpeedReferenceMs: ms(20, 40),
    visibilityDefault: z.enum(['private', 'public']),
    lobbyTtlMs: ms(60, 1800),
    hostTransferMs: ms(10, 120),
    reconnectGraceMs: ms(10, 120),
    countdownMs: ms(1, 10),
    revealMs: ms(1, 10),
    comboClimaxDefault: z.boolean(),
    finalBonusDefault: z.boolean().optional(),
    textSpeedEnabledDefault: z.boolean(),
    pressure: z.strictObject({ enabled: z.boolean(), minElapsedMs: ms(5, 30), remainingMs: ms(3, 20) }),
    inviteTtlMs: ms(60, 86_400),
  })
  .superRefine((r, ctx) => {
    if (!r.allowedTimesMs.MULTIPLE_CHOICE.includes(r.defaultTimeMs.MULTIPLE_CHOICE as never))
      ctx.addIssue({ code: 'custom', message: 'default MC time must be allowed', path: ['defaultTimeMs'] });
    if (!r.allowedTimesMs.TEXT_ENTRY.includes(r.defaultTimeMs.TEXT_ENTRY as never))
      ctx.addIssue({ code: 'custom', message: 'default TEXT time must be allowed', path: ['defaultTimeMs'] });
    if (r.inviteTtlMs > r.lobbyTtlMs * 48)
      ctx.addIssue({ code: 'custom', message: 'invite must not outlive room', path: ['inviteTtlMs'] });
  });

export const MatchmakingSchema = z
  .strictObject({
    rivals: RivalRulesSchema.optional(),
    rangeStart: int(10, 1000),
    rangeStep: int(10, 1000),
    stepIntervalMs: ms(3, 60),
    rangeMax: int(10, 2000),
    promptAfterMs: ms(15, 120),
    acceptWindowMs: ms(5, 30),
    // 0 = off. A limit under 150 ms would shut out ordinary mobile networks.
    maxRttMs: z.union([z.literal(0), int(150, 2000)]),
  })
  .refine((m) => m.rangeStart <= m.rangeMax, { message: 'rangeStart must be ≤ rangeMax' });

const TimeWindow = z.strictObject({ start: hhmm, end: hhmm });
export const RankedSchema = z
  .strictObject({
    timezone: z.literal('Asia/Taipei'),
    // Absence preserves the exact policy and hash of older published releases.
    scoringVersion: z.enum(['fairness-v1', 'launch-v1']).optional(),
    schedule: z.strictObject({
      MULTIPLE_CHOICE: z.strictObject({ alwaysOpen: z.boolean(), windows: z.array(TimeWindow).max(6) }),
      TEXT_ENTRY: z.strictObject({ alwaysOpen: z.boolean(), windows: z.array(TimeWindow).max(6) }),
    }),
    categoryWeights: z.record(z.string().regex(/^[a-z_]+$/), int(0, 100)),
    difficultyWeights: difficultyRecord(int(0, 100)),
    minUniquePerMode: int(100, 100_000),
  })
  .superRefine((r, ctx) => {
    const cw = Object.values(r.categoryWeights).reduce((a, b) => a + b, 0);
    if (cw !== 100)
      ctx.addIssue({ code: 'custom', message: 'category weights must sum to 100', path: ['categoryWeights'] });
    const dw = r.difficultyWeights.EASY + r.difficultyWeights.NORMAL + r.difficultyWeights.HARD;
    if (dw !== 100)
      ctx.addIssue({ code: 'custom', message: 'difficulty weights must sum to 100', path: ['difficultyWeights'] });
  });

const points = int(0, 50);
const pct = int(0, 200);
export const PerformanceSchema = z.strictObject({
  placementGames: int(0, 20),
  placementKPct: int(100, 300),
  streak3: points,
  streak5: points,
  streak8: points,
  fastSharePct: pct,
  fastPoints: points,
  accuratePct: pct,
  accuratePoints: points,
  poorPct: pct,
  poorPoints: points,
  closePct: pct,
  closePoints: points,
  dominantPct: pct,
  dominantPoints: points,
  breakerPoints: points,
  leavePenalty: points,
  maxBonus: points,
  maxMalus: points,
  highTierPct: pct,
});

const SeasonPrize = z.strictObject({
  coins: int(0, 20_000),
  gems: int(0, 2000),
  /** cosmetics from the published catalog; an id that is not there is skipped */
  items: z.array(z.string().regex(/^[a-z0-9_-]{1,64}$/)).max(5),
});
export const SeasonRewardSchema = z.strictObject({
  /** ranked games needed in the season */
  minGames: int(1, 100),
  BRONZE: SeasonPrize,
  SILVER: SeasonPrize,
  GOLD: SeasonPrize,
  PLATINUM: SeasonPrize,
  DIAMOND: SeasonPrize,
  MASTER: SeasonPrize,
  GRANDMASTER: SeasonPrize,
  LEGEND: SeasonPrize,
});
/** 經典十題: below 100 for a whole perfect game, so a 靈感 bought with 100 coins never pays for itself. */
const DEFAULT_TEN_ACCURACY = [
  { pct: 60, coins: 5 },
  { pct: 80, coins: 10 },
  { pct: 100, coins: 20 },
] as const;
const SEASON_FRAME = 'frame-ranked-season';
const SEASON_PLATE = 'nameplate-ranked-season';
export const DEFAULT_SEASON_REWARDS: z.infer<typeof SeasonRewardSchema> = {
  minGames: 10,
  BRONZE: { coins: 100, gems: 0, items: [] },
  SILVER: { coins: 300, gems: 10, items: [] },
  GOLD: { coins: 600, gems: 20, items: [SEASON_FRAME] },
  PLATINUM: { coins: 1000, gems: 40, items: [SEASON_FRAME] },
  DIAMOND: { coins: 1500, gems: 70, items: [SEASON_FRAME, SEASON_PLATE] },
  MASTER: { coins: 2200, gems: 110, items: [SEASON_FRAME, SEASON_PLATE] },
  GRANDMASTER: { coins: 3000, gems: 160, items: [SEASON_FRAME, SEASON_PLATE] },
  LEGEND: { coins: 4000, gems: 240, items: [SEASON_FRAME, SEASON_PLATE] },
};

export const RatingSchema = z.strictObject({
  initial: int(0, 5000),
  k: int(8, 64),
  floor: int(0, 5000),
  softResetFactor: z.number().min(0).max(1),
  seasonDays: int(14, 120),
  /** how the match was played moves a few points on top of Elo */
  performance: PerformanceSchema.default(DEFAULT_PERFORMANCE_RULES),
});

export const TierSchema = z
  .strictObject({
    thresholds: z.tuple([int(0, 5000), int(0, 5000), int(0, 5000), int(0, 5000), int(0, 5000), int(0, 5000)]),
    legendTopN: int(1, 1000),
    legendMinGames: int(1, 1000),
  })
  .refine((t) => t.thresholds.every((v, i) => i === 0 || v > t.thresholds[i - 1]!), {
    message: 'tier thresholds must strictly ascend',
  });

export const XpSchema = z.strictObject({
  classicLevel: int(0, 1000),
  topicCompletion: int(0, 1000),
  topicFirstThreeStar: int(0, 1000),
  rankedWin: int(0, 1000),
  rankedDraw: int(0, 1000),
  rankedLoss: int(0, 1000),
  friendMatch: int(0, 1000),
  dailyCap: int(0, 100_000),
  curveBase: int(1, 100_000),
  curveStep: int(0, 100_000),
  maxLevel: int(1, 1000),
  milestoneEvery: int(1, 100),
  milestoneCoins: int(0, 10_000),
  // defaults let a release published before level rewards keep loading
  milestoneGems: int(0, 100).default(10),
  levelCoins: int(0, 1000).default(40),
  itemEvery: int(1, 100).default(DEFAULT_XP_RULES.itemEvery),
  itemRewards: z
    .array(z.string().regex(/^[a-z0-9_-]{1,64}$/))
    .max(20)
    .default([...DEFAULT_XP_RULES.itemRewards]),
});

const SupplyReward = z.strictObject({ coins: int(0, 2000), gems: int(0, 100), credits: int(0, 5) });

export const RewardsSchema = z
  .strictObject({
    classicV2: ClassicV2.optional(),
    /** 汪鑽 for the first valid report of a question; default lets older releases keep loading */
    questionReportGems: int(0, 100).default(15),
    dailyChests: int(1, 20),
    dailyChestCoins: int(0, 10_000),
    rankedWin: int(0, 1000),
    rankedDraw: int(0, 1000),
    rankedLoss: int(0, 1000),
    rankedDailyCap: int(0, 10_000),
    rankedChests: z
      .strictObject({
        firstWinCoins: int(0, 1000),
        bronze: z.strictObject({ coins: int(1, 1000), gems: int(1, 50) }),
        silver: z.strictObject({ coins: int(1, 1000), gems: int(1, 50) }),
        gold: z.strictObject({ coins: int(1, 1000), gems: int(1, 50) }),
        repeat: z.strictObject({ coins: int(1, 1000), gems: int(1, 50) }),
      })
      .optional(),
    friendMatch: int(0, 1000),
    /** every right answer in 經典十題 and a topic, and the least a survival run pays for one */
    tenCoinsPerCorrect: int(0, 100).default(2),
    /** 經典十題 only, on top: it costs 1 靈感 and has no chest or star reward to earn it back */
    tenExtraCoinsPerCorrect: int(0, 100).default(1),
    /** 經典十題: on top for a right answer within classic.checkpoint.speedFractionPct of its time limit */
    tenFastCoins: int(0, 50).default(2),
    /** 經典十題: once at the end, the highest share of right answers reached */
    tenAccuracy: z
      .array(z.strictObject({ pct: int(10, 100), coins: int(0, 200) }))
      .max(5)
      .refine((rows) => rows.every((r, i) => !i || (r.pct > rows[i - 1]!.pct && r.coins >= rows[i - 1]!.coins)), {
        message: 'tenAccuracy: percentages rise and coins never fall',
      })
      .default([...DEFAULT_TEN_ACCURACY]),
    /** season-end reward by the highest tier of the season; paid once per player, in the better of the two modes */
    season: SeasonRewardSchema.default(DEFAULT_SEASON_REWARDS),
    /** first place in a friend room; everyone else gets friendMatch */
    friendWin: int(0, 1000).default(20),
    friendDailyCap: int(0, 10_000),
    firstThreeStarCredit: z.strictObject({ enabled: z.boolean(), amount: int(1, 5), dailyCap: int(0, 10) }),
    /** 每週補給: day 1–7 of a cycle, one claim per reward day (Asia/Taipei); a missed day does not reset the cycle */
    weeklySupply: z.strictObject({ days: z.array(SupplyReward).length(7) }),
    /** 今日進度: plays counted from settled classic/topic runs and ranked/friend matches */
    dailyPlays: z.strictObject({
      tiers: z
        .array(z.strictObject({ plays: int(1, 20), coins: int(0, 1000), credits: int(0, 5) }))
        .min(1)
        .max(5),
    }),
    /** ranked: beating a player on a win streak of ≥ minOpponentStreak pays a one-off bonus (0 = off) */
    streakBreaker: z.strictObject({ minOpponentStreak: int(2, 20), coins: int(0, 500) }),
    /** V7 daily supply popup (flags.supplyPopup): shown on launch when today's 每週補給 day is claimable */
    supplyPopup: z.strictObject({
      /** popups per Taipei day; dismissing counts, so 1 means at most once a day */
      maxPerDay: int(0, 3),
      /** wait for a blocking announcement to close first, so two dialogs never stack */
      deferToAnnouncements: z.boolean(),
    }),
  })
  .refine((r) => r.friendWin >= r.friendMatch, { message: 'friend win ≥ friend match required' })
  .refine((r) => r.rankedWin >= r.rankedDraw && r.rankedDraw >= r.rankedLoss, { message: 'W ≥ D ≥ L required' })
  .refine((r) => r.dailyPlays.tiers.every((t, i, a) => i === 0 || t.plays > a[i - 1]!.plays), {
    message: 'daily play tiers must ascend',
  });

const ExchangeOffer = z.strictObject({
  id: z.string().regex(/^[a-z0-9_-]{3,40}$/),
  currency: z.enum(['coins', 'gems']),
  price: int(1, 100_000),
  credits: int(1, 5),
  perDay: int(0, 100),
});

export const CreditsSchema = z
  .strictObject({
    version: z.string().min(1).max(40),
    freeCap: int(1, 30),
    initial: int(0, 100),
    regenAmount: int(1, 5),
    regenIntervalMs: ms(600, 36_000),
    reserveCap: int(1, 200),
    /** 靈感 granted on each level up (into the reserve; overflow waits in pending entitlements) */
    levelUpGrant: int(0, 10),
    entryCost: z.strictObject({
      CLASSIC: int(0, 5),
      TOPIC: int(0, 5),
      DAILY: int(0, 5),
      ROOM: z.literal(0),
      RANKED: z.literal(0),
      TUTORIAL: z.literal(0),
    }),
    exchangeOffers: z.array(ExchangeOffer).max(10),
  })
  .refine((c) => c.initial <= c.freeCap + c.reserveCap, { message: 'initial must be ≤ freeCap + reserveCap' });

export const PoolSchema = z
  .strictObject({
    // capped at what the exposure prune keeps (services/api/src/jobs/tasks.ts EXPOSURE_KEEP_*), so any valid value
    // is served in full (P0-08)
    recentGlobal: int(0, 200),
    recentPerTopic: int(0, 100),
    minPerTierFloor: int(10, 1000),
    minPerTierFactor: int(3, 10),
    classicCategoryCap: int(1, 10),
    classicMaxConsecutive: int(1, 10),
    familyDedup: z.literal(true),
    classicAdjacentFallback: z.boolean(),
    selectionAlgorithm: z.enum(['v1', 'v2']),
    verificationDays: z.strictObject({ volatile: int(7, 365), stable: int(30, 1095) }),
    minStatsN: int(30, 10_000),
    mediaWeights: answerModeRecord(z.strictObject({ TEXT: int(0, 100), IMAGE: int(0, 100), IMAGE_TEXT: int(0, 100) })),
  })
  .superRefine((p, ctx) => {
    for (const m of ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const) {
      const w = p.mediaWeights[m];
      if (w.TEXT + w.IMAGE + w.IMAGE_TEXT !== 100)
        ctx.addIssue({ code: 'custom', message: `media weights for ${m} must sum to 100`, path: ['mediaWeights', m] });
    }
  });

export const TextSchema = z
  .strictObject({
    maxScalars: int(1, 64),
    maxBytes: int(4, 256),
    defaultProfile: z.string().refine((p) => p in PROFILES, 'unknown profile'),
    allowedProfiles: z.array(z.string().refine((p) => p in PROFILES, 'unknown profile')).min(1),
    hints: z.strictObject({
      categoryLabel: z.boolean(),
      lengthHint: z.boolean(),
      firstCharInPractice: z.boolean(),
      firstCharInRanked: z.literal(false),
    }),
  })
  .refine((t) => t.allowedProfiles.includes(t.defaultProfile), {
    message: 'defaultProfile must be one of allowedProfiles',
    path: ['defaultProfile'],
  });

/**
 * Rewarded ads (2026Q4). Rewarded only: there is no banner, interstitial, app-open or mid-question placement, and none
 * can be configured. `provider: 'none'` = no SDK wired, every placement reports unavailable. `'mock'` completes ads server-side for development and is refused in production.
 */
export const AD_PLACEMENTS = [
  'reviveClassic',
  'sparksRecharge',
  'resultCoinsDouble',
  'shopDailyGems',
  'shopFreeCoins',
] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];
export const AdsSchema = z.strictObject({
  provider: z.enum(['none', 'mock', 'admob', 'levelplay']),
  sessionTtlMs: ms(60, 3600),
  placements: z.strictObject({
    reviveClassic: z.strictObject({ perDay: int(0, 5) }),
    sparksRecharge: z.strictObject({ credits: int(1, 5), perDay: int(0, 20) }),
    resultCoinsDouble: z.strictObject({ maxBonus: int(0, 1000), perDay: int(0, 10) }),
    shopDailyGems: z.strictObject({ gems: int(0, 50), perDay: int(0, 3) }),
    shopFreeCoins: z.strictObject({ coins: int(0, 500), cooldownMs: ms(600, 86_400), perDay: int(0, 10) }),
  }),
});

/**
 * Real-money store top-ups (儲值與禮包, ADR 0030, ADR 0040). Two independent controls decide whether new top-ups are
 * offered:
 *
 * - flags.purchases: the global shop switch. Off closes every new purchase, the 造型館 included.
 * - shop.iap.enabled: the top-up switch. Off closes new store top-ups only; 造型館 purchases with 柯基幣 or 汪鑽 keep
 *   following flags.purchases alone.
 *
 * Neither of them stops settlement: store notifications, pending deliveries, refunds and refund reversals, Club Pass
 * days and inventory keep working whatever these say.
 */
export const IapSchema = z.strictObject({
  enabled: z.boolean(),
});

export const STORE_PRODUCT_KINDS = ['STARTER', 'CLUB_PASS', 'GEM_PACK', 'BUNDLE'] as const;
export type StoreProductKind = (typeof STORE_PRODUCT_KINDS)[number];

export const ShopSchema = z.strictObject({
  quoteTtlMs: ms(15, 120),
  ads: AdsSchema,
  iap: IapSchema,
  /** QuizMan 俱樂部月卡: a non-renewing 30-day pass sold as a store product (grants on the SKU row) */
  clubPass: z.strictObject({
    dailyGems: int(0, 100),
    /** 柯基幣 paid with each day's 汪鑽; the default lets older releases keep loading */
    dailyCoins: int(0, 1000).default(0),
    sparksCapBonus: int(0, 20),
  }),
  /**
   * Store products that grant more than 汪鑽. The 汪鑽 part of every store product comes from the SKU mapping
   * (ka_store_skus, append-only history); a product listed here also grants these extras, once per store transaction,
   * recorded in economy.store_grants. Product ids must match App Store Connect / Play Console (not set up yet).
   * The CMS collection ka_store_products is the form for this list; approved rows there replace it in a release.
   */
  products: z
    .array(
      z.strictObject({
        productId: z.string().regex(/^[A-Za-z0-9._-]{3,100}$/),
        /** GEM_PACK: a plain pack whose extras are its first-purchase bonus; BUNDLE: a limited pack with cosmetics */
        kind: z.enum(STORE_PRODUCT_KINDS),
        label: z.string().min(1).max(30),
        /** one short line under the name */
        note: z.string().max(40).default(''),
        credits: int(0, 50),
        /** 汪鑽 on top of the SKU's own, within the purchase limit */
        bonusGems: int(0, 10_000).default(0),
        coins: int(0, 50_000).default(0),
        /** reference price in NT$, shown until the store answers with its own price; 0 = not shown */
        refTwd: int(0, 30_000).default(0),
        itemIds: z.array(z.string().regex(/^[a-z0-9_-]{3,60}$/)).max(8),
        passDays: int(0, 90),
        /** 0 = unlimited; past the limit a purchase still grants its SKU's 汪鑽 (the store charged) but no extras */
        purchaseLimit: int(0, 10),
      }),
    )
    .max(30)
    .refine((ps) => new Set(ps.map((p) => p.productId)).size === ps.length, { message: 'duplicate productId' })
    .refine((ps) => ps.every((p) => (p.kind === 'CLUB_PASS') === p.passDays > 0), {
      message: 'CLUB_PASS products need passDays > 0, other kinds 0',
    }),
  /** gem packs shown with the 推薦 badge (product ids) */
  recommendedProductIds: z.array(z.string().regex(/^[A-Za-z0-9._-]{3,100}$/)).max(3),
  /**
   * V7 rotating shop (flags.shopRotation): a deterministic selection from the published catalog for each Taipei day
   * and ISO week. It only chooses which existing items are featured; prices and availability stay the catalog's.
   */
  rotation: z.strictObject({
    dailySlots: int(0, 12),
    weeklySlots: int(0, 12),
    featuredSlots: int(0, 6),
    sections: z.strictObject({ daily: z.boolean(), weekly: z.boolean(), featured: z.boolean(), all: z.boolean() }),
    eligibleTypes: z
      .array(
        z.enum([
          'avatar',
          'frame',
          'nameplate',
          'title',
          'bundle',
          'emote_pack',
          'profile_background',
          'battle_background',
          'vs_banner',
          'answer_effect',
          'victory_animation',
          'tug_pet',
        ]),
      )
      .min(1),
    /** rotation seed version: changing it reshuffles future days without touching past selections */
    seed: int(1, 1_000_000),
    /**
     * Operations-ready §6: a real discount on some of today's picks. The shelf shows the catalog price and the lower
     * price, and the purchase charges the lower price for that Taipei day only; nothing is ever shown as a made-up
     * original price. 0 slots = no discounts.
     */
    dailyDiscountSlots: int(0, 6),
    dailyDiscountPct: int(0, 50),
  }),
});

export const EMOTE_IDS = ['surprised', 'sweat', 'clap', 'respect', 'cheer', 'gg'] as const;
export const EmotesSchema = z.strictObject({
  cooldownMs: ms(2, 60),
  perMatchCap: int(0, 30),
  allowedPhases: z.array(z.enum(['LOBBY', 'REVEAL'])).min(1),
  defaultIds: z.array(z.enum(EMOTE_IDS)).length(6),
});

export const UserSchema = z
  .strictObject({
    nicknameMin: int(1, 24),
    nicknameMax: int(1, 24),
    nicknameChangeCooldownMs: ms(0, 30 * 86_400),
    /** V7 direct paid nickname change (flags.paidRename): free changes before the price applies */
    freeNicknameChanges: int(0, 5),
    /** V7 price of each later change, in nicknameChangeCurrency (draft; Owner economy review) */
    nicknameChangePrice: int(1, 10_000),
    nicknameChangeCurrency: z.enum(['coins', 'gems']),
    /** V7 approved promotional discount on the change price, in percent */
    nicknameDiscountPct: int(0, 90),
    /** V7 temporary free-rename campaign: changes are free until this ISO time ('' = none) */
    freeRenameUntil: z.union([z.literal(''), z.string().datetime()]),
    /** words nobody may use in a name, on top of the built-in list (services/api nickname-filter.ts) */
    blockedNameWords: z.array(z.string().trim().min(1).max(20)).max(500).default([]),
  })
  .refine((u) => u.nicknameMin <= u.nicknameMax, { message: 'nicknameMin must be ≤ nicknameMax' });

/**
 * V7 player experience: wardrobe, presets, resource feedback, achievement hints, ranked progress and share cards.
 * Presentation only; nothing here changes ownership, prices, ratings or rewards.
 */
export const COSMETIC_SLOTS = [
  'avatar',
  'frame',
  'nameplate',
  'title',
  // operations-ready §5: drawn on the player's own screens (profile, match, answers, wins, emote picker)
  'emote_pack',
  'profile_background',
  'battle_background',
  'vs_banner',
  'answer_effect',
  'victory_animation',
  'tug_pet',
] as const;
export const SHARE_CARD_FIELDS = [
  'nickname',
  'avatar',
  'frame',
  'nameplate',
  'title',
  'level',
  'rank',
  'achievements',
  'collection',
] as const;
export const ExperienceSchema = z.strictObject({
  wardrobe: z.strictObject({
    /** equippable categories shown in the wardrobe, in order */
    slots: z.array(z.enum(COSMETIC_SLOTS)).min(1).max(COSMETIC_SLOTS.length),
    /** saved appearance presets per player (0 = presets off) */
    presetLimit: int(0, 10),
  }),
  feedback: z.strictObject({
    intensity: z.enum(['OFF', 'SUBTLE', 'STANDARD']),
    /** resource count-up duration */
    durationMs: int(300, 900),
    sound: z.boolean(),
  }),
  achievements: z.strictObject({
    /** near-completion cards on the achievements screen (0 = hidden) */
    nearCompletionLimit: int(0, 5),
    /** progress percentage from which an achievement counts as near completion */
    nearMinPct: int(10, 99),
    /** achievement ids that get the major-milestone celebration */
    milestoneIds: z.array(z.string().regex(/^[a-z0-9_.-]{2,64}$/)).max(30),
  }),
  shareCard: z.strictObject({
    /** public fields a player may include; anything private is never offered */
    fields: z.array(z.enum(SHARE_CARD_FIELDS)).min(1),
    templates: z.array(z.enum(['classic', 'night', 'campus'])).min(1),
  }),
});

export const LeaderboardSchema = z.strictObject({ cacheTtlS: int(15, 60), pageSize: int(10, 100) });

export const FlagsSchema = z.strictObject({
  purchases: z.boolean(),
  revive: z.boolean(),
  ranked: z.boolean(),
  rankedText: z.boolean(),
  rooms: z.boolean(),
  emotes: z.boolean(),
  officialOffers: z.boolean(),
  creditExchange: z.boolean(),
  /** Official mailbox (NEW-MAIL-*). Releases stored before it existed read it as false. */
  officialMail: z.boolean(),
  /** Rewarded-ad placements (2026Q4). Off for releases stored before it existed. */
  rewardedAds: z.boolean(),
  /** QuizMan 俱樂部月卡 (2026Q4). */
  clubPass: z.boolean(),
  /** 首儲大禮包 and the other bundle SKUs (2026Q4). */
  starterPack: z.boolean(),
  /** 每週補給 (2026Q4). */
  weeklySupply: z.boolean(),
  /** 今日進度 1/3/5 plays (2026Q4). */
  dailyPlays: z.boolean(),
  /** Friend rooms need one player to pay one Topic Challenge entry before start (Owner policy P3). */
  roomSharedEntry: z.boolean(),
  /** Category Survival (逛三園) friend-room mode (Owner policy P4). */
  categorySurvival: z.boolean(),
  /**
   * 極限攻防 (Quiz Duel, ADR 0036): typed ranked plays as alternating turns with one chess clock per player, and
   * friend rooms of two can choose it. On by default (Owner, 2026-12-18); releases stored before it read it as off.
   */
  quizDuel: z.boolean(),
  /**
   * Retention V3 (Owner approval 2026-12-12, issue #15): history windows of 14 days (solo, ranked) and 7 days (friend
   * rooms) with one shared 20-match limit, 7-day closed rooms, 14-day topic answer detail and a hard 30-day exposure
   * expiry. Shortens what the scheduler deletes, so it stays off until the backup, restore and activation gates in
   * docs/DATA_RETENTION_POLICY.md pass. Without migration 0038 the server keeps the earlier windows even when on.
   */
  retentionV3: z.boolean(),
  /** V5 Category Survival consensus voting for open categories (default off). */
  csConsensus: z.boolean(),
  /** V5 Category Survival host-authored custom categories (default off). */
  csCustomCategories: z.boolean(),
  /** V5 Community candidate answer collection pipeline (default off). */
  csCommunityCollection: z.boolean(),
  /** V5 Category Survival cooperative team mode (default off). */
  csCoopMode: z.boolean(),
  /** V5 Category Survival word chain mode (default off). */
  csWordChainMode: z.boolean(),
  /** V5 Anti-Repetition V2 long-term segmented bitmap exposure tracking (default off). */
  longTermExposure: z.boolean(),
  /** V5 Dynamic Home Screen Theme System (default off). */
  /**
   * AI questions go live without human review (Owner decision 2026-12-19, ADR 0038; development and closed testing
   * only). On: a question imported with origin AI_DRAFT and a text prompt is approved by the CMS right after the import
   * (reviewer "AI 自動上架", verified now) and the next published release carries it. AI questions are never
   * ranked-eligible, so ranked play and official leaderboards never draw them. Off (default): the CMS leaves AI rows
   * out of every release it builds and the API refuses a release that still contains one, so turning it off and
   * publishing removes all AI questions from play. Image questions stay drafts either way (picture rights).
   */
  aiQuestionsLive: z.boolean(),
  /**
   * ADR 0039: AI_DRAFT questions may also be ranked-eligible, multiple choice only (default off). Needs
   * aiQuestionsLive. Off: the CMS sends them as not ranked and the API refuses a release that says otherwise.
   */
  aiQuestionsRanked: z.boolean(),
  /** V5 Cosmetic Collections & bundles (default off). */
  cosmeticCollections: z.boolean(),
  /** V5 Dynamic Loading Screen Themes (default off). */
  /** V5 retention cleanup for new V5 tables (default off until backup/restore gates pass). */
  retentionV5: z.boolean(),
  /**
   * Self-issued redemption codes (ADR 0027, docs/REDEMPTION.md; default off). Turning it on in a production release
   * needs separate Owner authorization; the API also needs REDEMPTION_HMAC_KEYS. Android clients are always served;
   * iOS clients only while customRedeemIos is on.
   */
  customRedeem: z.boolean(),
  /**
   * iOS clients may redeem codes too (Owner decision 2026-12-18, ADR 0027 record; default on). Has no effect while
   * customRedeem is off. Turn it off to withdraw the iOS entry and route at once, for example if App Review objects.
   */
  customRedeemIos: z.boolean(),
  /** V7 Category Survival Challenge mode (provisional answers with a challenge window). */
  csChallenge: z.boolean(),
  /** V7 direct paid nickname change; off = the original one free change plus a free cooldown change. */
  paidRename: z.boolean(),
  /** V7 daily supply popup with the seven-day stamp card. */
  supplyPopup: z.boolean(),
  /** V7 rotating shop sections. */
  shopRotation: z.boolean(),
  /** V7 wardrobe and full-appearance try-on. */
  wardrobe: z.boolean(),
  /** V7 saved appearance presets. */
  appearancePresets: z.boolean(),
  /** V7 resource change feedback in the HUD. */
  hudFeedback: z.boolean(),
  /** V7 near-completion achievement hints. */
  achievementHints: z.boolean(),
  /** V7 ranked progress to the next tier and settlement highlights. */
  rankedProgress: z.boolean(),
  /** V7 shareable player card. */
  shareCard: z.boolean(),
  /**
   * Cosmetic art from the CMS (ADR 0029, docs/COSMETIC_ASSETS.md; default off). Needs the public cosmetic bucket,
   * its custom domain and migration 0056 first; payloads omit art while it is off.
   */
  cosmeticAssets: z.boolean(),
  /**
   * Friends: permanent friend codes, requests, presence and room invitations (ADR 0033, docs/SOCIAL_SYSTEM.md; default
   * off). Needs migration 0059; without it every social route answers FEATURE_UNAVAILABLE.
   */
  friends: z.boolean(),
  /**
   * 好友集結大作戰 referral binding and rewards (ADR 0033; default off). Rewards are only paid while an approved
   * referral campaign is ACTIVE, through the published reward mail it names.
   */
  referrals: z.boolean(),
  /**
   * Daily and weekly missions (operations-ready §3, docs/MISSIONS.md; default off). Needs migration 0060 and a release
   * that carries a mission pool; without either the missions routes answer FEATURE_UNAVAILABLE.
   */
  missions: z.boolean(),
  /**
   * Achievement rewards can be claimed (operations-ready §1; default off). Off: achievements unlock and show their
   * reward, but claiming answers FEATURE_UNAVAILABLE. Players who unlocked earlier claim once it is on.
   */
  achievementRewards: z.boolean(),
  /**
   * Opponent cosmetic sync (default off). On: room tickets carry the player's public cosmetics (avatar, frame,
   * nameplate, title, emote pack; item ids only) and the room shows them to the other players. Off: rooms carry
   * nicknames only, as before.
   */
  opponentCosmetics: z.boolean(),
  /**
   * Account Center in Settings for signed-in players (docs/AUTH_VERIFICATION.md; default off): lists the linked sign-in
   * methods, links another one to the same account and unlinks one while at least two remain. Off: Settings shows
   * the account type only, as before. Supabase Auth enforces every link and unlink; the flag only shows the screen.
   */
  accountCenter: z.boolean(),
});

export const ResourcesSchema = z.strictObject({
  displayNames: z.strictObject({
    play_credit: z.string().min(1).max(20),
    coins: z.string().min(1).max(20),
    gems: z.string().min(1).max(20),
  }),
  iconIds: z.strictObject({
    play_credit: z.string().regex(/^[a-z0-9_-]+$/),
    coins: z.string().regex(/^[a-z0-9_-]+$/),
    gems: z.string().regex(/^[a-z0-9_-]+$/),
  }),
});

export const UiSchema = z.strictObject({
  examStamp: z.boolean(),
  reportCard: z.boolean(),
  stickerGridPerRow: int(5, 20),
  homeCards: z.array(z.enum(['classic', 'topics', 'ranked', 'room', 'shop', 'announcement'])).min(1),
  answerModeLabels: answerModeRecord(z.string().min(1).max(20)),
});

export const PresentationSchema = z.strictObject({
  audioDefault: z.boolean(),
  hapticsDefault: z.boolean(),
  feverTiers: z.tuple([int(2, 10), int(3, 20)]),
  soundAssetIds: z.array(z.string().regex(/^[a-z0-9_-]+$/)).max(20),
});

/**
 * Player-facing reaction lines (答對、答錯、連對、Fever、過關、勝利、敗北、平手、成就). Display only: shown after the
 * server has judged or revealed, never while a question is open, and never part of scoring or timing. Content team
 * edits them in Directus (ka_config#copy); each publish is a new config version, and `deckVersion` names the deck.
 */
export const FEEDBACK_CATEGORIES = [
  'correct',
  'wrong',
  'streak',
  'fever',
  'clear',
  'win',
  'lose',
  'draw',
  'achievement',
] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
// short plain text: no links, markup or control characters
const FeedbackLine = z
  .string()
  .min(1)
  .max(24)
  .regex(/^[^<>\n\r\t]+$/)
  .refine((t) => !/https?:|www\./i.test(t), 'no links');
const feedbackLines = z.array(FeedbackLine).min(1).max(40);
export const CopySchema = z.strictObject({
  deckVersion: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,31}$/),
  feedback: z.strictObject(
    Object.fromEntries(FEEDBACK_CATEGORIES.map((c) => [c, feedbackLines])) as Record<
      FeedbackCategory,
      typeof feedbackLines
    >,
  ),
});

export const OpsSchema = z.strictObject({ projectionIntervalS: int(30, 600), projectionBatchSize: int(100, 1000) });

/**
 * Category Survival (逛三園) friend-room mode (spec §23, Owner policy P4). Rules only; the mode stays off behind
 * flags.categorySurvival. A started game keeps the values it started with (the room pins its release).
 */
export const SurvivalSchema = z
  .strictObject({
    /** turn lengths the host may pick (spec §23.3: 10/15/20/30 s) */
    turnSecondsOptions: z.array(z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(30)])).min(1),
    defaultTurnSeconds: z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(30)]),
    /** never above room.maxPlayers (checked when a room is created); the engine supports 2–8 */
    maxPlayers: int(2, 8),
    /** category reveal before the first turn; the first player's clock starts after it */
    revealMs: ms(1, 10),
    /** rejected submissions per turn before more are refused (the player is not eliminated for it) */
    maxAttemptsPerTurn: int(1, 50),
    /** minimum gap between two submissions from one player */
    minSubmitGapMs: int(100, 2000),
    /** hard cap on accepted answers per game; reaching it ends the game as a shared result */
    maxAcceptedAnswers: int(20, 1000),
    /** longest answer text accepted from a client, in characters */
    maxAnswerChars: int(4, 64),
    /** V5 consensus vote window in seconds (A05, default 8s) */
    voteSeconds: int(4, 20),
    /** V5 max consensus votes allowed per turn (A05, default 2) */
    maxVotesPerTurn: int(1, 5),
    /** V5 hard maximum match duration in ms so open-set games never run indefinitely (A11, default 15 min) */
    maxMatchMs: ms(60, 3600),
    /** V5 speed-mode turn duration in seconds (A11, default 6s) */
    speedTurnSeconds: int(3, 10),
    /** V5 cooperative mode configurable answer targets (A11, default 30/50/100) */
    coopTargetOptions: z.array(int(10, 300)).min(1).max(6),
    /** V7 provisional challenge window in seconds (Challenge mode, default 4s) */
    challengeSeconds: int(2, 15),
    /** V7 vote policy: strict majority of the frozen eligible voters, or everyone */
    votePolicy: z.enum(['MAJORITY', 'UNANIMOUS']),
    /** V7 final duels in system categories use the official bank only (no single-opponent veto) */
    duelStrict: z.boolean(),
    /** V7 two-player custom disputes a player may turn into a turn skip */
    maxDisputeSkipsPerPlayer: int(0, 5),
    /** V7 disputes in one two-player custom match before it ends as an agreed draw */
    maxDisputesPerMatch: int(2, 20),
    /** V7 queue unchallenged acceptances as weak candidate evidence */
    collectUnchallenged: z.boolean(),
    /** V7 validation mode preselected when a room is created */
    defaultValidationMode: z.enum(['SYSTEM_STRICT', 'SYSTEM_CONSENSUS', 'SYSTEM_CHALLENGE', 'CUSTOM_CATEGORY']),
    /** V7 independent player groups after which a community candidate is marked for priority review */
    candidateReviewGroups: int(1, 20),
  })
  .superRefine((v, ctx) => {
    if (!v.turnSecondsOptions.includes(v.defaultTurnSeconds))
      ctx.addIssue({
        code: 'custom',
        message: 'default turn length must be one of the options',
        path: ['defaultTurnSeconds'],
      });
  });

/**
 * Cosmetic art delivery (ADR 0029). The hard byte limit per variant is code (cosmetics/registry.ts); `budgets` only
 * tunes the target and warning sizes the CMS shows, and can never exceed the hard limit. Missing entries use the
 * registry defaults.
 */
export const CosmeticsSchema = z.strictObject({
  /** https origin of the public cosmetic bucket; must be an allowlisted host the app accepts */
  cdnBaseUrl: z
    .string()
    .max(200)
    .refine(isAllowedCosmeticCdn, 'must be https://quizman-cdn.codegi.org (the only host the app accepts)'),
  /** prefetch the next shop page's list images on Wi-Fi or when the player allows it on mobile data */
  prefetchNextPage: z.boolean(),
  budgets: z
    .record(
      z.string().regex(/^[a-z_]{1,32}$/),
      z.record(
        z.string().regex(/^[a-z_]{1,32}$/),
        z.strictObject({ targetBytes: z.number().int().min(1), warnBytes: z.number().int().min(1) }),
      ),
    )
    .superRefine((b, ctx) => {
      for (const message of cosmeticBudgetProblems(b)) ctx.addIssue({ code: 'custom', message });
    }),
});

/**
 * Friends, presence, room invitations and the referral binding window (ADR 0033). Limits only: reward amounts are
 * never configuration, they are the published reward mail a referral campaign names (docs/SOCIAL_SYSTEM.md).
 */
export const SocialSchema = z
  .strictObject({
    /** friends per player; a request that would pass it is refused for both sides */
    maxFriends: int(10, 1000),
    /** open requests one player may have sent and not yet had answered */
    maxPendingOutgoing: int(5, 200),
    /** an unanswered request expires after this many days */
    requestExpiryDays: int(1, 90),
    /** friend requests one player may send per day (rate limit) */
    requestsPerDay: int(5, 200),
    /** friend code lookups per player per hour (stops code enumeration) */
    lookupsPerHour: int(5, 200),
    /** presence older than this reads as offline */
    presenceTtlS: int(60, 900),
    /** the server writes a player's presence at most once per this interval, whatever the app sends */
    presenceWriteIntervalS: int(30, 600),
    /** a friend room invitation expires after this */
    inviteTtlS: int(60, 1800),
    /** room invitations one player may send per hour */
    invitesPerHour: int(5, 200),
    /** rows per page in friend lists */
    pageSize: int(10, 100),
    /** days after account creation in which a player may still enter an invite code (server time) */
    referralLateEntryDays: int(0, 30),
    /** invite code previews and bind attempts per player per day */
    referralBindAttemptsPerDay: int(1, 50),
  })
  .superRefine((v, ctx) => {
    if (v.presenceWriteIntervalS >= v.presenceTtlS)
      ctx.addIssue({
        code: 'custom',
        message: 'presence must be written more often than it expires',
        path: ['presenceWriteIntervalS'],
      });
  });

/**
 * Daily and weekly missions (operations-ready §3, docs/MISSIONS.md). The mission pool itself is release content (CMS
 * ka_missions); these are the board sizes, the chests and the weekly designated cosmetics.
 */
export const MissionsSchema = z.strictObject({
  dailyCount: int(1, 5),
  weeklyCount: int(1, 5),
  /** finished missions that open the chest of a board; what is left on the board still pays its own reward */
  chestNeeds: int(1, 5).default(2),
  /** paid once when enough daily missions of the day are complete */
  dailyChest: RewardSpecZ,
  /** the daily chest's luck: chances in percent that its 柯基幣 are paid several times over; shown to the player */
  dailyChestLuck: z
    .array(z.strictObject({ times: int(2, 10), pct: int(1, 50) }))
    .max(3)
    .refine((l) => l.reduce((n, x) => n + x.pct, 0) <= 100, 'chances add up to more than 100')
    .default([
      { times: 5, pct: 5 },
      { times: 2, pct: 25 },
    ]),
  /** paid once when enough weekly missions of the week are complete, together with the designated cosmetic */
  weeklyChest: RewardSpecZ,
  /**
   * Fixed rotation, not a lottery: week n of the year gives weeklyDesignatedItems[n % length]. A player who already
   * owns that week's item gets weeklyDuplicateCoins instead.
   */
  weeklyDesignatedItems: z.array(z.string().regex(/^[a-z0-9_-]{1,64}$/)).max(52),
  weeklyDuplicateCoins: int(0, 5_000),
  /** board seed version: changing it changes boards dealt from the next period on */
  seed: int(1, 1_000_000),
});

/**
 * Sign-in presentation (docs/AUTH_VERIFICATION.md). Display only and never a security boundary: a hidden button
 * does not disable a provider. Providers are switched on or off in Supabase Auth by the Owner, and the server
 * rules for guests (no 汪鑽, no ranked, SSO before buying) are fixed in code and cannot be configured here.
 */
export const AuthSchema = z.strictObject({
  /** sign-in buttons on the welcome screen (Apple shows on iOS only); at least one must stay visible */
  providers: z
    .strictObject({
      apple: z.boolean(),
      google: z.boolean(),
      facebook: z.boolean(),
      email: z.boolean(),
      guest: z.boolean(),
    })
    .refine((p) => Object.values(p).some(Boolean), { message: 'at least one sign-in button' }),
  /**
   * The bind reminder for guests (Owner rule 2026-12-11: every launch). minHoursBetween 0 shows it on every launch;
   * a larger value waits that long after the player last closed it on this device.
   */
  linkReminder: z.strictObject({ enabled: z.boolean(), minHoursBetween: int(0, 720) }),
});

/**
 * 極限攻防 (Quiz Duel) rules (ADR 0036). Every number is a draft the Owner tunes after real matches; a started match
 * keeps the values of the release it was created with. Paid time, hints and revives do not exist in this mode.
 */
export const QuizDuelSchema = z
  .strictObject({
    /** each player's clock at the start of every leg */
    initialSeconds: int(10, 600),
    wrongPenaltySeconds: int(0, 30),
    skipPenaltySeconds: int(0, 60),
    /** wrong answers on one question before it is replaced at no extra cost */
    maxWrongPerQuestion: int(1, 10),
    /** Maximum legs. Three enables best of three. */
    legs: int(1, 3),
    deciderSeconds: int(10, 600).default(30),
    coinFlipMs: int(0, 10000).default(3600),
    /** paused hand-over between turns (question loading and animation never cost time) */
    handoffMs: int(0, 5_000),
    /** paused break between legs */
    legBreakMs: int(0, 15_000),
    /** questions frozen in the match plan; both streams together. A used-up stream ends the match on the clocks. */
    planQuestions: int(20, 120),
    /** difficulty mix of the plan, in percent */
    difficultyWeights: z.strictObject({ EASY: int(0, 100), NORMAL: int(0, 100), HARD: int(0, 100) }),
    /** friend rooms of exactly two players may choose 極限攻防 for typed answers */
    friendRooms: z.boolean(),
    /**
     * Ranked 極限攻防: each player picks one topic tagged `duel`; leg 1 plays the first player's pick, leg 2 the
     * second's, and a deciding leg a topic the server draws (Owner, 2026-12-18; ADR 0037). Friend rooms keep the
     * host's topics.
     */
    rankedTopicPick: z.boolean().default(true),
    /** seconds both players have to pick; a missing pick is drawn at random by the server */
    topicPickSeconds: int(5, 60).default(20),
    /** questions planned per leg in a topic-pick match (three legs stay within the 120-question plan limit) */
    topicLegQuestions: int(20, 40).default(40),
    /**
     * Answers are judged by key word: naming the answer is enough (台北101, 101, 101大樓 all name 台北101). At most this
     * many characters may surround the matched word, so voice input passes and a list of guesses does not (Owner,
     * 2026-12-19).
     */
    keywordSlack: int(0, 20).default(8),
  })
  .superRefine((r, ctx) => {
    const shortest = r.legs === 3 ? Math.min(r.initialSeconds, r.deciderSeconds) : r.initialSeconds;
    if (r.wrongPenaltySeconds >= shortest)
      ctx.addIssue({
        code: 'custom',
        message: 'wrong penalty must be shorter than the clock',
        path: ['wrongPenaltySeconds'],
      });
    if (r.skipPenaltySeconds >= shortest)
      ctx.addIssue({
        code: 'custom',
        message: 'skip penalty must be shorter than the clock',
        path: ['skipPenaltySeconds'],
      });
    const w = r.difficultyWeights;
    if (w.EASY + w.NORMAL + w.HARD !== 100)
      ctx.addIssue({ code: 'custom', message: 'difficulty weights must add up to 100', path: ['difficultyWeights'] });
  });

export const GameConfigSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    global: GlobalSchema,
    classic: ClassicSchema,
    topic: TopicSchema,
    pvp: PvpSchema,
    room: RoomSchema,
    matchmaking: MatchmakingSchema,
    ranked: RankedSchema,
    rating: RatingSchema,
    tiers: TierSchema,
    xp: XpSchema,
    rewards: RewardsSchema,
    credits: CreditsSchema,
    pool: PoolSchema,
    text: TextSchema,
    shop: ShopSchema,
    emotes: EmotesSchema,
    user: UserSchema,
    leaderboard: LeaderboardSchema,
    flags: FlagsSchema,
    resources: ResourcesSchema,
    ui: UiSchema,
    presentation: PresentationSchema,
    copy: CopySchema,
    ops: OpsSchema,
    survival: SurvivalSchema,
    experience: ExperienceSchema,
    cosmetics: CosmeticsSchema,
    social: SocialSchema,
    missions: MissionsSchema,
    auth: AuthSchema,
    quizDuel: QuizDuelSchema,
  })
  .superRefine((c, ctx) => {
    if (c.ranked.scoringVersion !== 'launch-v1') return;
    for (const mode of ['mc', 'text'] as const) {
      if (c.pvp[mode].climaxTenths.some((m) => m > 10))
        ctx.addIssue({
          code: 'custom',
          message: 'launch scoring has no multipliers',
          path: ['pvp', mode, 'climaxTenths'],
        });
    }
  });

export type GameConfig = z.infer<typeof GameConfigSchema>;

/**
 * The 汪鑽 ladder: [汪鑽, NT$, first-purchase bonus]. One step per picture of the seven delivered ones, each step more
 * 汪鑽 per NT$ than the one before (3.0 up to 4.6). The four small packs pay double the first time; the big ones pay a
 * smaller first bonus, so one purchase never empties the shop. docs/MONETIZATION_PLAN.md has the reasoning.
 */
export const GEM_LADDER = [
  [100, 33, 100],
  [330, 100, 330],
  [600, 170, 600],
  [1250, 330, 1250],
  [2700, 670, 1350],
  [7200, 1690, 2200],
  [15000, 3290, 3000],
] as const;

/**
 * Launch store products (Owner 2026-12-22: a first-purchase pack and a monthly pass that are clearly worth it). `gems`
 * is the SKU's own 汪鑽 (ka_store_skus), everything else is the extra. No random contents, no crossed-out prices.
 */
export const DEFAULT_STORE_PRODUCTS: readonly {
  productId: string;
  kind: StoreProductKind;
  label: string;
  note: string;
  gems: number;
  bonusGems: number;
  coins: number;
  credits: number;
  itemIds: readonly string[];
  passDays: number;
  purchaseLimit: number;
  refTwd: number;
}[] = [
  {
    productId: 'quizman.starter.icebreaker',
    kind: 'STARTER',
    label: '首儲大禮包',
    note: '黃金獵犬、頭像框和稱號只在這裡拿得到',
    gems: 150,
    bonusGems: 150,
    coins: 3000,
    credits: 15,
    itemIds: ['tug-pet-golden', 'frame-geo-neon-corgi', 'title-quiz-buddy'],
    passDays: 0,
    purchaseLimit: 1,
    refTwd: 33,
  },
  {
    productId: 'quizman.club.30d',
    kind: 'CLUB_PASS',
    label: '俱樂部月卡',
    note: '黑貓只送給俱樂部成員',
    gems: 100,
    bonusGems: 200,
    coins: 0,
    credits: 0,
    itemIds: ['tug-pet-cat-black'],
    passDays: 30,
    purchaseLimit: 0,
    refTwd: 150,
  },
  {
    // the only product that can be bought again and again besides the plain packs: 柯基幣 for the rare shelf
    productId: 'quizman.pack.cafe',
    kind: 'BUNDLE',
    label: '咖啡廳野餐籃',
    note: '缺柯基幣就買這個，可以重複買',
    gems: 200,
    bonusGems: 0,
    coins: 2500,
    credits: 10,
    itemIds: [],
    passDays: 0,
    purchaseLimit: 0,
    refTwd: 100,
  },
  {
    productId: 'quizman.pack.pals',
    kind: 'BUNDLE',
    label: '夥伴出場包',
    note: '一狗一貓一起上場',
    gems: 600,
    bonusGems: 0,
    coins: 2000,
    credits: 5,
    itemIds: ['tug-pet-samoyed', 'tug-pet-cat-calico'],
    passDays: 0,
    purchaseLimit: 1,
    refTwd: 170,
  },
  {
    productId: 'quizman.pack.collector',
    kind: 'BUNDLE',
    label: '夜市豐收籃',
    note: '三隻夥伴加滿滿汪鑽',
    gems: 1250,
    bonusGems: 350,
    coins: 6000,
    credits: 20,
    itemIds: ['tug-pet-dalmatian', 'tug-pet-husky', 'tug-pet-cat-tabby'],
    passDays: 0,
    purchaseLimit: 1,
    refTwd: 330,
  },
  {
    productId: 'quizman.pack.royal',
    kind: 'BUNDLE',
    label: '皇家典藏箱',
    note: '兩件傳說造型只在這裡拿得到',
    gems: 2700,
    bonusGems: 900,
    coins: 10_000,
    credits: 30,
    itemIds: ['frame-legendary-156', 'nameplate-legendary-190'],
    passDays: 0,
    purchaseLimit: 1,
    refTwd: 670,
  },
  ...GEM_LADDER.map(([gems, refTwd, bonusGems]) => ({
    productId: `quizman.gems.${gems}`,
    kind: 'GEM_PACK' as const,
    label: `汪鑽 ${gems.toLocaleString('en-US')}`,
    note: '',
    gems,
    bonusGems,
    coins: 0,
    credits: 0,
    itemIds: [],
    passDays: 0,
    purchaseLimit: 1,
    refTwd,
  })),
];

export const DEFAULT_CONFIG: GameConfig = {
  schemaVersion: 1,
  global: {
    locales: ['zh-TW'],
    regions: ['TW'],
    rewardTimezone: 'Asia/Taipei',
    modeEnabled: { CLASSIC: true, TOPIC: true, ROOM: true, RANKED: true },
    answerModeAvailability: {
      CLASSIC: { MULTIPLE_CHOICE: true, TEXT_ENTRY: true },
      TOPIC: { MULTIPLE_CHOICE: true, TEXT_ENTRY: true },
      ROOM: { MULTIPLE_CHOICE: true, TEXT_ENTRY: true },
      RANKED: { MULTIPLE_CHOICE: true, TEXT_ENTRY: true },
    },
    maintenance: false,
    minClientVersion: '1.0.0',
    minProtocol: 1,
  },
  classic: { ...DEFAULT_CLASSIC_RULES, textComboScores: false },
  topic: { ...DEFAULT_TOPIC_RULES, enabledAnswerModesDefault: { MULTIPLE_CHOICE: true, TEXT_ENTRY: false } },
  pvp: {
    mc: { ...LAUNCH_MC_RULES, questionCount: 10 },
    text: { ...LAUNCH_TEXT_RULES, questionCount: 10 },
    tiePolicy: 'DRAW',
    validAnswerRatioPct: 60,
    rematchRewardLimit: 2,
  },
  room: {
    minPlayers: 2,
    maxPlayers: 12,
    allowedQuestionCounts: [10, 15, 20, 30],
    allowedTimesMs: { MULTIPLE_CHOICE: [10_000, 15_000, 20_000, 30_000], TEXT_ENTRY: [20_000, 25_000, 30_000, 40_000] },
    defaultTimeMs: { MULTIPLE_CHOICE: 15_000, TEXT_ENTRY: 25_000 },
    textSpeedReferenceMs: 25_000,
    visibilityDefault: 'private',
    lobbyTtlMs: 600_000,
    hostTransferMs: 30_000,
    reconnectGraceMs: 30_000,
    countdownMs: 3_000,
    revealMs: 3_000,
    comboClimaxDefault: true,
    finalBonusDefault: true,
    textSpeedEnabledDefault: true,
    pressure: { enabled: false, minElapsedMs: 12_000, remainingMs: 8_000 },
    inviteTtlMs: 3_600_000,
  },
  matchmaking: { ...DEFAULT_MATCHMAKING_RULES, rivals: DEFAULT_RIVALS },
  ranked: {
    timezone: 'Asia/Taipei',
    scoringVersion: 'launch-v1',
    schedule: {
      MULTIPLE_CHOICE: { alwaysOpen: true, windows: [] },
      // Owner, 2026-12-31: 極限攻防 is open all day too
      TEXT_ENTRY: { alwaysOpen: true, windows: [] },
    },
    categoryWeights: { ...RANKED_CATEGORY_WEIGHTS },
    difficultyWeights: { ...RANKED_DIFFICULTY_WEIGHTS },
    minUniquePerMode: 600,
  },
  rating: { ...DEFAULT_RATING_RULES, performance: DEFAULT_PERFORMANCE_RULES },
  tiers: { ...DEFAULT_TIER_RULES },
  xp: { ...DEFAULT_XP_RULES },
  rewards: {
    questionReportGems: 15,
    dailyChests: 3,
    dailyChestCoins: 300,
    rankedWin: 60,
    rankedDraw: 30,
    rankedLoss: 10,
    rankedDailyCap: 300,
    rankedChests: {
      firstWinCoins: 50,
      bronze: { coins: 100, gems: 4 },
      silver: { coins: 200, gems: 8 },
      gold: { coins: 300, gems: 12 },
      repeat: { coins: 60, gems: 1 },
    },
    friendMatch: 5,
    tenCoinsPerCorrect: 2,
    tenExtraCoinsPerCorrect: 1,
    tenFastCoins: 2,
    tenAccuracy: [...DEFAULT_TEN_ACCURACY],
    season: DEFAULT_SEASON_REWARDS,
    friendWin: 20,
    friendDailyCap: 60,
    firstThreeStarCredit: { enabled: true, amount: 1, dailyCap: 2 },
    weeklySupply: {
      days: [
        { coins: 50, gems: 0, credits: 0 },
        { coins: 0, gems: 0, credits: 2 },
        { coins: 80, gems: 0, credits: 0 },
        { coins: 0, gems: 5, credits: 0 },
        { coins: 100, gems: 0, credits: 0 },
        { coins: 0, gems: 0, credits: 3 },
        { coins: 150, gems: 10, credits: 0 },
      ],
    },
    dailyPlays: {
      tiers: [
        { plays: 1, coins: 20, credits: 0 },
        { plays: 3, coins: 0, credits: 1 },
        { plays: 5, coins: 60, credits: 0 },
      ],
    },
    streakBreaker: { minOpponentStreak: 3, coins: 20 },
    supplyPopup: { maxPerDay: 1, deferToAnnouncements: true },
  },
  credits: {
    ...DEFAULT_CREDIT_POLICY,
    levelUpGrant: 3,
    entryCost: { CLASSIC: 1, TOPIC: 1, DAILY: 1, ROOM: 0, RANKED: 0, TUTORIAL: 0 },
    exchangeOffers: [
      { id: 'credit-coins-100', currency: 'coins', price: 100, credits: 1, perDay: 5 },
      { id: 'credit-gems-5', currency: 'gems', price: 5, credits: 1, perDay: 30 },
    ],
  },
  pool: {
    recentGlobal: 50,
    recentPerTopic: 30,
    minPerTierFloor: 30,
    minPerTierFactor: 3,
    classicCategoryCap: 2,
    classicMaxConsecutive: 2,
    familyDedup: true,
    classicAdjacentFallback: true,
    selectionAlgorithm: 'v1',
    verificationDays: { volatile: 90, stable: 365 },
    minStatsN: 100,
    mediaWeights: {
      MULTIPLE_CHOICE: { TEXT: 60, IMAGE: 20, IMAGE_TEXT: 20 },
      TEXT_ENTRY: { TEXT: 30, IMAGE: 40, IMAGE_TEXT: 30 },
    },
  },
  text: {
    maxScalars: 64,
    maxBytes: 256,
    defaultProfile: 'default-v1',
    allowedProfiles: ['default-v1', 'strict-v1', 'nfc-loose-v1'],
    hints: { categoryLabel: true, lengthHint: true, firstCharInPractice: true, firstCharInRanked: false },
  },
  shop: {
    quoteTtlMs: 60_000,
    ads: {
      provider: 'none',
      sessionTtlMs: 900_000,
      placements: {
        reviveClassic: { perDay: 1 },
        sparksRecharge: { credits: 2, perDay: 5 },
        resultCoinsDouble: { maxBonus: 100, perDay: 3 },
        shopDailyGems: { gems: 3, perDay: 1 },
        shopFreeCoins: { coins: 60, cooldownMs: 10_800_000, perDay: 3 },
      },
    },
    iap: { enabled: true },
    clubPass: { dailyGems: 30, dailyCoins: 100, sparksCapBonus: 5 },
    products: DEFAULT_STORE_PRODUCTS.map(({ gems: _, ...p }) => ({ ...p, itemIds: [...p.itemIds] })),
    recommendedProductIds: ['quizman.gems.600'],
    rotation: {
      dailySlots: 12,
      weeklySlots: 12,
      featuredSlots: 4,
      sections: { daily: true, weekly: true, featured: true, all: true },
      eligibleTypes: [
        'avatar',
        'frame',
        'nameplate',
        'title',
        'bundle',
        'emote_pack',
        'profile_background',
        'battle_background',
        'vs_banner',
        'answer_effect',
        'victory_animation',
        'tug_pet',
      ],
      seed: 1,
      dailyDiscountSlots: 0,
      dailyDiscountPct: 0,
    },
  },
  emotes: { cooldownMs: 3_000, perMatchCap: 12, allowedPhases: ['LOBBY', 'REVEAL'], defaultIds: [...EMOTE_IDS] },
  user: {
    nicknameMin: 2,
    nicknameMax: 16,
    nicknameChangeCooldownMs: 86_400_000,
    freeNicknameChanges: 2,
    nicknameChangePrice: 30,
    nicknameChangeCurrency: 'gems',
    nicknameDiscountPct: 0,
    freeRenameUntil: '',
    blockedNameWords: [],
  },
  leaderboard: { cacheTtlS: 30, pageSize: 50 },
  flags: {
    purchases: true,
    revive: true,
    ranked: true,
    rankedText: true,
    rooms: true,
    emotes: true,
    officialOffers: true,
    creditExchange: true,
    officialMail: true,
    rewardedAds: true,
    clubPass: true,
    starterPack: true,
    weeklySupply: true,
    dailyPlays: true,
    roomSharedEntry: false,
    categorySurvival: false,
    quizDuel: true,
    retentionV3: false,
    csConsensus: false,
    csCustomCategories: false,
    csCommunityCollection: false,
    csCoopMode: false,
    csWordChainMode: false,
    longTermExposure: false,
    aiQuestionsLive: false,
    aiQuestionsRanked: true,
    cosmeticCollections: false,
    retentionV5: false,
    customRedeem: false,
    customRedeemIos: true,
    csChallenge: false,
    paidRename: false,
    supplyPopup: true,
    shopRotation: true,
    wardrobe: true,
    appearancePresets: true,
    hudFeedback: true,
    achievementHints: true,
    rankedProgress: true,
    shareCard: true,
    cosmeticAssets: false,
    friends: false,
    referrals: false,
    missions: false,
    achievementRewards: true,
    opponentCosmetics: false,
    accountCenter: false,
  },
  resources: {
    displayNames: { play_credit: '靈感', coins: '柯基幣', gems: '汪鑽' },
    iconIds: { play_credit: 'spark', coins: 'corgi-coin', gems: 'woof-gem' },
  },
  ui: {
    examStamp: true,
    reportCard: true,
    stickerGridPerRow: 10,
    homeCards: ['classic', 'topics', 'ranked', 'room', 'shop', 'announcement'],
    answerModeLabels: { MULTIPLE_CHOICE: '選擇題', TEXT_ENTRY: '打字快答' },
  },
  presentation: {
    audioDefault: true,
    hapticsDefault: true,
    feverTiers: [3, 5],
    soundAssetIds: ['do', 're', 'mi', 'fa', 'sol', 'neutral', 'stamp', 'chalk'],
  },
  copy: {
    deckVersion: '2026-12-11.1',
    feedback: {
      correct: ['這題穩了', '懂喔！', '太神啦', '反應有夠快', '這你也知道？', '答得漂亮', '有料喔', '穩穩拿下'],
      wrong: ['差一點點', '沒事，下一題', '這題有陷阱啦', '記起來就是你的了', '下一題扳回來', '這題比較冷門'],
      streak: ['手感來了', '連對停不下來', '這波很順', '越答越順'],
      fever: ['燒起來了', '火力全開', '現在誰都擋不住', '速度跟上了'],
      clear: ['這關拿下', '輕鬆過關', '穩穩過關', '下一關也交給你'],
      win: ['不服？來考考我啊！', '這場是你的', '實力說話', '懂得多，也答得快'],
      lose: ['輸一場而已，再來', '下一場討回來', '差一點就是你的', '對手今天手感好'],
      draw: ['平手！再一場分高下', '勢均力敵', '這場不分上下'],
      achievement: ['解鎖新成就', '又多一個勳章', '收藏又多一個'],
    },
  },
  ops: { projectionIntervalS: 60, projectionBatchSize: 500 },
  survival: {
    turnSecondsOptions: [10, 15, 20, 30],
    defaultTurnSeconds: 15,
    maxPlayers: 8,
    revealMs: 3_000,
    maxAttemptsPerTurn: 12,
    minSubmitGapMs: 250,
    maxAcceptedAnswers: 400,
    maxAnswerChars: 32,
    voteSeconds: 5,
    maxVotesPerTurn: 2,
    maxMatchMs: 900_000,
    speedTurnSeconds: 6,
    coopTargetOptions: [30, 50, 100],
    challengeSeconds: 4,
    votePolicy: 'MAJORITY',
    duelStrict: true,
    maxDisputeSkipsPerPlayer: 2,
    maxDisputesPerMatch: 6,
    collectUnchallenged: false,
    defaultValidationMode: 'SYSTEM_CHALLENGE',
    candidateReviewGroups: 3,
  },
  experience: {
    wardrobe: {
      slots: [
        'avatar',
        'frame',
        'nameplate',
        'title',
        'emote_pack',
        'profile_background',
        'battle_background',
        'vs_banner',
        'answer_effect',
        'victory_animation',
        'tug_pet',
      ],
      presetLimit: 3,
    },
    feedback: { intensity: 'STANDARD', durationMs: 500, sound: true },
    achievements: { nearCompletionLimit: 3, nearMinPct: 60, milestoneIds: [] },
    shareCard: {
      fields: ['nickname', 'avatar', 'frame', 'nameplate', 'title', 'level', 'rank', 'achievements', 'collection'],
      templates: ['classic', 'night', 'campus'],
    },
  },
  cosmetics: { cdnBaseUrl: COSMETIC_DEFAULT_CDN, prefetchNextPage: true, budgets: defaultCosmeticBudgets() },
  social: {
    maxFriends: 200,
    maxPendingOutgoing: 50,
    requestExpiryDays: 30,
    requestsPerDay: 30,
    lookupsPerHour: 30,
    presenceTtlS: 180,
    presenceWriteIntervalS: 120,
    inviteTtlS: 600,
    invitesPerHour: 30,
    pageSize: 50,
    referralLateEntryDays: 7,
    referralBindAttemptsPerDay: 10,
  },
  missions: {
    dailyCount: 3,
    weeklyCount: 3,
    chestNeeds: 2,
    dailyChest: { coins: 100, gems: 2 },
    dailyChestLuck: [
      { times: 5, pct: 5 },
      { times: 2, pct: 25 },
    ],
    weeklyChest: { coins: 200, gems: 20 },
    weeklyDesignatedItems: [
      'avatar-corgi-commuter',
      'frame-city-night',
      'nameplate-knowledge-light',
      'profile-bg-taipei-dusk',
      'answer-effect-paw-pop',
      'vs-banner-spotlight-duel',
      'emote-pack-buzzer-moments',
      'victory-corgi-jump',
      'title-weekly-champion',
    ],
    weeklyDuplicateCoins: 300,
    seed: 1,
  },
  auth: {
    // Facebook stays hidden until Meta business verification is done (Owner, 2026-12-31); email until its mail sender is
    // set up (ADR 0049)
    providers: { apple: true, google: true, facebook: false, email: false, guest: true },
    linkReminder: { enabled: true, minHoursBetween: 0 },
  },
  quizDuel: {
    initialSeconds: 60,
    wrongPenaltySeconds: 2,
    skipPenaltySeconds: 4,
    maxWrongPerQuestion: 3,
    legs: 3,
    deciderSeconds: 30,
    coinFlipMs: 3600,
    handoffMs: 1_500,
    legBreakMs: 4_000,
    planQuestions: 60,
    difficultyWeights: { EASY: 50, NORMAL: 40, HARD: 10 },
    friendRooms: true,
    rankedTopicPick: true,
    topicPickSeconds: 20,
    topicLegQuestions: 40,
    keywordSlack: 8,
  },
};

/** Retired keys (plan §19.7) — refuse instead of silently ignoring. */
export const RETIRED_KEYS = [
  'reward.chest.probabilities',
  'reward.revived_chest_fixed',
  'credit.chest_eligibility',
  'arcade_animation',
  // 極限攻防 draws every typed question of its topics, picture or text (ADR 0041): no switch
  'quizDuel.imageOnly',
] as const;
