/**
 * REST contracts (plan §09, §09.1, §09.2). All request schemas are strict: unknown fields rejected.
 * Clients never send score, rank, balances, actor or role.
 */
import { z } from 'zod';

export const AnswerModeZ = z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']);
export const DifficultyZ = z.enum(['EASY', 'NORMAL', 'HARD']);
export const PromptTypeZ = z.enum(['TEXT', 'IMAGE', 'IMAGE_TEXT']);
export const SoloModeZ = z.enum(['CLASSIC', 'TOPIC']);
export const uuid = z.string().uuid();

export const ResponseEnvelope = <T extends z.ZodType>(data: T) =>
  z.object({
    data: data.nullable(),
    error: z
      .object({ code: z.string(), message: z.string(), details: z.record(z.string(), z.unknown()).optional() })
      .nullable(),
    request_id: z.string(),
    server_time: z.string(),
  });

// ---------- public question DTO (discriminated union; never contains answers) ----------
const MediaZ = z.object({
  url: z.string().url(),
  width: z.number().int(),
  height: z.number().int(),
  alt: z.string().max(200),
  mediaVersion: z.string(),
});
const QuestionBase = z.object({
  questionId: uuid,
  variantId: uuid,
  questionIndex: z.number().int().min(0),
  promptType: PromptTypeZ,
  promptText: z.string().optional(),
  media: MediaZ.optional(),
  instructionKey: z.string().optional(),
  /** the subject shown with the question (life, sports …) */
  category: z.string().optional(),
  categoryLabel: z.string().optional(),
  lengthHint: z
    .object({
      kind: z.enum(['none', 'range', 'exact']),
      min: z.number().int().optional(),
      max: z.number().int().optional(),
    })
    .optional(),
  opensAt: z.string(),
  deadlineAt: z.string(),
  limitMs: z.number().int(),
});
export const PublicQuestionZ = z.discriminatedUnion('answerMode', [
  QuestionBase.extend({
    answerMode: z.literal('MULTIPLE_CHOICE'),
    options: z.array(z.object({ id: z.string(), text: z.string() })).length(4),
  }),
  QuestionBase.extend({ answerMode: z.literal('TEXT_ENTRY') }),
]);
export type PublicQuestion = z.infer<typeof PublicQuestionZ>;

// ---------- answer submission (plan §09.2) ----------
export const AnswerSubmissionZ = z.discriminatedUnion('answerMode', [
  z.strictObject({
    questionId: uuid,
    variantId: uuid,
    requestId: z.string().min(8).max(64),
    answerMode: z.literal('MULTIPLE_CHOICE'),
    optionId: z.string().min(1).max(64),
    expectedRevision: z.number().int().min(0),
  }),
  z.strictObject({
    questionId: uuid,
    variantId: uuid,
    requestId: z.string().min(8).max(64),
    answerMode: z.literal('TEXT_ENTRY'),
    action: z.enum(['SUBMIT', 'PASS']),
    answerText: z.string().max(256).optional(),
    expectedRevision: z.number().int().min(0),
  }),
]);
export type AnswerSubmission = z.infer<typeof AnswerSubmissionZ>;

// ---------- solo ----------
export const EntryQuoteReqZ = z.strictObject({
  mode: SoloModeZ,
  answerMode: AnswerModeZ,
  topicId: uuid.optional(),
  difficulty: DifficultyZ.optional(),
});
export const CreateRunReqZ = z.strictObject({ quoteId: uuid, format: z.enum(['TEN', 'SURVIVAL']).optional() });
export const RevisionReqZ = z.strictObject({ expectedRevision: z.number().int().min(0) });
/**
 * Invariant 1: the client never sends a price. The revive price is derived on the server from the run's pinned
 * release and its revive count; expectedRevision pins that count, so the player pays what the run showed.
 */
export const ReviveReqZ = z.strictObject({
  expectedRevision: z.number().int().min(0),
  /** GEMS (default, the original contract) or AD: a VERIFIED rewarded-ad session for this run */
  method: z.enum(['GEMS', 'AD']).default('GEMS'),
  adSessionId: uuid.optional(),
});
export const FinishReqZ = z.strictObject({ expectedRevision: z.number().int().min(0) });

// ---------- credits ----------
export const CreditQuoteReqZ = z.strictObject({
  offerId: z.string().min(3).max(40),
  /** how many times the offer at once (Owner 2026-12-23); every one counts toward the daily limit */
  quantity: z.number().int().min(1).max(100).default(1),
});
export const CreditExchangeReqZ = z.strictObject({ quoteId: uuid });

// ---------- shop ----------
export const ShopQuoteReqZ = z.strictObject({
  itemId: z.string().min(1).max(64),
});
export const ShopPurchaseReqZ = z.strictObject({ quoteId: uuid });
export const EquipReqZ = z.strictObject({
  slot: z.enum([
    'avatar',
    'frame',
    'nameplate',
    'profile_background',
    'battle_background',
    'vs_banner',
    'answer_effect',
    'victory_animation',
    'title',
    'emote_pack',
    'tug_pet',
  ]),
  itemId: z.string().min(1).max(64).nullable(),
});

/** V7 wardrobe: a whole outfit, slot → item id (null puts the slot back to its default). */
const WardrobeSlotZ = z.enum(['avatar', 'frame', 'nameplate', 'title']);
const ItemIdZ = z.string().regex(/^[a-z0-9_-]{1,64}$/);
export const WardrobeOutfitReqZ = z.strictObject({
  items: z.partialRecord(WardrobeSlotZ, ItemIdZ.nullable()).refine((o) => Object.keys(o).length > 0, {
    message: 'choose at least one slot',
  }),
});
/** V7 appearance preset: a short name and the items it puts on. */
export const AppearancePresetReqZ = z.strictObject({
  name: z.string().trim().min(1).max(12),
  items: z.partialRecord(WardrobeSlotZ, ItemIdZ).refine((o) => Object.keys(o).length > 0, {
    message: 'a preset needs at least one item',
  }),
});

/**
 * Cosmetic art in shop, rotation, equipment and wardrobe responses (ASSET-09, docs/COSMETIC_ASSETS.md §6). The
 * response names the CDN base once (`cdn`); each item carries the asset version id and one sha256 per variant. The
 * app loads `${cdn}/${sha}.webp`, and only from a host on its own allowlist.
 */
export const CosmeticArtZ = z.strictObject({
  av: z.string().uuid(),
  f: z.record(z.string().regex(/^[a-z0-9_]{1,48}$/), z.string().regex(/^[a-f0-9]{64}$/)),
  render: z.record(z.string(), z.unknown()).optional(),
});
export type CosmeticArt = z.infer<typeof CosmeticArtZ>;
/** GET /v1/shop/items/:itemId/art: the detail and equipped variants of one item, with render parameters. */
export const ShopItemArtResZ = z.strictObject({
  itemId: ItemIdZ,
  type: z.string(),
  cdn: z.string().url().optional(),
  art: CosmeticArtZ.nullable(),
});
export type ShopItemArtRes = z.infer<typeof ShopItemArtResZ>;

// ---------- me ----------
export const SettingsPatchZ = z.strictObject({
  bgm: z.boolean().optional(),
  sfx: z.boolean().optional(),
  feverSfx: z.boolean().optional(),
  lockSfx: z.boolean().optional(),
  volume: z.number().int().min(0).max(100).optional(),
  bgmVolume: z.number().int().min(0).max(100).optional(),
  sfxVolume: z.number().int().min(0).max(100).optional(),
  haptics: z.boolean().optional(),
  reduceMotion: z.boolean().optional(),
  lowPowerMode: z.boolean().optional(),
  hideOthersEffects: z.boolean().optional(),
  muteEmotes: z.boolean().optional(),
  theme: z.enum(['system', 'light', 'dark']).optional(),
  textScale: z.number().min(0.8).max(2).optional(),
  leaderboardAlias: z.boolean().optional(),
  statsVisibility: z.enum(['public', 'friends', 'private']).optional(),
  analyticsConsent: z.boolean().optional(),
  lowDataMode: z.boolean().optional(),
  /** fetch cosmetic pictures ahead of time (ASSET-12); off means on-demand loads only */
  prefetchArt: z.boolean().optional(),
  /** push notifications by kind (packages/shared/src/push.ts PUSH_SETTING); missing means on */
  pushInvites: z.boolean().optional(),
  pushDaily: z.boolean().optional(),
  pushSeason: z.boolean().optional(),
  pushNews: z.boolean().optional(),
});
export const NicknameReqZ = z.strictObject({
  nickname: z.string().min(1).max(64),
  /** V7 §9: the price the player saw on the rename sheet; required when the change is not free */
  expect: z
    .strictObject({
      price: z.number().int().min(0).max(100_000),
      currency: z.enum(['coins', 'gems']),
      expiresAt: z.string().datetime(),
    })
    .optional(),
});
export const ReportReqZ = z
  .strictObject({
    targetType: z.enum(['QUESTION', 'NICKNAME', 'PLAYER_BEHAVIOR', 'ANSWER_ALIAS', 'IMAGE_RIGHTS']),
    targetId: z.string().min(1).max(64),
    reason: z.enum(['WRONG_ANSWER', 'AMBIGUOUS', 'OUTDATED', 'OFFENSIVE', 'HARASSMENT', 'CHEATING', 'RIGHTS', 'OTHER']),
    note: z.string().max(500).optional(),
    contextId: uuid.optional(),
  })
  .refine((r) => r.targetType !== 'QUESTION' || (r.note?.trim().length ?? 0) >= 5, {
    path: ['note'],
    message: 'say what is wrong with the question',
  });

export type ReportReq = z.infer<typeof ReportReqZ>;

// ---------- rooms / matchmaking ----------
export const CreateQuizRoomReqZ = z.strictObject({
  mode: z.literal('QUIZ').optional(),
  answerMode: AnswerModeZ,
  topicIds: z.array(uuid).min(1).max(10),
  difficulty: z.union([DifficultyZ, z.literal('MIXED')]),
  questionCount: z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(30)]),
  timeLimitMs: z.number().int(),
  maxPlayers: z.number().int().min(2).max(12),
  comboClimax: z.boolean().optional(),
  finalBonusEnabled: z.boolean().optional(),
  speedEnabled: z.boolean().optional(),
  pressureTrial: z.boolean().optional(),
});
/** Category Survival (逛三園, spec §23): typed answers in turn; the API checks the values against config.survival. */
export const CreateSurvivalRoomReqZ = z.strictObject({
  mode: z.literal('CATEGORY_SURVIVAL'),
  /** a category id from the published answer banks, or 'random' to let the server pick one at start */
  categoryId: z.string().regex(/^(random|[a-z0-9][a-z0-9-]{0,47})$/),
  outcome: z.enum(['FIRST_OUT', 'LAST_SURVIVOR']),
  turnSeconds: z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(30)]).optional(),
  maxPlayers: z.number().int().min(2).max(12),
  allowSpectators: z.boolean().optional(),
  validationMode: z.enum(['SYSTEM_STRICT', 'SYSTEM_CONSENSUS', 'SYSTEM_CHALLENGE', 'CUSTOM_CATEGORY']).optional(),
  customCategory: z
    .strictObject({ title: z.string().trim().min(1).max(48), rules: z.string().trim().max(200).optional() })
    .optional(),
});
/**
 * 極限攻防 (Quiz Duel) friend room: exactly two players, typed answers, chess clocks. Every number comes from
 * config.quizDuel (the clock, penalties, legs and the question budget); the host only picks the topics.
 */
export const CreateDuelRoomReqZ = z.strictObject({
  mode: z.literal('QUIZ_DUEL'),
  topicIds: z.array(uuid).min(1).max(10),
});
/** Old clients send the quiz shape without `mode`; it still parses as a quiz room. */
export const CreateRoomReqZ = z.union([CreateSurvivalRoomReqZ, CreateDuelRoomReqZ, CreateQuizRoomReqZ]);
export const JoinRoomReqZ = z.strictObject({
  expectedRoomId: z.uuid().optional(),
  code: z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/),
  inviteToken: z.string().max(128).optional(),
});
export const QueueJoinReqZ = z.strictObject({ answerMode: AnswerModeZ });

// ---------- internal ----------
export const SettlementPlayerZ = z.strictObject({
  userId: uuid,
  total: z.number().int().min(0),
  correct: z.number().int().min(0),
  answered: z.number().int().min(0),
  validSubmissions: z.number().int().min(0),
  abandoned: z.boolean(),
  /** ranked quiz: correct share of the questions shown, and the share of correct answers in the first third of the time */
  accuracyPct: z.number().int().min(0).max(100).optional(),
  fastPct: z.number().int().min(0).max(100).optional(),
});
export const SettlementReqZ = z.strictObject({
  rival: z
    .strictObject({ userId: uuid, rating: z.int().nonnegative(), ownerShown: z.int().min(0).max(120).optional() })
    .optional(),
  matchId: uuid,
  kind: z.enum(['ROOM', 'RANKED']),
  answerMode: AnswerModeZ,
  seasonId: uuid.nullable(),
  rulesetHash: z.string().length(64),
  status: z.enum(['COMPLETED', 'ABORTED', 'NO_CONTEST']),
  /** quiz: questions in the plan (≤ 30); 極限攻防: questions shown to either player (≤ config.quizDuel.planQuestions) */
  questionCount: z.number().int().min(1).max(120),
  exposedQuestions: z.record(uuid, z.number().int().min(0).max(120)).optional(),
  endedAt: z.string(),
  players: z.array(SettlementPlayerZ).min(1).max(12),
  summaryHash: z.string().length(64),
});
export type SettlementReq = z.infer<typeof SettlementReqZ>;

export const AdminActionReqZ = z.strictObject({
  action: z.enum([
    'ban',
    'unban',
    'nickname_reset',
    'credit_compensation',
    'coin_compensation',
    'gem_compensation',
    'entry_refund',
    'disable_topic_tier',
    'set_flag',
    'mail_publish',
    'mail_cancel',
    'analytics_exclude',
    'analytics_include',
    /** take back the unspent free value of one mistaken grant (targetId: that grant's admin request id) */
    'grant_clawback',
    /** custom redemption campaigns (targetId: campaign id); activate and resume need approvals, pause and cancel never */
    'redeem_activate',
    'redeem_pause',
    'redeem_resume',
    'redeem_cancel',
    /** announcements (targetId: announcement id); withdrawing is an immediate kill switch, restoring needs approval */
    'announcement_withdraw',
    'announcement_restore',
    /** cosmetic art for a rights complaint (targetId: asset version id); OWNER only, confirmation level, ownership kept */
    'cosmetic_revoke',
    'cosmetic_unrevoke',
    /** Sandbox testers (targetId: player user id); OWNER only, adding at confirmation level, removing at once */
    'iap_tester_add',
    'iap_tester_remove',
    /** 好友集結大作戰 (targetId: referral campaign id); activating and resuming need approvals, suspending and ending never */
    'referral_activate',
    'referral_suspend',
    'referral_resume',
    'referral_end',
    /** referral review queue (targetId: case id); approving pays the rewards, so it needs a second person */
    'referral_review_approve',
    'referral_review_reject',
  ]),
  targetId: z.string().min(1).max(64),
  reason: z.string().min(5).max(500),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  requestedBy: uuid,
  idempotencyKey: z.string().min(8).max(64),
  /** set by the CMS after it checked the requester's TOTP code (a large payout needs it when proposed) */
  reauth: z.strictObject({ method: z.literal('TOTP'), at: z.iso.datetime() }).optional(),
});
export type AdminActionReq = z.infer<typeof AdminActionReqZ>;

// ---------------------------------------------------------------- official mailbox (NEW-MAIL-*)
export const MAIL_KINDS = ['NOTICE', 'EVENT_REWARD', 'MAINTENANCE_COMPENSATION'] as const;
/**
 * ALL_PLAYERS includes eligible guests (guest policy rule 5, 2026-12-11); ALL_REGISTERED stays registered-only.
 * COHORT (migration 0050) is a targeted broadcast: registered players by sign-up window and level.
 */
export const MAIL_AUDIENCES = ['ALL_REGISTERED', 'ALL_PLAYERS', 'USER_LIST', 'NOTICE_ALL', 'COHORT'] as const;
/** Hard per-player limits on one campaign's attachments; ADMIN_POLICIES.mail_publish sets the approvals below them. */
export const MAIL_LIMITS = {
  coins: 5000,
  credits: 20,
  /** V8: 汪鑽 per player (migration 0053) */
  gems: 500,
  recipients: 5000,
  budgetCoins: 100_000_000,
  budgetCredits: 1_000_000,
  budgetGems: 10_000_000,
  maxLevel: 1000,
} as const;

/** COHORT targeting. Every bound is optional, but a cohort needs at least one. */
export const MailCohortZ = z.strictObject({
  joinedFrom: z.iso.datetime().nullable().default(null),
  joinedTo: z.iso.datetime().nullable().default(null),
  minLevel: z.number().int().min(1).max(MAIL_LIMITS.maxLevel).nullable().default(null),
});
export type MailCohort = z.infer<typeof MailCohortZ>;

/** A CMS draft, written through the signed /internal/mail/drafts route. Gems need migration 0053 (V8). */
/** V7 unified rewards: up to 5 cosmetic item ids from the published shop catalog (validated again on publish). */
export const RewardItemsZ = z
  .array(z.string().regex(/^[a-z0-9_-]{1,64}$/))
  .max(5)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'each item once' })
  .default([]);

export const MailDraftZ = z
  .strictObject({
    campaignId: uuid,
    kind: z.enum(MAIL_KINDS),
    title: z.string().trim().min(1).max(40),
    body: z.string().trim().min(1).max(2000),
    coins: z.number().int().min(0).max(MAIL_LIMITS.coins).default(0),
    credits: z.number().int().min(0).max(MAIL_LIMITS.credits).default(0),
    /** V8: 汪鑽 per player (migration 0053) */
    gems: z.number().int().min(0).max(MAIL_LIMITS.gems).default(0),
    audience: z.enum(MAIL_AUDIENCES),
    recipients: z.array(uuid).max(MAIL_LIMITS.recipients).default([]),
    audienceCutoff: z.iso.datetime().nullable().default(null),
    startsAt: z.iso.datetime().nullable().default(null),
    expiresAt: z.iso.datetime().nullable().default(null),
    /** COHORT only (migration 0050) */
    cohort: MailCohortZ.nullable().default(null),
    /** total payout caps for the whole campaign (migration 0050); null = no cap beyond the approvals */
    budgetCoins: z.number().int().min(1).max(MAIL_LIMITS.budgetCoins).nullable().default(null),
    budgetCredits: z.number().int().min(1).max(MAIL_LIMITS.budgetCredits).nullable().default(null),
    budgetGems: z.number().int().min(1).max(MAIL_LIMITS.budgetGems).nullable().default(null),
    /** V7: cosmetic items attached to reward or compensation mail (migration 0052) */
    items: RewardItemsZ,
    /** the CMS user's linked staff id (directus_users.ka_staff_id); must be active staff */
    editedBy: uuid,
  })
  .superRefine((d, ctx) => {
    const reward = d.coins > 0 || d.credits > 0 || d.gems > 0 || d.items.length > 0;
    if (reward && (d.kind === 'NOTICE' || d.audience === 'NOTICE_ALL'))
      ctx.addIssue({ code: 'custom', path: ['coins'], message: 'notices and NOTICE_ALL mail carry no attachments' });
    if (d.kind !== 'NOTICE' && !reward)
      ctx.addIssue({ code: 'custom', path: ['coins'], message: 'reward and compensation mail need an attachment' });
    if (d.audience === 'USER_LIST' && d.recipients.length === 0)
      ctx.addIssue({ code: 'custom', path: ['recipients'], message: 'USER_LIST needs at least one recipient' });
    if (d.audience !== 'USER_LIST' && d.recipients.length > 0)
      ctx.addIssue({ code: 'custom', path: ['recipients'], message: 'recipients are only for USER_LIST' });
    if (d.startsAt && d.expiresAt && Date.parse(d.expiresAt) <= Date.parse(d.startsAt))
      ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt must be after startsAt' });
    const c = d.cohort;
    if (d.audience === 'COHORT') {
      if (!c || (!c.joinedFrom && !c.joinedTo && c.minLevel === null))
        ctx.addIssue({ code: 'custom', path: ['cohort'], message: 'COHORT needs a sign-up window or a minimum level' });
      else if (c.joinedFrom && c.joinedTo && Date.parse(c.joinedTo) <= Date.parse(c.joinedFrom))
        ctx.addIssue({ code: 'custom', path: ['cohort', 'joinedTo'], message: 'joinedTo must be after joinedFrom' });
    } else if (c) ctx.addIssue({ code: 'custom', path: ['cohort'], message: 'cohort is only for the COHORT audience' });
    if (d.budgetCoins !== null && (d.coins === 0 || d.budgetCoins < d.coins))
      ctx.addIssue({
        code: 'custom',
        path: ['budgetCoins'],
        message: 'a coin budget needs coins and covers one player',
      });
    if (d.budgetCredits !== null && (d.credits === 0 || d.budgetCredits < d.credits))
      ctx.addIssue({
        code: 'custom',
        path: ['budgetCredits'],
        message: 'a credit budget needs credits and covers one player',
      });
    if (d.budgetGems !== null && (d.gems === 0 || d.budgetGems < d.gems))
      ctx.addIssue({ code: 'custom', path: ['budgetGems'], message: 'a gem budget needs gems and covers one player' });
  });
export type MailDraft = z.infer<typeof MailDraftZ>;

// ---------------------------------------------------------------- custom redemption codes (ADR 0027)
export const REDEEM_CODE_TYPES = ['PUBLIC', 'GENERATED'] as const;
export const REDEEM_PURPOSES = ['EVENT', 'NEW_PLAYER', 'COMMUNITY', 'PARTNER', 'COMPENSATION'] as const;
/** Hard limits; ADMIN_POLICIES.redeem_activate sets the approvals below them. Gems need migration 0053 (V8). */
export const REDEEM_LIMITS = {
  coins: 5000,
  credits: 20,
  gems: 500,
  totalLimit: 1_000_000,
  perPlayer: 10,
  budgetCoins: 100_000_000,
  budgetCredits: 1_000_000,
  budgetGems: 10_000_000,
  batch: 10_000,
  codesPerCampaign: 100_000,
} as const;

/**
 * A CMS draft written through the signed /internal/redeem/drafts route. A PUBLIC campaign carries its one reusable
 * code here; the API stores only its keyed digest and never echoes or logs it.
 */
export const RedeemDraftZ = z
  .strictObject({
    campaignId: uuid,
    codeType: z.enum(REDEEM_CODE_TYPES),
    purpose: z.enum(REDEEM_PURPOSES),
    title: z.string().trim().min(1).max(40),
    description: z.string().trim().max(500).default(''),
    coins: z.number().int().min(0).max(REDEEM_LIMITS.coins).default(0),
    credits: z.number().int().min(0).max(REDEEM_LIMITS.credits).default(0),
    /** V8: 汪鑽 per redemption (migration 0053) */
    gems: z.number().int().min(0).max(REDEEM_LIMITS.gems).default(0),
    startsAt: z.iso.datetime().nullable().default(null),
    endsAt: z.iso.datetime().nullable().default(null),
    totalLimit: z.number().int().min(1).max(REDEEM_LIMITS.totalLimit).nullable().default(null),
    perPlayerLimit: z.number().int().min(1).max(REDEEM_LIMITS.perPlayer).default(1),
    newPlayerMaxAgeDays: z.number().int().min(1).max(365).nullable().default(null),
    minAccountAgeHours: z.number().int().min(0).max(8760).default(0),
    budgetCoins: z.number().int().min(0).max(REDEEM_LIMITS.budgetCoins).default(0),
    budgetCredits: z.number().int().min(0).max(REDEEM_LIMITS.budgetCredits).default(0),
    budgetGems: z.number().int().min(0).max(REDEEM_LIMITS.budgetGems).default(0),
    /** PUBLIC only: the reusable code (8–32 letters and digits after normalisation). Omit to keep the stored code. */
    publicCode: z.string().min(1).max(64).optional(),
    /** V7: cosmetic items handed out with each redemption (migration 0052) */
    items: RewardItemsZ,
    /** the CMS user's linked staff id (directus_users.ka_staff_id); must be active staff */
    editedBy: uuid,
  })
  .superRefine((d, ctx) => {
    if (d.coins === 0 && d.credits === 0 && d.gems === 0 && d.items.length === 0)
      ctx.addIssue({ code: 'custom', path: ['coins'], message: 'a campaign needs a coin, credit, gem or item reward' });
    if (d.gems > 0 && d.budgetGems < d.gems)
      ctx.addIssue({ code: 'custom', path: ['budgetGems'], message: 'the gem budget must cover one redemption' });
    if (d.coins > 0 && d.budgetCoins < d.coins)
      ctx.addIssue({ code: 'custom', path: ['budgetCoins'], message: 'the coin budget must cover one redemption' });
    if (d.credits > 0 && d.budgetCredits < d.credits)
      ctx.addIssue({ code: 'custom', path: ['budgetCredits'], message: 'the credit budget must cover one redemption' });
    if (d.codeType === 'GENERATED' && d.publicCode !== undefined)
      ctx.addIssue({ code: 'custom', path: ['publicCode'], message: 'generated campaigns get codes in batches' });
    if (d.codeType === 'GENERATED' && d.perPlayerLimit !== 1)
      ctx.addIssue({ code: 'custom', path: ['perPlayerLimit'], message: 'generated codes allow one per player' });
    if (d.purpose === 'NEW_PLAYER' && d.newPlayerMaxAgeDays === null)
      ctx.addIssue({ code: 'custom', path: ['newPlayerMaxAgeDays'], message: 'NEW_PLAYER needs an account age limit' });
    if (d.startsAt && d.endsAt && Date.parse(d.endsAt) <= Date.parse(d.startsAt))
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'endsAt must be after startsAt' });
  });
export type RedeemDraft = z.infer<typeof RedeemDraftZ>;

/** Generate single-use codes for a GENERATED draft; the raw codes are returned once and never stored. */
export const RedeemCodeBatchReqZ = z.strictObject({
  count: z.number().int().min(1).max(REDEEM_LIMITS.batch),
  requestedBy: uuid,
});

export const RedeemReqZ = z.strictObject({ code: z.string().min(1).max(64) });

/** Why a code was not accepted; every reason counts toward the failure lockout. */
export const REDEEM_REJECTIONS = [
  'INVALID',
  'NOT_STARTED',
  'ENDED',
  'PAUSED',
  'EXHAUSTED',
  'ALREADY_REDEEMED',
  'NOT_ELIGIBLE',
] as const;
export type RedeemRejection = (typeof REDEEM_REJECTIONS)[number];

export interface RedeemResultDto {
  redemptionId: string;
  title: string;
  coins: number;
  credits: { toFree: number; toReserve: number; pending: number };
  /** V8: 汪鑽 granted by this redemption */
  gems?: number;
  redeemedAt: string;
  /** V7 cosmetics: granted now, already owned (not granted again), or no longer in the catalog */
  items?: { granted: string[]; duplicates: string[]; skipped: string[] };
}

export interface RedemptionHistoryItemDto {
  redemptionId: string;
  title: string;
  coins: number;
  credits: number;
  gems?: number;
  redeemedAt: string;
}

export interface MailItemDto {
  mailId: string;
  kind: (typeof MAIL_KINDS)[number];
  title: string;
  body: string;
  attachments: {
    coins: number;
    credits: number;
    gems?: number;
    items?: { itemId: string; name: string; type: string }[];
  };
  sentAt: string;
  expiresAt: string | null;
  read: boolean;
  claimed: boolean;
  /** true when the attachment can be claimed now (registered player, not claimed, not expired). */
  claimable: boolean;
}
/** One claimed mail in the player's reward history (GET /v1/me/mail/history), archived and cancelled mail included. */
export interface MailHistoryItemDto {
  mailId: string;
  kind: (typeof MAIL_KINDS)[number];
  title: string;
  claimedAt: string;
  coins: number;
  /** play credits granted, wherever they went (free balance, reserve, or waiting for room) */
  credits: number;
  gems?: number;
}
/** The Owner's own confirmation (SINGLE_OWNER mode) or cancellation of a request; never an approval. */
export const OwnerDecisionReqZ = z.strictObject({
  owner: uuid,
  decision: z.enum(['CONFIRM', 'CANCEL']),
  phrase: z.string().max(32).optional(),
  /** set by the CMS after it checked the Owner's TOTP code; the code itself never leaves the CMS */
  reauth: z.strictObject({ method: z.literal('TOTP'), at: z.iso.datetime() }).optional(),
});
export type OwnerDecisionReq = z.infer<typeof OwnerDecisionReqZ>;

/** V8 §7: the Owner switches the back-office operating mode (needs migration 0053, a fresh TOTP and a reason). */
export const OperatingModeSetReqZ = z.strictObject({
  owner: uuid,
  mode: z.enum(['SINGLE_OWNER', 'MULTI_APPROVER']),
  reason: z.string().trim().min(5).max(500),
  reauth: z.strictObject({ method: z.literal('TOTP'), at: z.iso.datetime() }).optional(),
});
export type OperatingModeSetReq = z.infer<typeof OperatingModeSetReqZ>;

export const AdminApproveReqZ = z.strictObject({
  approver: uuid,
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().max(500).optional(),
});
