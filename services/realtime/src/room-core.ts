/**
 * Pure multiplayer room/match state machine (plan §03.3, §06 DO, §09 WS, T04-01..08, T05-02/03).
 * No I/O: every transition takes `now` and returns the new state plus outbound messages and side effects.
 * The Durable Object wrapper persists state, delivers messages, schedules alarms and performs effects.
 *
 * Consumers of config.pvp (scoring rules), config.room (lobby/countdown/reveal/grace/host-transfer/pressure)
 * and config.emotes (cooldown, per-match cap, allowed phases).
 *
 * Fairness: the server decides time (elapsed = receive − open, server clock), judges answers, keeps answers secret
 * until REVEAL, ties are DRAW (never decided by milliseconds), and every player gets the same questions & option order.
 */
import {
  answerDuel,
  buildDuelLegStreams,
  buildDuelStreams,
  createDuelState,
  duelExposure,
  duelShownCount,
  DuelError,
  forfeitDuel,
  nextDuelAlarm,
  publicDuelView,
  shuffled,
  skipDuel,
  tickDuel,
  type DuelEvent,
  type DuelState,
  type DuelStep,
  cancelCs,
  castCsTopicVote,
  castCsVote,
  challengeCs,
  acceptPendingCs,
  createCsState,
  judgeKeyword,
  judgeText,
  leaveCs,
  passCs,
  publicCsDelta,
  publicCsView,
  scaleRules,
  startCs,
  submitCs,
  tickCs,
  scoreQuestion,
  speedBonus,
  comboBonus,
  validateInput,
  type AnswerMode,
  type CategoryIndex,
  type CsEvent,
  type CsLimits,
  type CsOutcomeMode,
  type CsState,
  type CsStep,
  type CsCandidateOutboxItem,
  type CsCustomCategory,
  type CsSubMode,
  type CsTurnSeconds,
  type CsValidationMode,
  type CsVoteChoice,
  type JudgedAnswer,
  type PvpScoringRules,
  type Rng,
} from '@ka/game-engine';
import {
  WS_LOCK_BATCH_MS,
  WS_TICKET_SKEW_MS,
  WS_TICKET_TTL_MS,
  type ClientMessage,
  type GameConfig,
  type PlayerLooks,
  type ServerMessageType,
  rankedScoringRules,
} from '@ka/shared';

/**
 * SURVIVAL: a Category Survival game is running (the game's own phases live in RoomState.cs).
 * DUEL: a 極限攻防 duel is running (turns, clocks and legs live in RoomState.duel).
 */
export type Phase =
  | 'LOBBY'
  | 'WAITING'
  | 'COUNTDOWN'
  | 'QUESTION'
  | 'REVEAL'
  | 'SURVIVAL'
  | 'DUEL'
  | 'FINISHED'
  | 'ABORTED';

export interface PlanQuestion {
  index: number;
  public: Record<string, unknown> & { questionId: string; answerMode: AnswerMode };
  key: {
    answerMode: AnswerMode;
    correctOptionId: string | null;
    optionIds: string[];
    canonical: string | null;
    aliases: string[];
    negatives: string[];
    profile: string | null;
  };
  /** from the API plan; used to pair fair duel questions */
  category?: string;
  difficulty?: string | null;
  /** ranked 極限攻防 topic pick: the leg this question belongs to */
  leg?: number;
}

/** Ranked 極限攻防 topic pick: the topic of one leg (from the API plan). */
export interface DuelLegTopic {
  topicId: string;
  name: string;
  /** whose pick this leg plays; null = drawn by the server for a deciding leg */
  ownerUserId: string | null;
}

export interface DuelTopicOption {
  topicId: string;
  slug: string;
  name: string;
}

/**
 * Ranked 極限攻防 topic pick (ADR 0037): both players pick one topic before the plan is requested. Picks stay hidden
 * from the opponent until both are in. A missing pick at the deadline is drawn by the API.
 */
export interface DuelTopicPick {
  options: DuelTopicOption[];
  picks: Record<string, string | null>;
  deadline: number;
  done: boolean;
}

export interface MatchPlan {
  matchId: string;
  releaseId: string;
  limitMs: number;
  rules: PvpScoringRules;
  textLimits: { maxScalars: number; maxBytes: number };
  questions: PlanQuestion[];
  /** ranked 極限攻防 topic pick: the topic of every leg */
  legs?: DuelLegTopic[];
}

export interface RoomSettings {
  answerMode: AnswerMode;
  topicIds: string[];
  difficulty: string;
  questionCount: number;
  timeLimitMs: number;
  maxPlayers: number;
  comboClimax: boolean;
  finalBonusEnabled?: boolean;
  speedEnabled: boolean;
  pressureTrial: boolean;
  /** absent on rooms created before Category Survival = QUIZ */
  mode?: 'QUIZ' | 'CATEGORY_SURVIVAL' | 'QUIZ_DUEL';
  /** Category Survival settings, fixed when the room is created (spec §23.3: locked once the game starts) */
  survival?: SurvivalRoomSettings;
}

export interface SurvivalRoomSettings {
  categoryId: string;
  outcome: CsOutcomeMode;
  turnSeconds: CsTurnSeconds;
  allowSpectators: boolean;
  validationMode?: CsValidationMode;
  subMode?: CsSubMode;
  customCategory?: CsCustomCategory;
  coopTarget?: number;
  wordChainLang?: 'zh' | 'en';
  speedTurnSeconds?: number;
}

export interface PlayerAnswer {
  correct: boolean;
  kind: JudgedAnswer['kind'];
  elapsedMs: number | null;
  optionId: string | null;
  points: number;
}

export interface PlayerState {
  userId: string;
  nickname: string;
  /** public cosmetics from the ticket (flags.opponentCosmetics); shown to the other players in LOBBY */
  looks?: PlayerLooks;
  connected: boolean;
  ready: boolean;
  left: boolean;
  abandoned: boolean;
  disconnectedAt: number | null;
  total: number;
  correct: number;
  answered: number;
  validSubmissions: number;
  streak: number;
  emotesUsed: number;
  lastEmoteAt: number;
  answers: Record<number, PlayerAnswer>;
  /** activity lock this player's tickets were issued for (API side); null for states saved before Phase 2 */
  lockId?: string | null;
  /** auth session of the live connection */
  sessionId?: string | null;
  /** identifies the accepted socket across hibernation and replacement */
  connectionId?: string;
}

export interface RoomState {
  roomId: string;
  code: string | null;
  kind: 'ROOM' | 'RANKED';
  seasonId: string | null;
  releaseId: string;
  configHash: string;
  settings: RoomSettings;
  phase: Phase;
  hostId: string | null;
  players: Record<string, PlayerState>;
  /** ranked: the two expected players */
  expected: string[];
  matchId: string | null;
  plan: MatchPlan | null;
  rules: PvpScoringRules | null;
  qIndex: number;
  /** Number of questions actually opened while each player remained in the match. */
  exposedQuestions?: Record<string, number>;
  qOpenedAt: number;
  qDeadline: number;
  /** question index whose deadline the pressure trial already shortened (once per question) */
  pressuredQ?: number;
  /** rooms of 3+: players who locked the open question but are not announced yet (sent as one PLAYER_LOCKED) */
  pendingLocks?: string[];
  /** when the pending locks are sent; unset while none wait */
  lockFlushAt?: number;
  phaseEndsAt: number;
  lobbyExpiresAt: number;
  createdAt: number;
  seq: number;
  endedAt: number | null;
  endStatus: 'COMPLETED' | 'ABORTED' | 'NO_CONTEST' | null;
  /** per user: tickets issued at or before this instant (+ skew) are refused (left, removed) */
  revokedAt?: Record<string, number>;
  /** recent reservations revoked before their tickets expired */
  revokedLocks?: Record<string, number>;
  /** ranked: lock ids of the expected players, from the matchmaker */
  expectedLocks?: Record<string, string>;
  /** friend rooms with the shared entry (Owner policy P3): one player covers the whole room; absent = no entry */
  entry?: RoomEntry;
  /** Category Survival game state once the bank is pinned (the bank itself is kept by the DO, never in here) */
  cs?: CsState;
  /** 極限攻防 duel once the plan is loaded (built at plan time, running from the end of the countdown) */
  duel?: DuelState;
  /** ranked 極限攻防 topic pick while the room waits for the plan */
  topicPick?: DuelTopicPick;
  /** an ended friend room: the code of the room its host opened next */
  nextCode?: string;
  nextRoomId?: string;
}

/** Why a held shared entry is given back (sent to the API, which refunds the payer once). */
export type EntryReleaseReason = 'CANCELLED' | 'PAYER_LEFT' | 'START_FAILED' | 'ROOM_EXPIRED';

/**
 * Shared entry for a friend room. OPEN: nobody covers it yet. CLAIMING: a player consented and the API reservation
 * is in flight. HELD: the API took the payer's entry (economy.entry_spends keyed by reservationId). COMMITTED: the
 * match started, so the charge stays. Leaving, cancelling or a failed start before COMMITTED releases it (refund).
 */
export interface RoomEntry {
  required: boolean;
  /** Topic Challenge entry cost when the room was created (display only; the API prices the quote) */
  cost: number;
  /** bumps each time a claim ends without a start, so a late reply can never match a newer claim */
  round: number;
  status: 'OPEN' | 'CLAIMING' | 'HELD' | 'COMMITTED';
  payerId: string | null;
  reservationId: string | null;
  quoteId: string | null;
}

export type Outbound =
  | { to: 'all'; type: ServerMessageType; payload: unknown; requestId?: string }
  | { to: string; type: ServerMessageType; payload: unknown; requestId?: string };

/** Activity-lock states the room reports to the API (see services/api/src/services/activity-lock.ts). */
export type LockTarget = 'IN_MATCH' | 'DISCONNECTED' | 'FORFEITED' | 'SETTLEMENT_PENDING' | 'CANCELLED';

export interface LockChange {
  userId: string;
  /** the lock the player's ticket named; the API ignores the change if the player has moved on to another lock */
  lockId: string | null;
  /** the room (= ranked match) id; the lock must still point at it */
  refId: string;
  to: LockTarget;
  reason: string;
  matchId?: string;
}

export type Effect =
  | {
      kind: 'REQUEST_PLAN';
      matchId: string;
      userIds: string[];
      /** ranked 極限攻防: TOPICS = load the topics players may pick first; the plan follows once both picked */
      stage?: 'TOPICS';
      topicPicks?: Record<string, string | null>;
    }
  | { kind: 'SETTLE'; matchId: string }
  | { kind: 'ROOM_STATUS'; status: 'OPEN' | 'PLAYING' | 'CLOSED' }
  | { kind: 'LOCKS'; changes: LockChange[] }
  | { kind: 'CLOSE_SOCKET'; userId: string; reason: string }
  | { kind: 'ENTRY_RESERVE'; userId: string; quoteId: string; reservationId: string }
  | { kind: 'ENTRY_RELEASE'; userId: string; reservationId: string; reason: EntryReleaseReason }
  | { kind: 'CS_CANDIDATES_FLUSH'; matchId: string; items: CsCandidateOutboxItem[] };

export interface Step {
  state: RoomState;
  out: Outbound[];
  effects: Effect[];
}

export class RoomError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const step = (state: RoomState, out: Outbound[] = [], effects: Effect[] = []): Step => ({ state, out, effects });

/** Tolerated clock difference between the ticket issuer and this room when checking revocation. */
export const REVOCATION_SKEW_MS = WS_TICKET_SKEW_MS;

function lockChange(s: RoomState, userId: string, to: LockTarget, reason: string): LockChange {
  return {
    userId,
    lockId: s.players[userId]?.lockId ?? s.expectedLocks?.[userId] ?? null,
    refId: s.roomId,
    to,
    reason,
    ...(to === 'IN_MATCH' && s.matchId ? { matchId: s.matchId } : {}),
  };
}

const lockEffects = (changes: LockChange[]): Effect[] => (changes.length ? [{ kind: 'LOCKS', changes }] : []);

/** Gives a claimed or held shared entry back (the API refunds it once, or answers NOT_CHARGED) and reopens it. */
function releaseEntry(s: RoomState, reason: EntryReleaseReason): Effect[] {
  const e = s.entry;
  if (!e || (e.status !== 'CLAIMING' && e.status !== 'HELD') || !e.payerId || !e.reservationId) return [];
  const effect: Effect = { kind: 'ENTRY_RELEASE', userId: e.payerId, reservationId: e.reservationId, reason };
  e.status = 'OPEN';
  e.payerId = null;
  e.reservationId = null;
  e.quoteId = null;
  e.round++;
  return [effect];
}

function revoke(s: RoomState, userId: string, now: number, lockId = s.players[userId]?.lockId) {
  if (lockId) {
    s.revokedLocks = Object.fromEntries(Object.entries(s.revokedLocks ?? {}).filter(([, expiry]) => expiry >= now));
    s.revokedLocks[lockId] = now + WS_TICKET_TTL_MS + WS_TICKET_SKEW_MS;
  } else {
    s.revokedAt = { ...(s.revokedAt ?? {}), [userId]: now };
  }
}

/** A ticket issued before the player left or was removed cannot bring them back (single-use tickets aside). */
export function ticketRevoked(s: RoomState, userId: string, issuedAt: number, lockId?: string | null): boolean {
  if (lockId && Object.hasOwn(s.revokedLocks ?? {}, lockId)) return true;
  const at = s.revokedAt?.[userId];
  return at !== undefined && issuedAt <= at + REVOCATION_SKEW_MS;
}

/** Phases in which a disconnect can lead to a match forfeit. */
/** Extra pause before the last question, for its announcement (the app's FINALE_MS). */
export const FINALE_INTRO_MS = 1000;

const MATCH_PHASES: readonly Phase[] = ['WAITING', 'COUNTDOWN', 'QUESTION', 'REVEAL', 'SURVIVAL', 'DUEL'];

const hasMatchLock = (s: RoomState) =>
  MATCH_PHASES.includes(s.phase) && (s.kind === 'RANKED' || s.plan !== null || s.cs !== undefined);

export const isSurvival = (s: { settings: RoomSettings }) => s.settings.mode === 'CATEGORY_SURVIVAL';
export const isDuel = (s: { settings: RoomSettings }) => s.settings.mode === 'QUIZ_DUEL';

/**
 * Ranked typed matches are 極限攻防 while flags.quizDuel is on in the room's pinned release: the typing ranked mode
 * is replaced, not run beside it (Owner, 2026-12-18). Multiple choice ranked is unchanged.
 */
export function rankedSettings(cfg: GameConfig, kind: 'ROOM' | 'RANKED', settings: RoomSettings): RoomSettings {
  if (kind !== 'RANKED' || settings.answerMode !== 'TEXT_ENTRY' || !cfg.flags.quizDuel) return settings;
  return {
    ...settings,
    mode: 'QUIZ_DUEL',
    maxPlayers: 2,
    comboClimax: false,
    finalBonusEnabled: false,
    speedEnabled: false,
  };
}

// ------------------------------------------------------------------ creation

export function createRoomState(p: {
  roomId: string;
  code: string | null;
  kind: 'ROOM' | 'RANKED';
  hostId: string | null;
  settings: RoomSettings;
  releaseId: string;
  configHash: string;
  seasonId?: string | null;
  expected?: string[];
  expectedLocks?: Record<string, string>;
  matchId?: string | null;
  now: number;
  cfg: GameConfig;
}): RoomState {
  return {
    roomId: p.roomId,
    code: p.code,
    kind: p.kind,
    seasonId: p.seasonId ?? null,
    releaseId: p.releaseId,
    configHash: p.configHash,
    settings: rankedSettings(p.cfg, p.kind, p.settings),
    phase: p.kind === 'RANKED' ? 'WAITING' : 'LOBBY',
    hostId: p.hostId,
    players: {},
    expected: p.expected ?? [],
    matchId: p.matchId ?? null,
    plan: null,
    rules: null,
    qIndex: -1,
    qOpenedAt: 0,
    qDeadline: 0,
    phaseEndsAt: p.kind === 'RANKED' ? p.now + p.cfg.matchmaking.acceptWindowMs : 0,
    lobbyExpiresAt: p.now + p.cfg.room.lobbyTtlMs,
    createdAt: p.now,
    seq: 0,
    endedAt: null,
    endStatus: null,
    revokedAt: {},
    expectedLocks: p.expectedLocks ?? {},
    ...(p.kind === 'ROOM' && p.cfg.flags.roomSharedEntry
      ? {
          entry: {
            required: true,
            cost: p.cfg.credits.entryCost.TOPIC,
            round: 0,
            status: 'OPEN' as const,
            payerId: null,
            reservationId: null,
            quoteId: null,
          },
        }
      : {}),
  };
}

/** Effective scoring rules for this match (ranked = config.pvp as-is; rooms scale to the chosen time/count). */
export function effectiveRules(cfg: GameConfig, s: RoomState): PvpScoringRules {
  const ref = s.settings.answerMode === 'MULTIPLE_CHOICE' ? cfg.pvp.mc : cfg.pvp.text;
  if (s.kind === 'RANKED') return rankedScoringRules(cfg, s.settings.answerMode);
  // v1.5 §19.2: TEXT friend rooms put the speed buckets at the same share of the chosen time as ranked TEXT does of
  // the 25 s reference (8 s / 16 s of 25 s = 32 % / 64 %), not of the 20 s ranked limit (which gave 40 % / 80 %)
  const scaled =
    s.settings.answerMode === 'TEXT_ENTRY'
      ? scaleRules(
          { ...ref, answerTimeMs: cfg.room.textSpeedReferenceMs },
          s.settings.timeLimitMs,
          s.settings.questionCount,
        )
      : scaleRules(ref, s.settings.timeLimitMs, s.settings.questionCount);
  return {
    ...scaled,
    speedEnabled: s.settings.answerMode === 'TEXT_ENTRY' ? s.settings.speedEnabled : scaled.speedEnabled,
    climaxTenths: (s.settings.finalBonusEnabled ?? s.settings.comboClimax) ? scaled.climaxTenths : [],
    ...(scaled.finalBonusPoints !== undefined
      ? { finalBonusPoints: (s.settings.finalBonusEnabled ?? s.settings.comboClimax) ? scaled.finalBonusPoints : 0 }
      : {}),
    comboThresholds: s.settings.comboClimax ? scaled.comboThresholds : [],
    comboBonuses: s.settings.comboClimax ? scaled.comboBonuses : [],
  };
}

// ------------------------------------------------------------------ views

export function lobbyView(s: RoomState) {
  return {
    roomId: s.roomId,
    code: s.code,
    kind: s.kind,
    phase: s.phase,
    hostId: s.hostId,
    settings: s.settings,
    players: Object.values(s.players)
      .filter((p) => !p.left)
      .map((p) => ({
        userId: p.userId,
        nickname: p.nickname,
        ready: p.ready,
        connected: p.connected,
        total: p.total,
        ...(p.looks ? { looks: p.looks } : {}),
      })),
    lobbyExpiresAt: s.lobbyExpiresAt,
    ...(s.entry?.required
      ? { entry: { required: true, cost: s.entry.cost, status: s.entry.status, payerId: s.entry.payerId } }
      : {}),
  };
}

/**
 * Per-socket replies outside the ordered room stream. They are sent without a save, so they must not consume a
 * sequence number: after hibernation the unsaved counter would rewind and the next broadcast would reuse a number
 * the client had already accepted (and drop as a duplicate). Keep in sync with UNORDERED_TYPES in the mobile client.
 */
export const UNORDERED_SERVER_TYPES: ReadonlySet<string> = new Set(['PONG', 'ERROR', 'SNAPSHOT']);

/** Sequence number for an outgoing envelope: ordered broadcasts take the next one (saved by the same apply); replies
 * carry the current one. A SNAPSHOT therefore tells the client exactly where the stream stands. */
export function envelopeSeq(s: { seq: number } | null, type: string): number {
  if (!s) return 0;
  if (UNORDERED_SERVER_TYPES.has(type)) return s.seq;
  s.seq += 1;
  return s.seq;
}

function presentationRules(rules: PvpScoringRules) {
  return {
    speedEnabled: rules.speedEnabled,
    climax: rules.climaxTenths,
    ...(rules.finalBonusPoints !== undefined ? { finalBonusPoints: rules.finalBonusPoints } : {}),
    comboThresholds: rules.comboThresholds,
    comboBonuses: rules.comboBonuses,
    climaxAppliesTo: rules.climaxAppliesTo,
    baseScore: rules.baseScore,
    answerTimeMs: rules.answerTimeMs,
    speedThresholdsMs: rules.speedThresholdsMs,
    speedBonuses: rules.speedBonuses,
  };
}

function questionView(s: RoomState, q: PlanQuestion) {
  return {
    ...q.public,
    questionIndex: q.index,
    opensAt: s.qOpenedAt,
    deadlineAt: s.qDeadline,
    limitMs: s.rules!.answerTimeMs,
  };
}

/** Per-player snapshot for RESUME: never contains other players' answers or the correct answer before reveal. */
export function snapshotFor(s: RoomState, userId: string, now = Date.now()) {
  const q = s.plan && s.qIndex >= 0 ? s.plan.questions[s.qIndex] : null;
  const me = s.players[userId];
  return {
    ...lobbyView(s),
    matchId: s.matchId,
    questionIndex: s.qIndex,
    questionCount: s.plan?.questions.length ?? s.settings.questionCount,
    ...(s.rules ? { rules: presentationRules(s.rules) } : {}),
    question: q && (s.phase === 'QUESTION' || s.phase === 'REVEAL') ? questionView(s, q) : null,
    myStreak: me?.streak ?? 0,
    // finished questions only: the open one stays unknown until its reveal
    myMarks:
      s.plan && me && s.qIndex >= 0
        ? s.plan.questions
            .slice(0, s.phase === 'QUESTION' ? s.qIndex : s.qIndex + 1)
            .map((_, i) => !!me.answers[i]?.correct)
        : [],
    myAnswer:
      q && me
        ? me.answers[s.qIndex]
          ? { locked: true, optionId: me.answers[s.qIndex]!.optionId }
          : { locked: false }
        : null,
    lockedUserIds:
      q && s.phase === 'QUESTION'
        ? Object.values(s.players)
            .filter((p) => !p.left && p.answers[s.qIndex])
            .map((p) => p.userId)
        : [],
    reveal: s.phase === 'REVEAL' && q ? revealPayload(s, q) : null,
    phaseEndsAt: s.phaseEndsAt,
    ...(s.cs ? { survival: publicCsView(s.cs) } : {}),
    ...(s.duel && s.phase !== 'COUNTDOWN' ? { duel: duelPayload(s, [], s.endedAt ?? 0) } : {}),
    ...(s.topicPick && !s.plan && s.players[userId] ? { duelTopics: topicPickView(s, userId, now) } : {}),
    ...(s.plan?.legs ? { duelLegs: s.plan.legs } : {}),
    ...(s.endStatus ? { result: resultPayload(s) } : {}),
    ...(s.nextRoomId ? { nextRoomId: s.nextRoomId } : {}),
    ...(s.nextCode ? { nextCode: s.nextCode } : {}),
  };
}

/** 回到房間: the host of an ended friend room tells the others where the next room is. Joining stays with the API. */
export function announceNextRoom(s: RoomState, userId: string, code: string, roomId?: string): Step {
  if (s.kind !== 'ROOM' || (s.phase !== 'FINISHED' && s.phase !== 'ABORTED'))
    throw new RoomError('INVALID_STATE', 'the game is still running');
  if (userId !== s.hostId) throw new RoomError('FORBIDDEN', 'only the host opens the next room');
  if (roomId && code !== s.code) throw new RoomError('INVALID_STATE', 'room code changed');
  return step({ ...s, nextCode: code, ...(roomId ? { nextRoomId: roomId } : {}) }, [
    { to: 'all', type: 'ROOM_NEXT', payload: { code, ...(roomId ? { roomId } : {}) } },
  ]);
}

function revealPayload(s: RoomState, q: PlanQuestion) {
  return {
    questionIndex: q.index,
    correctOptionId: q.key.correctOptionId,
    officialAnswer: q.key.canonical,
    nextAt: s.phaseEndsAt,
    results: Object.values(s.players).map((p) => {
      const a = p.answers[q.index];
      const speed = a?.correct && a.elapsedMs !== null && s.rules ? speedBonus(s.rules, a.elapsedMs) : 0;
      const combo = a?.correct && s.rules ? comboBonus(s.rules, p.streak) : 0;
      let previousStreak = 0;
      if (!a?.correct) {
        for (let i = q.index - 1; i >= 0 && p.answers[i]?.correct; i--) previousStreak++;
      }
      return {
        userId: p.userId,
        correct: a?.correct ?? false,
        points: a?.points ?? 0,
        total: p.total,
        streak: p.streak,
        optionId: a?.optionId ?? null,
        ...(a?.kind === 'PASS' || a?.kind === 'TIMEOUT' ? { missed: a.kind } : {}),
        ...(combo ? { comboBonus: combo } : {}),
        ...(speed > 0 ? { speedBonus: speed } : {}),
        ...(previousStreak > 0 ? { previousStreak } : {}),
      };
    }),
  };
}

// ------------------------------------------------------------------ membership

/**
 * Reconnect tickets (plan §06: reconnect within the grace period using a short-lived ticket). Only a player already in
 * this room or match, or an expected ranked participant, may get a fresh one; a closed room issues none. A renewed
 * ticket is therefore never a way into a lobby without the room code, invite link and block checks of /rooms/join.
 */
export function canRenewTicket(s: RoomState, userId: string): boolean {
  if (s.phase === 'FINISHED' || s.phase === 'ABORTED') return false;
  const p = s.players[userId];
  if (p) return !p.left && !p.abandoned;
  return s.kind === 'RANKED' && s.expected.includes(userId);
}

function rankedPlanRequest(cfg: GameConfig, s: RoomState): Effect[] {
  if (s.kind !== 'RANKED' || s.phase !== 'WAITING' || !s.expected.every((u) => s.players[u]?.connected)) return [];
  const base = { kind: 'REQUEST_PLAN' as const, matchId: s.matchId!, userIds: [...s.expected] };
  if (!isDuel(s) || !cfg.quizDuel.rankedTopicPick || s.plan) return [base];
  if (!s.topicPick) return [{ ...base, stage: 'TOPICS' }];
  return s.topicPick.done ? [{ ...base, topicPicks: { ...s.topicPick.picks } }] : [];
}

/** What a player sees of the topic pick: the options, the deadline, their own pick and whether each player picked. */
function topicPickView(s: RoomState, userId: string, now: number) {
  const t = s.topicPick!;
  return {
    options: t.options,
    deadline: t.deadline,
    /** the client counts down from this (its own clock may differ from the server's) */
    msLeft: Math.max(0, t.deadline - now),
    myPick: t.picks[userId] ?? null,
    picked: Object.fromEntries(Object.keys(t.picks).map((u) => [u, t.picks[u] !== null])),
    done: t.done,
  };
}

function topicPickOut(s: RoomState, now: number): Outbound[] {
  return Object.keys(s.topicPick!.picks).map((u) => ({
    to: u,
    type: 'DUEL_TOPICS' as const,
    payload: topicPickView(s, u, now),
  }));
}

/** The API answered with the topics players may pick: the pick starts now. */
export function duelTopicsLoaded(cfg: GameConfig, s0: RoomState, options: DuelTopicOption[], now: number): Step {
  if (s0.kind !== 'RANKED' || s0.phase !== 'WAITING' || s0.topicPick || s0.plan || !isDuel(s0)) return step(s0);
  if (!options.length) return planFailed(s0, 'no 極限攻防 topics are published', now);
  const s = structuredClone(s0);
  s.topicPick = {
    options,
    picks: Object.fromEntries(s.expected.map((u) => [u, null])),
    deadline: now + cfg.quizDuel.topicPickSeconds * 1000,
    done: false,
  };
  return step(s, topicPickOut(s, now));
}

function closeTopicPick(cfg: GameConfig, s: RoomState): Effect[] {
  s.topicPick!.done = true;
  return rankedPlanRequest(cfg, s);
}

/** A player picks the topic of their leg. The opponent only learns that a pick was made, not which. */
export function pickDuelTopic(cfg: GameConfig, s0: RoomState, userId: string, topicId: string, now: number): Step {
  const t = s0.topicPick;
  if (!t || t.done || s0.phase !== 'WAITING') throw new RoomError('INVALID_STATE', 'no topic pick is running');
  if (!Object.hasOwn(t.picks, userId)) throw new RoomError('FORBIDDEN', 'not a participant of this match');
  if (t.picks[userId] !== null) throw new RoomError('CONFLICT', 'you already picked a topic');
  if (!t.options.some((o) => o.topicId === topicId)) throw new RoomError('VALIDATION_FAILED', 'unknown topic');
  const s = structuredClone(s0);
  s.topicPick!.picks[userId] = topicId;
  const effects = Object.values(s.topicPick!.picks).every((p) => p !== null) ? closeTopicPick(cfg, s) : [];
  return step(s, topicPickOut(s, now), effects);
}

export function join(
  cfg: GameConfig,
  s0: RoomState,
  user: {
    userId: string;
    nickname: string;
    looks?: PlayerLooks;
    lockId?: string | null;
    sessionId?: string | null;
    connectionId?: string;
  },
  now: number,
): Step {
  const s = structuredClone(s0);
  const existing = s.players[user.userId];
  if (
    s.phase === 'FINISHED' ||
    s.phase === 'ABORTED' ||
    (s.phase === 'LOBBY' && now >= s.lobbyExpiresAt) ||
    (s.kind === 'RANKED' && s.phase === 'WAITING' && now >= s.phaseEndsAt)
  )
    throw new RoomError('ROOM_CLOSED', 'room is closed');
  const expectedLock = s.expectedLocks?.[user.userId];
  if (s.kind === 'RANKED' && (!s.expected.includes(user.userId) || (expectedLock && expectedLock !== user.lockId)))
    throw new RoomError('FORBIDDEN', 'not a participant of this match');
  if (user.lockId && Object.hasOwn(s.revokedLocks ?? {}, user.lockId))
    throw new RoomError('FORBIDDEN', 'activity lock has been revoked');
  if (existing && !existing.left) {
    if (existing.lockId && existing.lockId !== user.lockId)
      throw new RoomError('FORBIDDEN', 'activity lock does not match');
    if (
      existing.abandoned ||
      (existing.disconnectedAt !== null && now >= existing.disconnectedAt + cfg.room.reconnectGraceMs)
    )
      throw new RoomError('FORBIDDEN', 'reconnect grace expired');
    const wasAway = !existing.connected;
    existing.connected = true;
    existing.disconnectedAt = null;
    if (user.lockId) existing.lockId = user.lockId;
    if (user.sessionId) existing.sessionId = user.sessionId;
    existing.connectionId = user.connectionId;
    // a reconnect carries the outfit worn now; without one (flag turned off) the room stops showing it
    if (user.looks) existing.looks = user.looks;
    else delete existing.looks;
    const back = wasAway && hasMatchLock(s) ? [lockChange(s, user.userId, 'IN_MATCH', 'reconnected')] : [];
    return step(
      s,
      [
        { to: user.userId, type: 'SNAPSHOT', payload: snapshotFor(s, user.userId, now) },
        { to: 'all', type: 'LOBBY', payload: lobbyView(s) },
      ],
      [...lockEffects(back), ...rankedPlanRequest(cfg, s)],
    );
  }
  if (s.kind === 'RANKED' && (existing?.left || s.phase !== 'WAITING'))
    throw new RoomError('FORBIDDEN', 'not a participant of this match');
  if (s.kind === 'ROOM' && s.phase !== 'LOBBY') throw new RoomError('INVALID_STATE', 'match already started');
  const active = Object.values(s.players).filter((p) => !p.left).length;
  if (active >= s.settings.maxPlayers) throw new RoomError('ROOM_FULL', 'room is full');
  s.players[user.userId] = {
    userId: user.userId,
    nickname: user.nickname,
    ...(user.looks ? { looks: user.looks } : {}),
    connected: true,
    ready: s.kind === 'RANKED',
    left: false,
    abandoned: false,
    disconnectedAt: null,
    total: 0,
    correct: 0,
    answered: 0,
    validSubmissions: 0,
    streak: 0,
    emotesUsed: 0,
    lastEmoteAt: Number.MIN_SAFE_INTEGER, // no emote yet
    answers: {},
    lockId: user.lockId ?? s.expectedLocks?.[user.userId] ?? null,
    sessionId: user.sessionId ?? null,
    connectionId: user.connectionId,
  };
  if (!s.hostId && s.kind === 'ROOM') s.hostId = user.userId;
  const out: Outbound[] = [
    { to: user.userId, type: 'SNAPSHOT', payload: snapshotFor(s, user.userId, now) },
    { to: 'all', type: 'LOBBY', payload: lobbyView(s) },
  ];
  return step(s, out, rankedPlanRequest(cfg, s));
}

export function setReady(s0: RoomState, userId: string, ready: boolean): Step {
  const s = structuredClone(s0);
  const p = s.players[userId];
  if (!p || p.left) throw new RoomError('FORBIDDEN', 'not in room');
  if (s.phase !== 'LOBBY') throw new RoomError('INVALID_STATE', 'not in lobby');
  p.ready = ready;
  return step(s, [{ to: 'all', type: 'LOBBY', payload: lobbyView(s) }]);
}

/**
 * The host changes what the room will play while everyone stays in the lobby (Owner request 2026-12-30). The API has
 * validated the settings against the room's release. Everyone else says 準備 again: they agreed to other settings.
 */
export function changeSettings(s0: RoomState, userId: string, settings: RoomSettings): Step {
  if (s0.kind !== 'ROOM' || s0.phase !== 'LOBBY') throw new RoomError('INVALID_STATE', 'not in lobby');
  const host = s0.players[userId];
  if (s0.hostId !== userId || !host || host.left) throw new RoomError('FORBIDDEN', 'only the host can change settings');
  const s = structuredClone(s0);
  const present = Object.values(s.players).filter((p) => !p.left);
  if (present.length > settings.maxPlayers)
    throw new RoomError('INVALID_STATE', 'too many players in the room for these settings');
  s.settings = settings;
  for (const p of present) if (p.userId !== userId) p.ready = false;
  return step(s, [{ to: 'all', type: 'LOBBY', payload: lobbyView(s) }]);
}

/**
 * A player consents to cover the whole room's entry (Owner policy P3). The DO generated reservationId; the API takes
 * the entry against the player's quote and answers with entryReserved or entryRejected. Never claimed for anyone.
 */
export function claimEntry(s0: RoomState, userId: string, quoteId: string, reservationId: string): Step {
  const s = structuredClone(s0);
  const e = s.entry;
  if (!e?.required) throw new RoomError('INVALID_STATE', 'this room has no shared entry');
  if (s.phase !== 'LOBBY') throw new RoomError('INVALID_STATE', 'not in lobby');
  const p = s.players[userId];
  if (!p || p.left) throw new RoomError('FORBIDDEN', 'not in room');
  if (e.status !== 'OPEN') throw new RoomError('CONFLICT', 'the room entry is already covered');
  e.status = 'CLAIMING';
  e.payerId = userId;
  e.quoteId = quoteId;
  e.reservationId = reservationId;
  return step(
    s,
    [{ to: 'all', type: 'LOBBY', payload: lobbyView(s) }],
    [{ kind: 'ENTRY_RESERVE', userId, quoteId, reservationId }],
  );
}

/** The API took the payer's entry. A late answer for a claim that already ended changes nothing (it was released). */
export function entryReserved(s0: RoomState, reservationId: string): Step {
  if (s0.entry?.status !== 'CLAIMING' || s0.entry.reservationId !== reservationId) return step(s0);
  const s = structuredClone(s0);
  s.entry!.status = 'HELD';
  return step(s, [{ to: 'all', type: 'LOBBY', payload: lobbyView(s) }]);
}

/** The API refused the reservation (nothing was charged): the entry is open again and the claimant is told why. */
export function entryRejected(s0: RoomState, reservationId: string, code: string, message: string): Step {
  if (s0.entry?.status !== 'CLAIMING' || s0.entry.reservationId !== reservationId) return step(s0);
  const s = structuredClone(s0);
  const e = s.entry!;
  const payer = e.payerId!;
  e.status = 'OPEN';
  e.payerId = null;
  e.quoteId = null;
  e.reservationId = null;
  e.round++;
  return step(s, [
    { to: payer, type: 'ERROR', payload: { code, message } },
    { to: 'all', type: 'LOBBY', payload: lobbyView(s) },
  ]);
}

/** Host starts: needs ≥ minPlayers connected and everyone ready. The plan is requested from the API (signed). */
export function start(cfg: GameConfig, s0: RoomState, userId: string, matchId: string, now = Date.now()): Step {
  const s = structuredClone(s0);
  if (s.kind !== 'ROOM' || s.phase !== 'LOBBY') throw new RoomError('INVALID_STATE', 'cannot start now');
  if (s.hostId !== userId) throw new RoomError('FORBIDDEN', 'only the host can start');
  const present = Object.values(s.players).filter((p) => !p.left && p.connected);
  if (present.length < cfg.room.minPlayers)
    throw new RoomError('INVALID_STATE', `need at least ${cfg.room.minPlayers} players`);
  if (present.some((p) => !p.ready && p.userId !== s.hostId))
    throw new RoomError('INVALID_STATE', 'everyone must be ready');
  if (s.entry?.required && s.entry.status !== 'HELD')
    throw new RoomError('ENTRY_REQUIRED', 'one player must cover the room entry first');
  if (isSurvival(s) && !cfg.flags.categorySurvival)
    throw new RoomError('MODE_DISABLED', 'category survival is disabled');
  if (isSurvival(s) && present.length > Math.min(s.settings.maxPlayers, cfg.survival.maxPlayers))
    throw new RoomError('INVALID_STATE', 'too many players for this mode');
  if (isDuel(s) && !(cfg.flags.quizDuel && cfg.quizDuel.friendRooms))
    throw new RoomError('MODE_DISABLED', 'quiz duel is disabled');
  if (isDuel(s) && present.length !== 2) throw new RoomError('INVALID_STATE', 'quiz duel needs exactly 2 players');
  // players who are not present when the match starts are removed from it (their lobby lock ends)
  const removed: LockChange[] = [];
  for (const p of Object.values(s.players))
    if (!p.connected && !p.left) {
      p.left = true;
      revoke(s, p.userId, now);
      removed.push(lockChange(s, p.userId, 'CANCELLED', 'not present at start'));
    }
  s.matchId = matchId;
  s.phase = 'WAITING';
  const ids = present.map((p) => p.userId);
  return step(
    s,
    [{ to: 'all', type: 'LOBBY', payload: lobbyView(s) }],
    [
      { kind: 'ROOM_STATUS', status: 'PLAYING' },
      ...lockEffects(removed),
      { kind: 'REQUEST_PLAN', matchId, userIds: ids },
    ],
  );
}

export function planLoaded(cfg: GameConfig, s0: RoomState, plan: MatchPlan, now: number, rng?: Rng): Step {
  const s = structuredClone(s0);
  if (s.phase !== 'WAITING' || plan.matchId !== s.matchId) return step(s0);
  s.plan = plan;
  if (isDuel(s)) {
    const ids = Object.values(s.players)
      .filter((p) => !p.left)
      .map((p) => p.userId);
    if (ids.length !== 2 || !rng) return planFailed(s0, 'quiz duel needs exactly 2 players', now);
    // a topic-pick plan says whose topic opens: that player starts leg 1 on their own pick
    const owners = plan.legs?.slice(0, 2).map((l) => l.ownerUserId);
    const players = (
      owners?.length === 2 && owners.every((u) => u && ids.includes(u)) && owners[0] !== owners[1]
        ? owners
        : shuffled(rng, ids)
    ) as [string, string];
    const pool = plan.questions.map((q) => ({
      index: q.index,
      difficulty: q.difficulty ?? null,
      answerLength: [...(q.key.canonical ?? '')].length,
      leg: q.leg ?? 0,
    }));
    const rules = duelRules(cfg);
    try {
      s.duel = createDuelState({
        rules,
        ...(cfg.quizDuel.legs === 3
          ? { coin: (rng.nextUint32() & 1) === 0 ? ('HEADS' as const) : ('TAILS' as const) }
          : {}),
        players,
        ...(plan.legs
          ? { legStreams: buildDuelLegStreams(pool, players, rules.legs, rng) }
          : { streams: buildDuelStreams(pool, players, rng) }),
        now: now + introMs(cfg, s),
      }).state;
    } catch (e) {
      if (e instanceof DuelError) return planFailed(s0, e.message, now);
      throw e;
    }
  }
  // Short-term exposure uses the same opening evidence even when bitmap selection is disabled.
  s.exposedQuestions = {};
  s.rules = effectiveRules(cfg, s);
  if (s.entry?.status === 'HELD') s.entry.status = 'COMMITTED';
  s.phase = 'COUNTDOWN';
  s.phaseEndsAt = now + introMs(cfg, s);
  const active = Object.values(s.players).filter((p) => !p.left);
  // friend rooms: the lobby locks become match locks now that the match really starts (ranked: at handoff)
  const toMatch: LockChange[] = [];
  if (s.kind === 'ROOM') {
    for (const p of active) {
      toMatch.push(lockChange(s, p.userId, 'IN_MATCH', 'match started'));
      if (!p.connected) toMatch.push(lockChange(s, p.userId, 'DISCONNECTED', 'socket lost before plan loaded'));
    }
  }
  return step(
    s,
    [
      {
        to: 'all',
        type: 'MATCH_START',
        payload: {
          matchId: s.matchId,
          questionCount: plan.questions.length,
          answerMode: s.settings.answerMode,
          ...(s.duel
            ? {
                mode: 'QUIZ_DUEL',
                duel: { rules: s.duel.rules, order: s.duel.players, ...(plan.legs ? { legs: plan.legs } : {}) },
              }
            : {}),
          startsAt: s.phaseEndsAt,
          // fixed for the whole match and shown to players before the first question (v1.5 §03)
          rules: presentationRules(s.rules),
          players: active.map((p) => ({ userId: p.userId, nickname: p.nickname })),
        },
      },
    ],
    lockEffects(toMatch),
  );
}

export function planFailed(s0: RoomState, reason: string, now: number): Step {
  const s = structuredClone(s0);
  if (s.kind === 'RANKED')
    return endMatch(s, 'NO_CONTEST', now, [
      { to: 'all', type: 'ERROR', payload: { code: 'POOL_UNAVAILABLE', message: reason } },
    ]);
  // rooms return to the lobby so the host can change settings; the shared entry is refunded (a new claim is needed)
  s.phase = 'LOBBY';
  s.matchId = null;
  const released = releaseEntry(s, 'START_FAILED');
  return step(
    s,
    [
      { to: 'all', type: 'ERROR', payload: { code: 'POOL_UNAVAILABLE', message: reason } },
      { to: 'all', type: 'LOBBY', payload: lobbyView(s) },
    ],
    [{ kind: 'ROOM_STATUS', status: 'OPEN' }, ...released],
  );
}

// ------------------------------------------------------------------ gameplay

function openQuestion(cfg: GameConfig, s: RoomState, now: number, out: Outbound[]) {
  const q = s.plan!.questions[s.qIndex]!;
  s.phase = 'QUESTION';
  delete s.pendingLocks;
  delete s.lockFlushAt;
  s.qOpenedAt = now;
  if (s.exposedQuestions) {
    for (const player of Object.values(s.players)) {
      if (!player.left) s.exposedQuestions[player.userId] = s.qIndex + 1;
    }
  }
  s.qDeadline = now + s.rules!.answerTimeMs;
  s.phaseEndsAt = s.qDeadline;
  out.push({
    to: 'all',
    type: 'QUESTION',
    payload: questionView(s, q),
  });
  void cfg;
}

function judge(
  s: RoomState,
  q: PlanQuestion,
  msg: Extract<ClientMessage, { type: 'ANSWER' }>['payload'],
): { correct: boolean; kind: JudgedAnswer['kind']; optionId: string | null } {
  if (msg.answerMode !== q.key.answerMode) throw new RoomError('ANSWER_MODE_MISMATCH', 'answer mode mismatch');
  if (msg.answerMode === 'MULTIPLE_CHOICE') {
    if (!q.key.optionIds.includes(msg.optionId)) throw new RoomError('INVALID_ANSWER_PAYLOAD', 'unknown option');
    return { correct: msg.optionId === q.key.correctOptionId, kind: 'OPTION', optionId: msg.optionId };
  }
  if (msg.action === 'PASS') return { correct: false, kind: 'PASS', optionId: null };
  const raw = msg.answerText ?? '';
  const rej = validateInput(raw, s.plan!.textLimits);
  if (rej)
    throw new RoomError(
      'INVALID_ANSWER_PAYLOAD',
      rej === 'EMPTY' ? 'answer is empty (not submitted)' : `answer rejected: ${rej}`,
    );
  const r = judgeText(raw, {
    canonical: q.key.canonical!,
    aliases: q.key.aliases,
    negatives: q.key.negatives,
    profileId: q.key.profile!,
  });
  return { correct: r.correct, kind: 'TEXT', optionId: null };
}

export function answer(
  cfg: GameConfig,
  s0: RoomState,
  userId: string,
  msg: Extract<ClientMessage, { type: 'ANSWER' }>,
  now: number,
): Step {
  const s = structuredClone(s0);
  const p = s.players[userId];
  if (!p || p.left) throw new RoomError('FORBIDDEN', 'not in match');
  if (s.phase !== 'QUESTION' || now < s.qOpenedAt) throw new RoomError('INVALID_STATE', 'no open question');
  if (msg.payload.questionIndex !== s.qIndex) throw new RoomError('INVALID_STATE', 'stale question');
  if (p.answers[s.qIndex]) {
    // first valid answer wins; duplicates/retries are acknowledged without change
    return step(s0, [
      {
        to: userId,
        type: 'ANSWER_ACK',
        requestId: msg.requestId,
        payload: { questionIndex: s.qIndex, locked: true, duplicate: true },
      },
    ]);
  }
  if (now > s.qDeadline) throw new RoomError('EXPIRED', 'deadline passed');
  const q = s.plan!.questions[s.qIndex]!;
  const j = judge(s, q, msg.payload);
  const elapsed = now - s.qOpenedAt;
  const sc = scoreQuestion(
    s.rules!,
    s.qIndex,
    { correct: j.correct, kind: j.kind, elapsedMs: elapsed, limitMs: s.rules!.answerTimeMs },
    p.streak,
  );
  p.answers[s.qIndex] = {
    correct: j.correct,
    kind: j.kind,
    elapsedMs: elapsed,
    optionId: j.optionId,
    points: sc.total,
  };
  p.answered++;
  if (j.kind !== 'PASS') p.validSubmissions++;
  const out: Outbound[] = [
    { to: userId, type: 'ANSWER_ACK', requestId: msg.requestId, payload: { questionIndex: s.qIndex, locked: true } },
  ];
  const active = Object.values(s.players).filter((x) => !x.left && !x.abandoned);
  // Who locked, never what or how fast. 1v1 sees the opponent at once; larger rooms get one delta per window so a
  // 12-player question is not 12 frames to 12 players. The answer itself was already timed above.
  if (active.length <= 2) out.push(lockedMsg(s.qIndex, [userId]));
  else {
    s.pendingLocks = [...(s.pendingLocks ?? []), userId];
    s.lockFlushAt ??= now + WS_LOCK_BATCH_MS;
  }
  const lockedCount = active.filter((x) => x.answers[s.qIndex]).length;
  // Pressure trial (v1.5 §19.2): friend rooms only, opt-in, 1v1 only. The first valid non-PASS submission of the
  // question, right or wrong (correctness must not leak), shortens the deadline once to
  // min(original, max(start + minElapsedMs, received + remainingMs)). Speed buckets keep the original time.
  const pr = cfg.room.pressure;
  if (
    s.kind === 'ROOM' &&
    s.settings.pressureTrial &&
    pr.enabled &&
    active.length === 2 &&
    j.kind !== 'PASS' &&
    s.pressuredQ !== s.qIndex
  ) {
    s.pressuredQ = s.qIndex;
    const revised = Math.min(s.qDeadline, Math.max(s.qOpenedAt + pr.minElapsedMs, now + pr.remainingMs));
    if (revised < s.qDeadline) {
      s.qDeadline = revised;
      s.phaseEndsAt = revised;
      out.push({ to: 'all', type: 'DEADLINE_REVISION', payload: { questionIndex: s.qIndex, deadlineAt: revised } });
    }
  }
  if (lockedCount === active.length) return toReveal(cfg, s, now, out);
  return step(s, out);
}

function lockedMsg(questionIndex: number, userIds: string[]): Outbound {
  return { to: 'all', type: 'PLAYER_LOCKED', payload: { questionIndex, userIds } }; // no answer content
}

/** Sends the waiting lock marks as one message (rooms of 3+). */
function flushLocks(s: RoomState, out: Outbound[]) {
  if (s.pendingLocks?.length) out.push(lockedMsg(s.qIndex, s.pendingLocks));
  delete s.pendingLocks;
  delete s.lockFlushAt;
}

function toReveal(cfg: GameConfig, s: RoomState, now: number, out: Outbound[] = []): Step {
  flushLocks(s, out);
  const q = s.plan!.questions[s.qIndex]!;
  for (const p of Object.values(s.players)) {
    if (p.left) continue;
    const a = p.answers[s.qIndex];
    if (!a) {
      p.answers[s.qIndex] = { correct: false, kind: 'TIMEOUT', elapsedMs: null, optionId: null, points: 0 };
      p.streak = 0;
      continue;
    }
    if (a.correct) {
      p.streak++;
      p.correct++;
      p.total += a.points;
    } else p.streak = 0;
  }
  s.phase = 'REVEAL';
  // the last question is announced across the screen first, and that must not cost anybody a second of their clock
  const lastIsNext = s.qIndex === s.plan!.questions.length - 2;
  s.phaseEndsAt = now + cfg.room.revealMs + (lastIsNext ? FINALE_INTRO_MS : 0);
  out.push({ to: 'all', type: 'REVEAL', payload: revealPayload(s, q) });
  return step(s, out);
}

export function emote(cfg: GameConfig, s0: RoomState, userId: string, emoteId: string, now: number): Step {
  const s = structuredClone(s0);
  const p = s.players[userId];
  if (!p || p.left) throw new RoomError('FORBIDDEN', 'not in room');
  if (!cfg.flags.emotes) throw new RoomError('MODE_DISABLED', 'emotes are disabled');
  const phase = s.phase === 'LOBBY' || s.phase === 'WAITING' ? 'LOBBY' : s.phase;
  if (!(cfg.emotes.allowedPhases as string[]).includes(phase))
    throw new RoomError('INVALID_STATE', 'emotes not allowed now');
  if (p.emotesUsed >= cfg.emotes.perMatchCap) throw new RoomError('RATE_LIMITED', 'emote limit reached');
  if (now - p.lastEmoteAt < cfg.emotes.cooldownMs) throw new RoomError('RATE_LIMITED', 'emote cooldown');
  if (!(cfg.emotes.defaultIds as string[]).includes(emoteId)) throw new RoomError('VALIDATION_FAILED', 'unknown emote');
  p.emotesUsed++;
  p.lastEmoteAt = now;
  return step(s, [{ to: 'all', type: 'EMOTE', payload: { userId, emoteId } }]);
}

export function leave(cfg: GameConfig, s0: RoomState, userId: string, now: number, lockId?: string): Step {
  const s = structuredClone(s0);
  const p = s.players[userId];
  if (p?.lockId && lockId && p.lockId !== lockId) return step(s0);
  if (!p && lockId && (s.phase === 'LOBBY' || s.phase === 'WAITING')) {
    if (Object.hasOwn(s.revokedLocks ?? {}, lockId)) return step(s0);
    revoke(s, userId, now, lockId);
    return step(s, [], lockEffects([{ ...lockChange(s, userId, 'CANCELLED', 'left before connecting'), lockId }]));
  }
  if (!p || p.left) return step(s0);
  p.left = true;
  p.connected = false;
  revoke(s, userId, now, lockId ?? p.lockId);
  const out: Outbound[] = [];
  if (s.phase === 'LOBBY') {
    // leaving before the match starts ends the lock now; a payer leaving gets the shared entry back
    const effects = lockEffects([lockChange(s, userId, 'CANCELLED', 'left before start')]);
    if (s.entry?.payerId === userId) effects.push(...releaseEntry(s, 'PAYER_LEFT'));
    if (s.hostId === userId) s.hostId = Object.values(s.players).find((x) => !x.left)?.userId ?? null;
    if (!s.hostId) return endRoom(s, effects, now);
    out.push({ to: 'all', type: 'LOBBY', payload: lobbyView(s) });
    return step(s, out, effects);
  }
  if (MATCH_PHASES.includes(s.phase)) {
    // leaving a running match is a forfeit: the lock stays until the match is settled
    p.abandoned = true;
    if (s.phase === 'SURVIVAL') {
      // a survival player who leaves is eliminated (LEFT); the game goes on for the others
      const effects = lockEffects([lockChange(s, userId, 'FORFEITED', 'left during match')]);
      const r = csApply(cfg, s, leaveCs(s.cs!, userId, now, survivalLimits(cfg)), now);
      return { ...r, effects: [...effects, ...r.effects] };
    }
    const effects = hasMatchLock(s) ? lockEffects([lockChange(s, userId, 'FORFEITED', 'left during match')]) : [];
    const r = checkForfeit(cfg, s, now, out);
    return { ...r, effects: [...effects, ...r.effects] };
  }
  return step(s, out);
}

/**
 * Matchmaker handoff failed after this ranked room was primed: close it without touching anyone's lock (the players
 * are still in the queue, holding their queue locks).
 */
export function abortUnstarted(s0: RoomState, now: number): Step {
  if (s0.kind !== 'RANKED' || s0.phase !== 'WAITING' || s0.plan || Object.keys(s0.players).length) return step(s0);
  const s = structuredClone(s0);
  s.phase = 'ABORTED';
  s.endStatus = 'NO_CONTEST';
  s.endedAt = now;
  return step(s);
}

export function disconnect(s0: RoomState, userId: string, now: number): Step {
  const s = structuredClone(s0);
  const p = s.players[userId];
  if (!p?.connected || p.left || s.phase === 'FINISHED' || s.phase === 'ABORTED') return step(s0);
  p.connected = false;
  p.disconnectedAt = now;
  // a lost socket never releases the lock; during a match it is marked DISCONNECTED for the grace period
  const changes = hasMatchLock(s) && !p.abandoned ? [lockChange(s, userId, 'DISCONNECTED', 'socket lost')] : [];
  return step(s, [{ to: 'all', type: 'LOBBY', payload: lobbyView(s) }], lockEffects(changes));
}

/** Ranked: an abandoning player loses; if fewer than 2 active players remain the match ends now. */
function checkForfeit(cfg: GameConfig, s: RoomState, now: number, out: Outbound[]): Step {
  const active = Object.values(s.players).filter((p) => !p.left && !p.abandoned);
  if (s.phase === 'WAITING' && !s.plan) {
    return endMatch(s, 'NO_CONTEST', now, out);
  }
  if (s.phase === 'SURVIVAL') {
    // players whose reconnect grace ran out are eliminated as LEFT, in seat order
    let r = step(s, out);
    for (const p of Object.values(s.players))
      if (
        p.abandoned &&
        r.state.phase === 'SURVIVAL' &&
        r.state.cs!.players.some((x) => x.id === p.userId && x.alive)
      ) {
        const next = csApply(cfg, r.state, leaveCs(r.state.cs!, p.userId, now, survivalLimits(cfg)), now);
        r = { state: next.state, out: [...r.out, ...next.out], effects: [...r.effects, ...next.effects] };
      }
    return r;
  }
  if (s.duel && (s.phase === 'DUEL' || s.phase === 'COUNTDOWN')) {
    // a duel player who leaves (or whose reconnect grace ran out) loses the running leg and every leg left
    let d = s.duel;
    const events: DuelEvent[] = [];
    for (const p of Object.values(s.players))
      if ((p.abandoned || p.left) && d.players.includes(p.userId) && d.phase !== 'SETTLED') {
        const r = forfeitDuel(d, p.userId, now);
        d = r.state;
        events.push(...r.events);
      }
    if (d === s.duel) return step(s, out);
    s.duel = d;
    syncDuelPlayers(s);
    out.push(duelUpdate(s, events, now));
    return endMatch(s, s.kind === 'RANKED' ? 'COMPLETED' : 'ABORTED', now, out);
  }
  if (active.length < 2) return endMatch(s, s.kind === 'RANKED' ? 'COMPLETED' : 'ABORTED', now, out);
  if (s.phase === 'QUESTION') {
    const locked = active.filter((x) => x.answers[s.qIndex]).length;
    if (locked === active.length) return toReveal(cfg, s, now, out);
  }
  return step(s, out);
}

function endRoom(s: RoomState, effects: Effect[], now: number, reason: EntryReleaseReason = 'CANCELLED'): Step {
  s.phase = 'FINISHED';
  s.endStatus = null;
  const released = releaseEntry(s, reason);
  const remaining: LockChange[] = [];
  for (const p of Object.values(s.players))
    if (!p.left) {
      p.left = true;
      revoke(s, p.userId, now);
      remaining.push(lockChange(s, p.userId, 'CANCELLED', 'room closed'));
    }
  return step(
    s,
    [{ to: 'all', type: 'ROOM_CLOSED', payload: { reason: 'empty' } }],
    [...effects, ...lockEffects(remaining), { kind: 'ROOM_STATUS', status: 'CLOSED' }, ...released],
  );
}

function endMatch(
  s: RoomState,
  status: 'COMPLETED' | 'ABORTED' | 'NO_CONTEST',
  now: number,
  out: Outbound[] = [],
): Step {
  s.phase = status === 'COMPLETED' ? 'FINISHED' : 'ABORTED';
  s.endStatus = status;
  s.endedAt = now;
  out.push({ to: 'all', type: 'MATCH_END', payload: resultPayload(s) });
  // participants: everyone still in, plus those who forfeited; lobby leavers already ended their lock
  const participants = Object.values(s.players)
    .filter((p) => !p.left || p.abandoned)
    .map((p) => p.userId);
  const settles = !!(s.matchId && s.plan);
  const changes = settles
    ? participants.map((u) => lockChange(s, u, 'SETTLEMENT_PENDING', 'match ended'))
    : [...participants, ...s.expected.filter((u) => !s.players[u])].map((u) =>
        lockChange(s, u, 'CANCELLED', 'match did not start'),
      );
  // locks first: the room flushes them before it sends the settlement, which completes them (COMPLETED)
  const effects: Effect[] = [...lockEffects(changes), { kind: 'ROOM_STATUS', status: 'CLOSED' }];
  if (settles) effects.push({ kind: 'SETTLE', matchId: s.matchId! });
  else effects.push(...releaseEntry(s, 'START_FAILED')); // the match never started: the shared entry is refunded
  return step(s, out, effects);
}

function resultPayload(s: RoomState) {
  const summary = { matchId: s.matchId, status: s.endStatus, endedAtMs: s.endedAt, answerMode: s.settings.answerMode };
  if (s.duel) return { ...summary, mode: 'QUIZ_DUEL', standings: standings(s), duel: duelResult(s.duel) };
  return s.cs
    ? { ...summary, mode: 'CATEGORY_SURVIVAL', standings: survivalStandings(s) }
    : { ...summary, standings: standings(s) };
}

/** Ranked holds the VS screen longer, so both players can read each other's rank, title and nameplate. */
export const RANKED_INTRO_MS = 5_000;
function introMs(cfg: GameConfig, s: RoomState) {
  return s.kind === 'RANKED' ? Math.max(RANKED_INTRO_MS, cfg.room.countdownMs) : cfg.room.countdownMs;
}

/** What a finished quiz says about one player's answers: used by the result screen's side-by-side comparison. */
function answerSummary(s: RoomState, answers: RoomState['players'][string]['answers']) {
  const asked = s.plan?.questions.length ?? 0;
  let run = 0;
  let bestStreak = 0;
  let timeMs = 0;
  let timed = 0;
  const marks: boolean[] = [];
  for (let i = 0; i < asked; i++) {
    const a = answers[i];
    const right = !!a?.correct;
    marks.push(right);
    run = right ? run + 1 : 0;
    bestStreak = Math.max(bestStreak, run);
    if (right && typeof a?.elapsedMs === 'number') {
      timeMs += a.elapsedMs;
      timed++;
    }
  }
  return { bestStreak, avgMs: timed ? Math.round(timeMs / timed) : null, marks };
}

export function standings(s: RoomState) {
  const list = Object.values(s.players)
    .filter((p) => p.answered > 0 || !p.left)
    .map((p) => ({
      userId: p.userId,
      nickname: p.nickname,
      total: p.total,
      correct: p.correct,
      abandoned: p.abandoned || p.left,
      ...(s.duel || s.cs ? {} : answerSummary(s, p.answers)),
    }));
  list.sort((a, b) => b.total - a.total || a.nickname.localeCompare(b.nickname));
  // Ranked settlement gives the match to the player who stayed, whatever the score. The review must say the same.
  if (s.kind === 'RANKED' && list.length === 2 && list[0]!.abandoned !== list[1]!.abandoned)
    return list.sort((a, b) => Number(a.abandoned) - Number(b.abandoned)).map((e, i) => ({ ...e, rank: i + 1 }));
  let rank = 0;
  let prev: number | null = null;
  return list.map((e, i) => {
    if (prev === null || e.total !== prev) rank = i + 1;
    prev = e.total;
    return { ...e, rank }; // equal totals share a rank (DRAW) — never decided by ms
  });
}

/** Time-driven transitions; call from the DO alarm. Idempotent for a given `now`. */
export function tick(cfg: GameConfig, s0: RoomState, now: number): Step {
  let s = structuredClone(s0);
  const out: Outbound[] = [];
  const changes: LockChange[] = [];
  const released: Effect[] = [];
  // reconnect grace
  for (const p of Object.values(s.players)) {
    if (!p.connected && !p.left && p.disconnectedAt !== null && now - p.disconnectedAt >= cfg.room.reconnectGraceMs) {
      if (s.phase === 'LOBBY') {
        p.left = true;
        revoke(s, p.userId, now);
        changes.push(lockChange(s, p.userId, 'CANCELLED', 'lobby disconnect timeout'));
        if (s.entry?.payerId === p.userId) released.push(...releaseEntry(s, 'PAYER_LEFT'));
        if (s.hostId === p.userId && now - p.disconnectedAt >= cfg.room.hostTransferMs) {
          s.hostId = Object.values(s.players).find((x) => !x.left && x.connected)?.userId ?? null;
        }
      } else if (MATCH_PHASES.includes(s.phase) && !p.abandoned) {
        p.abandoned = true;
        if (hasMatchLock(s)) changes.push(lockChange(s, p.userId, 'FORFEITED', 'disconnect grace expired'));
      }
    }
  }
  const effects: Effect[] = [...lockEffects(changes), ...released];
  if (s.phase === 'LOBBY') {
    if (!s.hostId || now >= s.lobbyExpiresAt || Object.values(s.players).every((p) => p.left)) {
      const r = endRoom(s, effects, now, now >= s.lobbyExpiresAt ? 'ROOM_EXPIRED' : 'CANCELLED');
      return { ...r, out: [...out, ...r.out] };
    }
    if (effects.length) out.push({ to: 'all', type: 'LOBBY', payload: lobbyView(s) });
    return step(s, out, effects);
  }
  if (s.phase === 'WAITING' && s.topicPick && !s.topicPick.done && now >= s.topicPick.deadline && !s.plan) {
    // the pick closes: a missing pick is drawn by the API
    effects.push(...closeTopicPick(cfg, s));
    out.push(...topicPickOut(s, now));
  }
  if (s.phase === 'WAITING') {
    const noShow = s.kind === 'RANKED' && now >= s.phaseEndsAt && !s.expected.every((u) => s.players[u]?.connected);
    if (!s.plan && (noShow || Object.values(s.players).some((p) => p.abandoned))) {
      const r = endMatch(s, 'NO_CONTEST', now, out); // someone never showed up: no rating change
      return { ...r, effects: [...effects, ...r.effects] };
    }
    return step(s, out, effects);
  }
  if (Object.values(s.players).some((p) => p.abandoned) && s.phase !== 'FINISHED' && s.phase !== 'ABORTED') {
    const r = checkForfeit(cfg, s, now, out);
    if (r.state.phase === 'FINISHED' || r.state.phase === 'ABORTED')
      return { ...r, effects: [...effects, ...r.effects] };
    s = r.state;
    out.splice(0, out.length, ...r.out);
  }
  if (s.phase === 'SURVIVAL' && s.cs) {
    // players whose grace ran out are out first (LEFT), then the turn clock runs
    let r = checkForfeit(cfg, s, now, out);
    if (r.state.phase === 'SURVIVAL') {
      const t = csApply(cfg, r.state, tickCs(r.state.cs!, now, survivalLimits(cfg)), now);
      r = { state: t.state, out: [...r.out, ...t.out], effects: [...r.effects, ...t.effects] };
    }
    return { ...r, effects: [...effects, ...r.effects] };
  }
  if (s.phase === 'COUNTDOWN' && now >= s.phaseEndsAt && s.duel) {
    // the duel was created to start at the end of the countdown: its opening hand-over is already running
    s.phase = 'DUEL';
    syncDuelPlayers(s);
    out.push(duelUpdate(s, [], now));
    const r = duelApply(s, tickDuel(s.duel, now), now, out);
    return { ...r, effects: [...effects, ...r.effects] };
  }
  if (s.phase === 'DUEL' && s.duel) {
    const r = duelApply(s, tickDuel(s.duel, now), now, out);
    return { ...r, effects: [...effects, ...r.effects] };
  }
  if (s.phase === 'COUNTDOWN' && now >= s.phaseEndsAt) {
    s.qIndex = 0;
    openQuestion(cfg, s, now, out);
    return step(s, out, effects);
  }
  if (s.phase === 'QUESTION' && now >= s.qDeadline) {
    const r = toReveal(cfg, s, now, out);
    return { ...r, effects: [...effects, ...r.effects] };
  }
  if (s.phase === 'QUESTION' && s.lockFlushAt !== undefined && now >= s.lockFlushAt) flushLocks(s, out);
  if (s.phase === 'REVEAL' && now >= s.phaseEndsAt) {
    if (s.qIndex + 1 >= s.plan!.questions.length) {
      const r = endMatch(s, 'COMPLETED', now, out);
      return { ...r, effects: [...effects, ...r.effects] };
    }
    s.qIndex++;
    openQuestion(cfg, s, now, out);
  }
  return step(s, out, effects);
}

/** Next instant the DO alarm must fire (null = no timer needed). */
export function nextAlarm(cfg: GameConfig, s: RoomState): number | null {
  if (s.phase === 'FINISHED' || s.phase === 'ABORTED') return null;
  const times: number[] = [];
  for (const p of Object.values(s.players))
    if (!p.connected && !p.left && !p.abandoned && p.disconnectedAt !== null)
      times.push(p.disconnectedAt + cfg.room.reconnectGraceMs);
  if (s.phase === 'LOBBY') times.push(s.lobbyExpiresAt);
  if (s.phase === 'WAITING' && s.kind === 'RANKED' && !s.plan && !s.expected.every((u) => s.players[u]?.connected))
    times.push(s.phaseEndsAt);
  if (s.phase === 'WAITING' && s.topicPick && !s.topicPick.done && !s.plan) times.push(s.topicPick.deadline);
  if (s.phase === 'COUNTDOWN' || s.phase === 'REVEAL') times.push(s.phaseEndsAt);
  if (s.phase === 'QUESTION') times.push(s.qDeadline);
  if (s.phase === 'SURVIVAL' && s.cs?.phase === 'CATEGORY_REVEAL') times.push(s.cs.revealUntil);
  if (s.phase === 'SURVIVAL' && s.cs?.phase === 'TURN') times.push(s.cs.turnDeadline);
  if (s.phase === 'SURVIVAL' && s.cs?.phase === 'VOTING' && s.cs.activeVote) times.push(s.cs.activeVote.deadline);
  if (s.phase === 'SURVIVAL' && s.cs?.phase === 'TOPIC_VOTE' && s.cs.topicVote) times.push(s.cs.topicVote.deadline);
  if (
    s.phase === 'SURVIVAL' &&
    s.cs &&
    s.cs.matchDeadline > 0 &&
    s.cs.phase !== 'SETTLED' &&
    s.cs.phase !== 'CANCELLED'
  ) {
    times.push(s.cs.matchDeadline);
  }
  if (s.phase === 'QUESTION' && s.lockFlushAt !== undefined) times.push(s.lockFlushAt);
  if (s.phase === 'DUEL' && s.duel) {
    const t = nextDuelAlarm(s.duel);
    if (t !== null) times.push(t);
  }
  return times.length ? Math.min(...times) : null;
}

/** How well a ranked player played, for the points on top of Elo. 極限攻防 has clocks of its own and only accuracy. */
function performance(s: RoomState, p: RoomState['players'][string]) {
  if (s.duel) {
    return p.validSubmissions ? { accuracyPct: Math.min(100, Math.round((p.correct * 100) / p.validSubmissions)) } : {};
  }
  const shown = s.exposedQuestions?.[p.userId] ?? s.plan?.questions.length ?? 0;
  const right = Object.values(p.answers).filter((a) => a?.correct);
  if (!shown) return {};
  const fast = right.filter((a) => typeof a?.elapsedMs === 'number' && a.elapsedMs * 3 <= (s.rules?.answerTimeMs ?? 0));
  return {
    accuracyPct: Math.min(100, Math.round((p.correct * 100) / shown)),
    fastPct: right.length ? Math.round((fast.length * 100) / right.length) : 0,
  };
}

/** Settlement payload for the API (without summaryHash, which the DO computes over canonical JSON). */
export function settlementPayload(s: RoomState) {
  return {
    matchId: s.matchId!,
    kind: s.kind,
    answerMode: s.settings.answerMode,
    seasonId: s.kind === 'RANKED' ? s.seasonId : null,
    status: s.endStatus!,
    // a duel shows only part of its plan: count the questions shown to either player instead
    questionCount: s.duel ? Math.max(1, duelShownCount(s.duel)) : (s.plan?.questions.length ?? 0),
    ...(s.exposedQuestions ? { exposedQuestions: s.exposedQuestions } : {}),
    endedAt: new Date(s.endedAt ?? 0).toISOString(),
    players: Object.values(s.players)
      .filter((p) => p.answered > 0 || !p.left || s.kind === 'RANKED')
      .map((p) => ({
        userId: p.userId,
        total: p.total,
        correct: p.correct,
        answered: p.answered,
        validSubmissions: p.validSubmissions,
        abandoned: p.abandoned || p.left,
        ...(s.kind === 'RANKED' ? performance(s, p) : {}),
      })),
  };
}

// ------------------------------------------------------------------ Category Survival (spec §23)

/** Engine limits from the room's pinned release (config.survival) and the friend-room size rule. */
export function survivalLimits(cfg: GameConfig): CsLimits {
  return {
    minPlayers: cfg.room.minPlayers,
    maxPlayers: Math.min(cfg.room.maxPlayers, cfg.survival.maxPlayers),
    revealMs: cfg.survival.revealMs,
    maxAttemptsPerTurn: cfg.survival.maxAttemptsPerTurn,
    minSubmitGapMs: cfg.survival.minSubmitGapMs,
    maxAcceptedAnswers: cfg.survival.maxAcceptedAnswers,
    voteMs: cfg.survival.voteSeconds * 1000,
    maxVotesPerTurn: cfg.survival.maxVotesPerTurn,
    maxMatchMs: cfg.survival.maxMatchMs,
    challengeMs: cfg.survival.challengeSeconds * 1000,
    votePolicy: cfg.survival.votePolicy,
    duelStrict: cfg.survival.duelStrict,
    maxDisputeSkipsPerPlayer: cfg.survival.maxDisputeSkipsPerPlayer,
    maxDisputesPerMatch: cfg.survival.maxDisputesPerMatch,
    collectUnchallenged: cfg.survival.collectUnchallenged,
  };
}

function csUpdate(s: RoomState, events: CsEvent[]): Outbound {
  return { to: 'all', type: 'CS_UPDATE', payload: { survival: publicCsView(s.cs!), events } };
}

/** Takes one engine step into the room: broadcasts it and ends the room once the game is settled or cancelled. */
function csDelta(s: RoomState, events: CsEvent[]): Outbound {
  return { to: 'all', type: 'CS_DELTA', payload: publicCsDelta(s.cs!, events) };
}

function csApply(cfg: GameConfig, s0: RoomState, r: CsStep, now: number, out: Outbound[] = []): Step {
  if (r.state === s0.cs && r.events.length === 0) return step(s0, out);
  const s = structuredClone(s0);
  s.cs = r.state;
  // Compact delta emission for V5 consensus/sub-mode transitions; preserves CS_UPDATE for v1 clients
  const useDelta =
    cfg.flags.csConsensus || cfg.flags.csCustomCategories || cfg.flags.csCoopMode || cfg.flags.csWordChainMode;
  out.push(useDelta ? csDelta(s, r.events) : csUpdate(s, r.events));
  if (s.cs.phase === 'SETTLED' || s.cs.phase === 'CANCELLED') return endSurvival(cfg, s, now, out);
  return step(s, out);
}

/**
 * The pinned bank arrived: the game starts with the players present now, in a server-shuffled order. The shared
 * entry is committed here, as planLoaded does for a quiz match (a refused or failed load refunds it instead).
 */
export function survivalLoaded(
  cfg: GameConfig,
  s0: RoomState,
  matchId: string,
  index: CategoryIndex,
  now: number,
  rng: Rng,
): Step {
  if (s0.phase !== 'WAITING' || s0.matchId !== matchId || !isSurvival(s0)) return step(s0);
  const s = structuredClone(s0);
  const settings = s.settings.survival!;
  const active = Object.values(s.players).filter((p) => !p.left);
  const limits = survivalLimits(cfg);
  let r: CsStep;
  try {
    r = startCs(
      createCsState({
        categoryId: settings.categoryId,
        outcome: settings.outcome,
        maxPlayers: s.settings.maxPlayers,
        turnSeconds: settings.turnSeconds,
        allowSpectators: settings.allowSpectators,
        validationMode:
          settings.validationMode === 'CUSTOM_CATEGORY' && cfg.flags.csCustomCategories
            ? 'CUSTOM_CATEGORY'
            : settings.validationMode === 'SYSTEM_CONSENSUS' && cfg.flags.csConsensus
              ? 'SYSTEM_CONSENSUS'
              : settings.validationMode === 'SYSTEM_CHALLENGE' && cfg.flags.csChallenge
                ? 'SYSTEM_CHALLENGE'
                : 'SYSTEM_STRICT',
        subMode:
          settings.subMode === 'COOP' && cfg.flags.csCoopMode
            ? 'COOP'
            : settings.subMode === 'WORD_CHAIN' && cfg.flags.csWordChainMode
              ? 'WORD_CHAIN'
              : settings.subMode === 'SPEED'
                ? 'SPEED'
                : 'CLASSIC',
        customCategory: cfg.flags.csCustomCategories ? settings.customCategory : undefined,
        coopTarget:
          settings.subMode === 'COOP' && cfg.flags.csCoopMode
            ? (settings.coopTarget ?? cfg.survival.coopTargetOptions[0])
            : undefined,
        wordChainLang:
          settings.subMode === 'WORD_CHAIN' && cfg.flags.csWordChainMode ? settings.wordChainLang : undefined,
        speedTurnSeconds:
          settings.subMode === 'SPEED' ? (settings.speedTurnSeconds ?? cfg.survival.speedTurnSeconds) : undefined,
      }),
      active.map((p) => p.userId),
      index,
      now,
      rng,
      limits,
    );
  } catch (e) {
    return planFailed(s0, (e as Error).message, now);
  }
  if (s.entry?.status === 'HELD') s.entry.status = 'COMMITTED';
  s.phase = 'SURVIVAL';
  s.cs = r.state;
  const toMatch: LockChange[] = [];
  for (const p of active) {
    toMatch.push(lockChange(s, p.userId, 'IN_MATCH', 'match started'));
    if (!p.connected) toMatch.push(lockChange(s, p.userId, 'DISCONNECTED', 'socket lost before bank loaded'));
  }
  return step(
    s,
    [
      {
        to: 'all',
        type: 'MATCH_START',
        payload: {
          matchId: s.matchId,
          mode: 'CATEGORY_SURVIVAL',
          answerMode: s.settings.answerMode,
          startsAt: r.state.revealUntil,
          players: active.map((p) => ({ userId: p.userId, nickname: p.nickname })),
        },
      },
      csUpdate(s, r.events),
    ],
    lockEffects(toMatch),
  );
}

function refusal(code: string): never {
  const messages: Record<string, string> = {
    NOT_RUNNING: 'no turn is open',
    NOT_YOUR_TURN: 'it is not your turn',
    TOO_FAST: 'slow down',
    TOO_MANY_ATTEMPTS: 'too many attempts this turn',
    CHALLENGE_IN_PROGRESS: 'an answer is waiting for challenges',
  };
  throw new RoomError(code === 'TOO_FAST' ? 'RATE_LIMITED' : 'INVALID_STATE', messages[code] ?? code);
}

/** The current player submits a typed answer. The judge runs on the server against the pinned bank. */
export function survivalSubmit(
  cfg: GameConfig,
  s0: RoomState,
  userId: string,
  text: string,
  index: CategoryIndex,
  now: number,
): Step {
  if (s0.phase !== 'SURVIVAL' || !s0.cs) throw new RoomError('INVALID_STATE', 'no game is running');
  if (!s0.players[userId] || s0.players[userId]!.left) throw new RoomError('FORBIDDEN', 'not a player');
  if ([...text].length > cfg.survival.maxAnswerChars) throw new RoomError('VALIDATION_FAILED', 'answer too long');
  const r = submitCs(s0.cs, userId, text, index, now, survivalLimits(cfg));
  if (r.refused) refusal(r.refused);
  return csApply(cfg, s0, r, now);
}

/** The current player gives up the turn (eliminated as PASS). */
export function survivalPass(cfg: GameConfig, s0: RoomState, userId: string, now: number): Step {
  if (s0.phase !== 'SURVIVAL' || !s0.cs) throw new RoomError('INVALID_STATE', 'no game is running');
  const r = passCs(s0.cs, userId, now);
  if (r.refused) refusal(r.refused);
  return csApply(cfg, s0, r, now);
}

/**
 * The game ended. This version keeps no rewards and sends no settlement (spec §24.6: survival rewards wait for the
 * Owner's review); the result goes to the players in MATCH_END and the locks end. The shared entry stays spent.
 */
/** Cast a consensus vote on an unknown answer during Category Survival V2 (A05). */
export function survivalVote(
  cfg: GameConfig,
  s0: RoomState,
  userId: string,
  voteId: string,
  choice: CsVoteChoice,
  now: number,
): Step {
  if (!cfg.flags.csConsensus && !cfg.flags.csCustomCategories) {
    throw new RoomError('MODE_DISABLED', 'consensus voting is disabled');
  }
  if (s0.phase !== 'SURVIVAL' || !s0.cs) throw new RoomError('INVALID_STATE', 'no game is running');
  if (!s0.players[userId] || s0.players[userId]!.left) throw new RoomError('FORBIDDEN', 'not a player');
  const r = castCsVote(s0.cs, userId, voteId, choice, now, survivalLimits(cfg));
  if (r.refused) refusal(r.refused);
  return csApply(cfg, s0, r, now);
}

/** V7 Challenge mode: challenge (true) or explicitly accept (false) the answer in its challenge window. */
export function survivalChallenge(
  cfg: GameConfig,
  s0: RoomState,
  userId: string,
  pendingId: string,
  challenge: boolean,
  now: number,
): Step {
  if (!cfg.flags.csChallenge && !cfg.flags.csCustomCategories) {
    throw new RoomError('MODE_DISABLED', 'challenge mode is disabled');
  }
  if (s0.phase !== 'SURVIVAL' || !s0.cs) throw new RoomError('INVALID_STATE', 'no game is running');
  if (!s0.players[userId] || s0.players[userId]!.left) throw new RoomError('FORBIDDEN', 'not a player');
  const limits = survivalLimits(cfg);
  const r = challenge
    ? challengeCs(s0.cs, userId, pendingId, now, limits)
    : acceptPendingCs(s0.cs, userId, pendingId, now, limits);
  if (r.refused) refusal(r.refused);
  return csApply(cfg, s0, r, now);
}

/** Cast a room topic vote before Category Survival starts (A11). */
export function survivalTopicVote(
  cfg: GameConfig,
  s0: RoomState,
  userId: string,
  categoryId: string,
  now: number,
): Step {
  if (s0.phase !== 'SURVIVAL' || !s0.cs) throw new RoomError('INVALID_STATE', 'no game is running');
  if (!s0.players[userId] || s0.players[userId]!.left) throw new RoomError('FORBIDDEN', 'not a player');
  const r = castCsTopicVote(s0.cs, userId, categoryId);
  if (r.refused) refusal(r.refused);
  return csApply(cfg, s0, r, now);
}

function endSurvival(cfg: GameConfig, s: RoomState, now: number, out: Outbound[]): Step {
  const cancelled = s.cs?.phase === 'CANCELLED';
  s.phase = cancelled ? 'ABORTED' : 'FINISHED';
  s.endStatus = cancelled ? 'ABORTED' : 'COMPLETED';
  s.endedAt = now;
  out.push({
    to: 'all',
    type: 'MATCH_END',
    payload: resultPayload(s),
  });
  const participants = Object.values(s.players)
    .filter((p) => !p.left || p.abandoned)
    .map((p) => p.userId);
  const effects: Effect[] = [
    ...lockEffects(participants.map((u) => lockChange(s, u, 'CANCELLED', 'category survival ended'))),
    { kind: 'ROOM_STATUS', status: 'CLOSED' },
  ];
  if (cfg.flags.csCommunityCollection && s.cs && s.cs.candidateOutbox.length > 0 && s.matchId) {
    effects.push({
      kind: 'CS_CANDIDATES_FLUSH',
      matchId: s.matchId,
      // Unanimous items stay in the V2 wire shape so an API deployed before this room still accepts the batch.
      items: s.cs.candidateOutbox.map(({ evidence, ...item }) =>
        evidence && evidence !== 'UNANIMOUS' ? { ...item, evidence } : item,
      ),
    });
  }
  return step(s, out, effects);
}

export function survivalStandings(s: RoomState) {
  const view = publicCsView(s.cs!);
  const ranked = view.placements ?? [];
  const rankOf = new Map(ranked.map((p) => [p.playerId, p]));
  return s.cs!.players.map((p) => {
    const pl = rankOf.get(p.id);
    const player = s.players[p.id];
    return {
      userId: p.id,
      nickname: player?.nickname ?? '',
      rank: pl?.rank ?? 0,
      won: pl?.won ?? false,
      accepted: p.accepted,
      eliminatedReason: p.eliminatedReason,
      abandoned: !!player && (player.abandoned || player.left),
    };
  });
}

/** Cancels a running survival game (used when it cannot go on, e.g. the pinned bank is gone). */
export function survivalCancel(cfg: GameConfig, s0: RoomState, now: number): Step {
  if (s0.phase !== 'SURVIVAL' || !s0.cs) return step(s0);
  return csApply(cfg, s0, cancelCs(s0.cs), now);
}

// ------------------------------------------------------------------ 極限攻防 (Quiz Duel, ADR 0036)

/** Engine rules from the room's pinned release (config.quizDuel is in seconds; the engine counts ms). */
export function duelRules(cfg: GameConfig) {
  const d = cfg.quizDuel;
  return {
    initialMs: d.initialSeconds * 1000,
    wrongPenaltyMs: d.wrongPenaltySeconds * 1000,
    skipPenaltyMs: d.skipPenaltySeconds * 1000,
    maxWrongPerQuestion: d.maxWrongPerQuestion,
    legs: d.legs,
    deciderMs: (d.deciderSeconds ?? 30) * 1000,
    coinFlipMs: d.coinFlipMs ?? 2000,
    handoffMs: d.handoffMs,
    legBreakMs: d.legBreakMs,
    keywordSlack: d.keywordSlack,
  };
}

/**
 * Mirrors the duel into the player records the settlement already understands: total = legs won (so one leg each
 * is a DRAW through the usual equal-total rule), answered/validSubmissions = typed submissions, and the exposure
 * evidence covers every plan question up to the furthest one shown (both players see both screens).
 */
function syncDuelPlayers(s: RoomState) {
  const d = s.duel!;
  const exposed = duelExposure(d);
  for (const u of d.players) {
    const p = s.players[u];
    if (!p) continue;
    const st = d.stats[u]!;
    p.total = st.legsWon;
    p.correct = st.correct;
    p.answered = st.submissions;
    p.validSubmissions = st.submissions;
    if (s.exposedQuestions && !p.left) s.exposedQuestions[u] = exposed;
  }
}

/** The questions on screen (both players see both), without keys. */
function duelQuestions(s: RoomState) {
  const d = s.duel!;
  const out: Record<string, unknown> = {};
  for (const u of d.players) {
    const i = d.current[u];
    if (i === null || i === undefined) continue;
    const q = s.plan!.questions[i];
    if (q) out[String(i)] = { ...q.public, questionIndex: q.index };
  }
  return out;
}

/** Answers made public by the events: a question is revealed once it is answered correctly or replaced. */
function duelReveals(s: RoomState, events: DuelEvent[]) {
  const out: Record<string, { canonical: string | null }> = {};
  for (const e of events) {
    if (e.type !== 'CORRECT' && e.type !== 'SKIPPED') continue;
    const q = s.plan!.questions[e.questionIndex];
    if (q) out[String(e.questionIndex)] = { canonical: q.key.canonical };
  }
  return out;
}

/**
 * Clocks are reported as of `clocksAt`: the active clock keeps running from `turnStartedAt` (= `clocksAt` during a
 * turn), so a client shows `clock − (serverNow − turnStartedAt)` and never needs a stream of clock frames.
 */
function duelPayload(s: RoomState, events: DuelEvent[], now: number) {
  const d = s.duel!;
  const clocksAt = d.phase === 'TURN' ? d.turnStartedAt : now;
  return {
    duel: { ...publicDuelView(d, clocksAt), clocksAt },
    events,
    questions: duelQuestions(s),
    reveals: duelReveals(s, events),
  };
}

function duelUpdate(s: RoomState, events: DuelEvent[], now: number): Outbound {
  return { to: 'all', type: 'DUEL_UPDATE', payload: duelPayload(s, events, now) };
}

function duelResult(d: DuelState) {
  return {
    winner: d.winner,
    reason: d.endReason,
    legWinners: d.legWinners,
    players: d.players.map((u) => ({ userId: u, ...d.stats[u]! })),
  };
}

/** Takes one duel step into the room and ends the match once the duel is settled. */
function duelApply(s0: RoomState, r: DuelStep, now: number, out: Outbound[] = []): Step {
  if (r.state === s0.duel && r.events.length === 0) return step(s0, out);
  const s = s0.duel === r.state ? s0 : structuredClone(s0);
  s.duel = r.state;
  syncDuelPlayers(s);
  out.push(duelUpdate(s, r.events, now));
  if (s.duel.phase === 'SETTLED') return endMatch(s, 'COMPLETED', now, out);
  return step(s, out);
}

function duelTurn(s0: RoomState, userId: string): DuelState {
  const p = s0.players[userId];
  if (!p || p.left || p.abandoned) throw new RoomError('FORBIDDEN', 'not in match');
  if (s0.phase !== 'DUEL' || !s0.duel) throw new RoomError('INVALID_STATE', 'no duel is running');
  return s0.duel;
}

function duelCall(fn: () => DuelStep): DuelStep {
  try {
    return fn();
  } catch (e) {
    if (e instanceof DuelError) throw new RoomError(e.code === 'NOT_IN_MATCH' ? 'FORBIDDEN' : e.code, e.message);
    throw e;
  }
}

/**
 * The active player types an answer. Invalid input (empty, too long, control characters) is refused without a
 * penalty and never reaches the clock. The server judges by key word (judgeKeyword: naming the answer is enough,
 * within the pinned keywordSlack); the answer stays secret until it is answered correctly or the question is replaced.
 */
export function duelAnswer(
  s0: RoomState,
  userId: string,
  msg: Extract<ClientMessage, { type: 'DUEL_ANSWER' }>,
  now: number,
): Step {
  const d = duelTurn(s0, userId);
  if (d.phase === 'TURN' && d.active === userId && d.rev === msg.payload.rev) {
    const rej = validateInput(msg.payload.answerText, s0.plan!.textLimits);
    if (rej)
      throw new RoomError(
        'INVALID_ANSWER_PAYLOAD',
        rej === 'EMPTY' ? 'answer is empty (not submitted)' : `answer rejected: ${rej}`,
      );
  }
  const q =
    d.current[userId] !== null && d.current[userId] !== undefined ? s0.plan!.questions[d.current[userId]!] : null;
  const correct =
    !!q &&
    judgeKeyword(
      msg.payload.answerText,
      {
        canonical: q.key.canonical!,
        aliases: q.key.aliases,
        negatives: q.key.negatives,
        profileId: q.key.profile!,
      },
      d.rules.keywordSlack ?? 0,
    ).correct;
  const r = duelCall(() => answerDuel(d, userId, msg.payload.rev, correct, now));
  const out: Outbound[] = [
    { to: userId, type: 'ANSWER_ACK', requestId: msg.requestId, payload: { duel: true, rev: r.state.rev } },
  ];
  return duelApply(s0, r, now, out);
}

/** The active player skips: a new question, the turn stays, the skip penalty is charged. */
export function duelSkip(
  s0: RoomState,
  userId: string,
  msg: Extract<ClientMessage, { type: 'DUEL_SKIP' }>,
  now: number,
): Step {
  const d = duelTurn(s0, userId);
  const r = duelCall(() => skipDuel(d, userId, msg.payload.rev, now));
  const out: Outbound[] = [
    { to: userId, type: 'ANSWER_ACK', requestId: msg.requestId, payload: { duel: true, rev: r.state.rev } },
  ];
  return duelApply(s0, r, now, out);
}
