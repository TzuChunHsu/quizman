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
export const CreateRunReqZ = z.strictObject({ quoteId: uuid });
export const RevisionReqZ = z.strictObject({ expectedRevision: z.number().int().min(0) });
/**
 * Invariant 1: the client never sends a price. The revive price is derived on the server from the run's pinned
 * release and its revive count; expectedRevision pins that count, so the player pays what the run showed.
 */
export const ReviveReqZ = z.strictObject({ expectedRevision: z.number().int().min(0) });
export const FinishReqZ = z.strictObject({ expectedRevision: z.number().int().min(0) });

// ---------- credits ----------
export const CreditQuoteReqZ = z.strictObject({ offerId: z.string().min(3).max(40) });
export const CreditExchangeReqZ = z.strictObject({ quoteId: uuid });

// ---------- shop ----------
export const ShopQuoteReqZ = z.strictObject({ itemId: z.string().min(1).max(64) });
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
  ]),
  itemId: z.string().min(1).max(64).nullable(),
});

// ---------- me ----------
export const SettingsPatchZ = z.strictObject({
  bgm: z.boolean().optional(),
  sfx: z.boolean().optional(),
  feverSfx: z.boolean().optional(),
  lockSfx: z.boolean().optional(),
  volume: z.number().int().min(0).max(100).optional(),
  haptics: z.boolean().optional(),
  reduceMotion: z.boolean().optional(),
  hideOthersEffects: z.boolean().optional(),
  muteEmotes: z.boolean().optional(),
  theme: z.enum(['system', 'light', 'dark']).optional(),
  textScale: z.number().min(0.8).max(2).optional(),
  leaderboardAlias: z.boolean().optional(),
  statsVisibility: z.enum(['public', 'friends', 'private']).optional(),
  analyticsConsent: z.boolean().optional(),
  lowDataMode: z.boolean().optional(),
});
export const NicknameReqZ = z.strictObject({ nickname: z.string().min(1).max(64) });
export const ReportReqZ = z.strictObject({
  targetType: z.enum(['QUESTION', 'NICKNAME', 'PLAYER_BEHAVIOR', 'ANSWER_ALIAS', 'IMAGE_RIGHTS']),
  targetId: z.string().min(1).max(64),
  reason: z.enum(['WRONG_ANSWER', 'AMBIGUOUS', 'OUTDATED', 'OFFENSIVE', 'CHEATING', 'RIGHTS', 'OTHER']),
  note: z.string().max(500).optional(),
  contextId: uuid.optional(),
});

// ---------- rooms / matchmaking ----------
export const CreateRoomReqZ = z.strictObject({
  answerMode: AnswerModeZ,
  topicIds: z.array(uuid).min(1).max(10),
  difficulty: z.union([DifficultyZ, z.literal('MIXED')]),
  questionCount: z.union([z.literal(10), z.literal(15), z.literal(20), z.literal(30)]),
  timeLimitMs: z.number().int(),
  maxPlayers: z.number().int().min(2).max(12),
  comboClimax: z.boolean().optional(),
  speedEnabled: z.boolean().optional(),
  pressureTrial: z.boolean().optional(),
});
export const JoinRoomReqZ = z.strictObject({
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
});
export const SettlementReqZ = z.strictObject({
  matchId: uuid,
  kind: z.enum(['ROOM', 'RANKED']),
  answerMode: AnswerModeZ,
  seasonId: uuid.nullable(),
  rulesetHash: z.string().length(64),
  status: z.enum(['COMPLETED', 'ABORTED', 'NO_CONTEST']),
  questionCount: z.number().int().min(1).max(30),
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
    'entry_refund',
    'disable_topic_tier',
    'set_flag',
  ]),
  targetId: z.string().min(1).max(64),
  reason: z.string().min(5).max(500),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  requestedBy: uuid,
  idempotencyKey: z.string().min(8).max(64),
});
export type AdminActionReq = z.infer<typeof AdminActionReqZ>;
export const AdminApproveReqZ = z.strictObject({
  approver: uuid,
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().max(500).optional(),
});
