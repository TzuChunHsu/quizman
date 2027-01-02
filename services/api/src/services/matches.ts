import { rivalEnabled } from '@ka/shared';
/**
 * REST side of multiplayer (plan §03.3 房間 / 排位, §06 DO, §09 WS tickets). Consumer of config.room and config.ranked.
 * - Rooms: the API validates settings against config.room, reserves the user's activity lock, generates the code with
 *   Web Crypto (rejection sampling), and primes the Room Durable Object. Gameplay itself lives in the DO.
 * - Queue: checks the Asia/Taipei schedule (config.ranked.schedule), takes the activity lock and returns a short-lived,
 *   scoped WS ticket. The ticket carries the server-side rating; the client never sends rating/score/role.
 * - Match plans: the DO asks the API (signed) for a frozen plan — same questions & option order for everyone.
 */
import type { CategoryBank } from '@ka/game-engine';
import { assertCategoryListed, bankPolicy, type CategoryBankSource } from './category-banks';
import type { Sql, TxSql } from '@ka/db';
import { isContentSafeAnswer, randomCode, type AnswerMode, type Difficulty, type Rng } from '@ka/game-engine';
import {
  ApiError,
  dayKey,
  isQueueOpen,
  issueWsTicket,
  randomHex,
  sha256,
  rankedScoringRules,
  type GameConfig,
} from '@ka/shared';
import type { z } from 'zod';
import type { CreateDuelRoomReqZ, CreateQuizRoomReqZ, CreateRoomReqZ, CreateSurvivalRoomReqZ } from '@ka/shared';
import type { RealtimeClient } from '../deps';
import { assertFlag, assertModeEnabled } from '../lib/guards';
import { newId } from '../lib/ids';
import {
  acquireLock,
  currentLock,
  isBlocking,
  lockRows,
  MATCH_LOCK_TTL_MS,
  ownsActivity,
  roomTicketLock,
  transitionLock,
} from './activity-lock';
import { configKey, loadActiveConfig, type ActiveConfig } from './config-provider';
import { SharedCache } from './shared-cache';
import { publicQuestion, releaseConfig, type MediaSigner } from './content';
import { loadVariantKey } from './judge';
import { prefetchVariants } from './variant-cache';
import { planMatch } from './plans';
import { DUEL_TOPIC_TAG, duelLegs, duelTopicOptions, type DuelLeg } from './duel-topics';
import { DUEL_MIN_PLAN, rankedLiveReady } from './ranked-live-health';
import { buildSelectionTelemetryDelta, recordSelectionTelemetryPg, type SelectionTelemetryDelta } from './exposure-v2';
import { activeSeason, currentSeason, ensureRating } from './settlement';
import { ticketLooks } from './ticket-looks';

interface TicketUser {
  userId: string;
  sessionId: string;
  nickname: string;
}

export function validateRoomSettings(cfg: GameConfig, s: z.infer<typeof CreateRoomReqZ>) {
  if (s.mode === 'CATEGORY_SURVIVAL') return validateSurvivalSettings(cfg, s);
  if (s.mode === 'QUIZ_DUEL') return validateDuelSettings(cfg, s);
  return validateQuizSettings(cfg, s);
}

/**
 * 極限攻防 friend rooms (ADR 0036): exactly two players, typed answers. The clock, penalties, legs and question budget
 * all come from config.quizDuel when the match starts; the host only picks the topics.
 */
export function validateDuelSettings(cfg: GameConfig, s: z.infer<typeof CreateDuelRoomReqZ>) {
  assertFlag(cfg, 'quizDuel');
  if (!cfg.quizDuel.friendRooms) throw new ApiError('MODE_DISABLED', 'quiz duel friend rooms are disabled');
  return {
    mode: 'QUIZ_DUEL' as const,
    answerMode: 'TEXT_ENTRY' as const,
    topicIds: [...new Set(s.topicIds)],
    difficulty: 'MIXED' as const,
    questionCount: cfg.quizDuel.planQuestions,
    timeLimitMs: cfg.quizDuel.initialSeconds * 1000,
    maxPlayers: 2,
    comboClimax: false,
    speedEnabled: false,
    pressureTrial: false,
  };
}

/**
 * Category Survival rooms (spec §23.3). Typed answers, so the room and its locks use TEXT_ENTRY. The quiz fields are
 * filled with inert values (no topics, no questions); the turn length is the per-player answer clock.
 */
export function validateSurvivalSettings(
  cfg: GameConfig,
  s: z.infer<typeof CreateSurvivalRoomReqZ>,
  banks?: readonly CategoryBank[],
) {
  assertFlag(cfg, 'categorySurvival');
  const validationMode = s.validationMode ?? 'SYSTEM_STRICT';
  if (validationMode === 'CUSTOM_CATEGORY') {
    assertFlag(cfg, 'csCustomCategories');
    if (s.categoryId !== 'custom' || !s.customCategory || !isContentSafeAnswer(s.customCategory.title))
      throw new ApiError('VALIDATION_FAILED', 'invalid custom category');
  } else {
    if (s.customCategory) throw new ApiError('VALIDATION_FAILED', 'custom category requires custom mode');
    if (validationMode === 'SYSTEM_CONSENSUS') assertFlag(cfg, 'csConsensus');
    if (validationMode === 'SYSTEM_CHALLENGE') assertFlag(cfg, 'csChallenge');
    assertCategoryListed(s.categoryId, banks);
  }
  const v = cfg.survival;
  const turnSeconds = s.turnSeconds ?? v.defaultTurnSeconds;
  if (!(v.turnSecondsOptions as number[]).includes(turnSeconds))
    throw new ApiError('VALIDATION_FAILED', 'turn length not allowed');
  const max = Math.min(cfg.room.maxPlayers, v.maxPlayers);
  if (s.maxPlayers < cfg.room.minPlayers || s.maxPlayers > max)
    throw new ApiError('VALIDATION_FAILED', `players must be ${cfg.room.minPlayers}–${max}`);
  return {
    mode: 'CATEGORY_SURVIVAL' as const,
    answerMode: 'TEXT_ENTRY' as const,
    topicIds: [] as string[],
    difficulty: 'MIXED' as const,
    questionCount: 0,
    timeLimitMs: turnSeconds * 1000,
    maxPlayers: s.maxPlayers,
    comboClimax: false,
    speedEnabled: false,
    pressureTrial: false,
    survival: {
      categoryId: s.categoryId,
      outcome: s.outcome,
      turnSeconds,
      allowSpectators: s.allowSpectators ?? true,
      validationMode,
      ...(s.customCategory ? { customCategory: s.customCategory } : {}),
    },
  };
}

function validateQuizSettings(cfg: GameConfig, s: z.infer<typeof CreateQuizRoomReqZ>) {
  const r = cfg.room;
  if (!r.allowedQuestionCounts.includes(s.questionCount))
    throw new ApiError('VALIDATION_FAILED', 'question count not allowed');
  if (!(r.allowedTimesMs[s.answerMode] as number[]).includes(s.timeLimitMs))
    throw new ApiError('VALIDATION_FAILED', 'time limit not allowed for this answer mode');
  if (s.maxPlayers < r.minPlayers || s.maxPlayers > r.maxPlayers)
    throw new ApiError('VALIDATION_FAILED', `players must be ${r.minPlayers}–${r.maxPlayers}`);
  if (s.pressureTrial && !r.pressure.enabled) throw new ApiError('VALIDATION_FAILED', 'pressure trial is disabled');
  return {
    answerMode: s.answerMode,
    topicIds: [...new Set(s.topicIds)],
    difficulty: s.difficulty,
    questionCount: s.questionCount,
    timeLimitMs: s.timeLimitMs,
    maxPlayers: s.maxPlayers,
    comboClimax: s.comboClimax ?? r.comboClimaxDefault,
    finalBonusEnabled: s.finalBonusEnabled ?? s.comboClimax ?? r.finalBonusDefault ?? r.comboClimaxDefault,
    speedEnabled: s.answerMode === 'TEXT_ENTRY' ? (s.speedEnabled ?? r.textSpeedEnabledDefault) : true,
    pressureTrial: s.pressureTrial ?? false,
  };
}

/** The settings of a room, checked against the published config, answer banks and topics of the active release. */
async function playableSettings(
  sql: Sql,
  active: ActiveConfig,
  input: z.infer<typeof CreateRoomReqZ>,
  categoryBanks?: CategoryBankSource,
) {
  const cfg = active.config;
  // survival rooms are gated by flags.categorySurvival alone (they never use the quiz answer modes)
  if (input.mode === 'QUIZ_DUEL') assertModeEnabled(cfg, 'ROOM', 'TEXT_ENTRY');
  else if (input.mode !== 'CATEGORY_SURVIVAL') assertModeEnabled(cfg, 'ROOM', input.answerMode);
  const settings =
    input.mode === 'CATEGORY_SURVIVAL'
      ? validateSurvivalSettings(
          cfg,
          input,
          cfg.flags.categorySurvival && input.validationMode !== 'CUSTOM_CATEGORY'
            ? await categoryBanks?.current(input.categoryId, bankPolicy(cfg))
            : undefined,
        )
      : input.mode === 'QUIZ_DUEL'
        ? validateDuelSettings(cfg, input)
        : validateQuizSettings(cfg, input);
  // every topic must exist in the active release and be open for this answer mode (survival rooms have none)
  const topics = await sql<{ topic_id: string; answer_modes: string[]; tags: string[] | null }[]>`
    SELECT topic_id, answer_modes, tags FROM content.release_topics WHERE release_id = ${active.releaseId} AND topic_id = ANY(${settings.topicIds}::uuid[])`;
  if (topics.length !== settings.topicIds.length || topics.some((t) => !t.answer_modes.includes(settings.answerMode))) {
    throw new ApiError('VALIDATION_FAILED', 'one or more topics are unavailable for this answer mode');
  }
  // 極限攻防 plays its own bank in friend rooms too, as in ranked (ADR 0037, ADR 0043)
  if (input.mode === 'QUIZ_DUEL' && topics.some((t) => !(t.tags ?? []).includes(DUEL_TOPIC_TAG)))
    throw new ApiError('VALIDATION_FAILED', 'one or more topics are not 極限攻防 topics');
  return settings;
}

export async function createRoom(
  sql: Sql,
  deps: {
    rng: Rng;
    categoryBanks?: CategoryBankSource;
    now: number;
    ticketSecret: string;
    realtime: {
      createRoom(i: {
        roomId: string;
        code: string;
        hostUserId: string;
        settings: unknown;
        configHash: string;
        releaseId: string;
      }): Promise<void>;
    };
    inviteBaseUrl: string;
    realtimePublicUrl: string;
  },
  active: ActiveConfig,
  user: TicketUser,
  input: z.infer<typeof CreateRoomReqZ>,
  previousRoomId?: string,
) {
  const cfg = active.config;
  const settings = await playableSettings(sql, active, input, deps.categoryBanks);
  const roomId = newId();
  const inviteToken = randomHex(16);
  const inviteHash = await sha256(inviteToken);
  const expiresAt = new Date(deps.now + cfg.room.lobbyTtlMs);
  // the share link may expire before the lobby (room.inviteTtlMs), never after it
  const inviteExpiresAt = new Date(deps.now + Math.min(cfg.room.inviteTtlMs, cfg.room.lobbyTtlMs));
  const { lock, code } = await sql.begin(async (tx) => {
    const lock = await acquireLock(tx, {
      ...user,
      kind: 'ROOM',
      refId: roomId,
      answerMode: settings.answerMode,
      ttlMs: cfg.room.lobbyTtlMs,
      now: deps.now,
    });
    // A new round gets independent locks, entry payments and a new invite token. Only the
    // latest host may continue a recently closed lobby, never take a code from another room.
    let reuse: string | undefined;
    if (previousRoomId) {
      const [previous] = await tx<{ code: string; status: string }[]>`
        SELECT r.code,r.status FROM game.rooms r
        WHERE r.room_id=${previousRoomId} AND r.host_user_id=${user.userId}
        AND r.expires_at > ${new Date(deps.now - cfg.room.lobbyTtlMs)}
        AND NOT EXISTS (SELECT 1 FROM game.rooms n WHERE n.code=r.code AND n.created_at>r.created_at)
        FOR UPDATE OF r`;
      if (!previous) throw new ApiError('ROOM_NOT_FOUND', 'previous room unavailable');
      if (previous.status !== 'CLOSED') throw new ApiError('INVALID_STATE', 'previous round still settling');
      reuse = previous.code;
    }
    for (let attempt = 0; attempt < (reuse ? 1 : 8); attempt++) {
      const code = reuse ?? randomCode(deps.rng, 6);
      const ins = await tx`
      INSERT INTO game.rooms (room_id, code, host_user_id, answer_mode, settings, invite_hash, release_id, config_hash, status, expires_at, invite_expires_at)
      VALUES (${roomId}, ${code}, ${user.userId}, ${settings.answerMode}, ${tx.json(settings)}, ${inviteHash}, ${active.releaseId}, ${active.configHash},
              'OPEN', ${expiresAt}, ${inviteExpiresAt})
      ON CONFLICT DO NOTHING RETURNING room_id`;
      if (ins.length) return { lock, code };
    }
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'could not allocate a room code; retry');
  });
  try {
    await deps.realtime.createRoom({
      roomId,
      code,
      hostUserId: user.userId,
      settings,
      configHash: active.configHash,
      releaseId: active.releaseId,
    });
  } catch (e) {
    console.error(JSON.stringify({ event: 'room_init_failed', roomId, error: String((e as Error)?.message ?? e) }));
    await sql.begin(async (tx) => {
      await transitionLock(
        tx,
        {
          userId: user.userId,
          lockId: lock.lock_id,
          refId: roomId,
          to: 'CANCELLED',
          reason: 'room initialization failed',
          actor: 'system',
        },
        deps.now,
      );
      await tx`UPDATE game.rooms SET status = 'CLOSED' WHERE room_id = ${roomId}`;
    });
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'realtime service unavailable');
  }
  const { ticket } = await issueWsTicket(
    deps.ticketSecret,
    {
      sub: user.userId,
      sid: user.sessionId,
      lid: lock.lock_id,
      kind: 'ROOM',
      ref: roomId,
      answerMode: settings.answerMode,
      nickname: user.nickname,
      ...(await ticketLooks(sql, active, user.userId)),
      host: true,
    },
    deps.now,
  );
  return {
    roomId,
    code,
    settings,
    inviteUrl: `${deps.inviteBaseUrl}/r/${code}?t=${inviteToken}`,
    inviteExpiresAt: inviteExpiresAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    ws: { url: `${deps.realtimePublicUrl}/rooms/${roomId}/ws`, ticket, protocol: cfg.global.minProtocol },
  };
}

/**
 * 更改設定 (Owner request 2026-12-30): the host changes the game, topics, times or seats of an open lobby and everyone
 * stays in it. The room decides who the host is, because the host can change while the room is open, so it is asked
 * first; the room row and the members' locks follow, since reconnect tickets are checked against their answer mode.
 */
export async function changeRoomSettings(
  sql: Sql,
  deps: { now: number; realtime: Pick<RealtimeClient, 'changeRoomSettings'>; categoryBanks?: CategoryBankSource },
  active: ActiveConfig,
  userId: string,
  roomId: string,
  input: z.infer<typeof CreateRoomReqZ>,
) {
  const [room] = await sql<{ status: string; expires_at: Date; release_id: string }[]>`
    SELECT status, expires_at, release_id FROM game.rooms WHERE room_id = ${roomId}`;
  if (!room || room.status === 'CLOSED' || room.expires_at.getTime() <= deps.now)
    throw new ApiError('ROOM_NOT_FOUND', 'room not found or expired');
  if (room.status !== 'OPEN') throw new ApiError('INVALID_STATE', 'match already started');
  // a room keeps the release it was opened with, and that release would have to hold the new topics
  if (room.release_id !== active.releaseId)
    throw new ApiError('CONFLICT', 'the game content was updated; open a new room');
  const settings = await playableSettings(sql, active, input, deps.categoryBanks);
  const change = (next: unknown) => deps.realtime.changeRoomSettings({ roomId, userId, settings: next });
  const r = await change(settings).catch(() => {
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'realtime service unavailable');
  });
  if ('refused' in r) {
    const { code, message } = r.refused;
    throw new ApiError(
      code === 'FORBIDDEN' || code === 'ROOM_NOT_FOUND' || code === 'INVALID_STATE' ? code : 'CONFLICT',
      message,
    );
  }
  try {
    await sql.begin(async (tx) => {
      await tx`UPDATE game.rooms SET settings = ${tx.json(settings)}, answer_mode = ${settings.answerMode} WHERE room_id = ${roomId}`;
      await tx`UPDATE game.activity_reservations SET answer_mode = ${settings.answerMode}
               WHERE kind = 'ROOM' AND ref_id = ${roomId} AND answer_mode <> ${settings.answerMode}`;
    });
  } catch (e) {
    await change(r.previous).catch(() => undefined);
    throw e;
  }
  return { settings };
}

/**
 * Fresh connection ticket for a current member whose verified session owns the room or match lock.
 */
export async function renewRoomTicket(
  sql: Sql,
  deps: {
    now: number;
    ticketSecret: string;
    realtimePublicUrl: string;
    realtime: Pick<RealtimeClient, 'memberStatus'>;
  },
  user: TicketUser,
  roomId: string,
  waitingForRankedRoom = false,
) {
  const m = await deps.realtime.memberStatus({ roomId, userId: user.userId }).catch(() => {
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'realtime service unavailable');
  });
  if (!m.member || !m.answerMode) {
    if (waitingForRankedRoom) throw new ApiError('TEMPORARY_UNAVAILABLE', 'ranked match is not ready yet');
    throw new ApiError('FORBIDDEN', 'not a member of this room');
  }
  const lock = await sql.begin((tx) => roomTicketLock(tx, user.userId, user.sessionId, roomId, deps.now));
  if (lock.answer_mode !== m.answerMode) throw new ApiError('FORBIDDEN', 'room and activity answer modes differ');
  const active = await loadActiveConfig(sql, deps.now).catch(() => null);
  const looks = active ? await ticketLooks(sql, active, user.userId) : {};
  const { ticket } = await issueWsTicket(
    deps.ticketSecret,
    {
      sub: user.userId,
      sid: user.sessionId,
      lid: lock.lock_id,
      kind: 'ROOM',
      ref: roomId,
      answerMode: m.answerMode,
      nickname: user.nickname,
      ...looks,
    },
    deps.now,
  );
  return { roomId, ws: { url: `${deps.realtimePublicUrl}/rooms/${roomId}/ws`, ticket } };
}

export async function joinRoom(
  sql: Sql,
  deps: { now: number; ticketSecret: string; realtimePublicUrl: string },
  active: ActiveConfig,
  user: TicketUser,
  code: string,
  inviteToken?: string,
  expectedRoomId?: string,
) {
  const [room] = await sql<
    {
      room_id: string;
      answer_mode: AnswerMode;
      invite_hash: string;
      invite_expires_at: Date;
      status: string;
      expires_at: Date;
      host_user_id: string;
      settings: { maxPlayers: number };
    }[]
  >`
    SELECT room_id, answer_mode, invite_hash, invite_expires_at, status, expires_at, host_user_id, settings FROM game.rooms WHERE code = ${code} AND status <> 'CLOSED'`;
  if (!room || (expectedRoomId && expectedRoomId !== room.room_id) || room.expires_at.getTime() <= deps.now)
    throw new ApiError('ROOM_NOT_FOUND', 'room not found or expired');
  if (room.status !== 'OPEN') throw new ApiError('INVALID_STATE', 'match already started');
  assertModeEnabled(active.config, 'ROOM', room.answer_mode);
  if (inviteToken !== undefined) {
    if ((await sha256(inviteToken)) !== room.invite_hash) throw new ApiError('FORBIDDEN', 'invalid invite link');
    if (room.invite_expires_at.getTime() <= deps.now)
      throw new ApiError('FORBIDDEN', 'invite link expired', { reason: 'INVITE_EXPIRED' });
  }
  const [blocked] =
    await sql`SELECT 1 FROM game.blocks WHERE (user_id = ${room.host_user_id} AND blocked_user_id = ${user.userId}) OR (user_id = ${user.userId} AND blocked_user_id = ${room.host_user_id})`;
  if (blocked) throw new ApiError('ROOM_NOT_FOUND', 'room not found or expired'); // do not reveal blocks
  const { lock, answerMode } = await sql.begin(async (tx) => {
    // the host may be changing the settings right now: the lock must carry the mode the room has after that
    const [current] = await tx<{ answer_mode: AnswerMode }[]>`
      SELECT answer_mode FROM game.rooms WHERE room_id = ${room.room_id} FOR SHARE`;
    const answerMode = current?.answer_mode ?? room.answer_mode;
    const lock = await acquireLock(tx, {
      ...user,
      kind: 'ROOM',
      refId: room.room_id,
      answerMode,
      ttlMs: room.expires_at.getTime() - deps.now,
      now: deps.now,
    });
    return { lock, answerMode };
  });
  const { ticket } = await issueWsTicket(
    deps.ticketSecret,
    {
      sub: user.userId,
      sid: user.sessionId,
      lid: lock.lock_id,
      kind: 'ROOM',
      ref: room.room_id,
      answerMode,
      nickname: user.nickname,
      ...(await ticketLooks(sql, active, user.userId)),
      host: room.host_user_id === user.userId,
    },
    deps.now,
  );
  return {
    roomId: room.room_id,
    ws: {
      url: `${deps.realtimePublicUrl}/rooms/${room.room_id}/ws`,
      ticket,
      protocol: active.config.global.minProtocol,
    },
  };
}

/**
 * The display can reuse a pool count across requests. Admission and match commitment
 * check the schedule, current season and playable pool independently of any display hint.
 */
const poolReady = new SharedCache<{ published: boolean; live: boolean }>(30_000);

export async function rankedState(
  sql: Sql | TxSql,
  active: ActiveConfig,
  answerMode: AnswerMode,
  now: number,
  hint = false,
) {
  const cfg = active.config;
  assertModeEnabled(cfg, 'RANKED', answerMode);
  if (!isQueueOpen(now, cfg.ranked.schedule[answerMode], cfg.ranked.timezone))
    throw new ApiError('QUEUE_CLOSED', 'ranked queue is closed now', { schedule: cfg.ranked.schedule[answerMode] });
  const inspectPool = async () => {
    // only this part of the summary: the whole of it is tens of kilobytes
    const [rel] = await sql<{ ready: Record<string, { ok: boolean }> | null }[]>`
      SELECT summary -> 'rankedReady' AS ready FROM content.releases WHERE release_id = ${active.releaseId}`;
    const published = !!rel?.ready?.[answerMode]?.ok;
    return { published, live: published && (await rankedLiveReady(sql, cfg, active.releaseId, answerMode, now)) };
  };
  const ready = hint
    ? await poolReady.get(`${configKey(active)}|${answerMode}`, now, inspectPool)
    : await inspectPool();
  if (!ready.published) throw new ApiError('QUEUE_CLOSED', 'ranked pool for this answer mode is not ready');
  if (!ready.live) throw new ApiError('QUEUE_CLOSED', 'current ranked pool for this answer mode is not ready');
  const season = await (hint ? currentSeason : activeSeason)(sql, now);
  if (!season || season.ends_at.getTime() <= now)
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active season', { reason: 'NO_ACTIVE_SEASON' });
  return { seasonId: season.season_id, releaseId: active.releaseId, configHash: active.configHash };
}

export async function queueTicket(
  sql: Sql,
  deps: {
    now: number;
    ticketSecret: string;
    realtimePublicUrl: string;
    realtime: Pick<RealtimeClient, 'memberStatus'>;
  },
  active: ActiveConfig,
  user: TicketUser,
  answerMode: AnswerMode,
) {
  const existing = await recoverRankedMatch(sql, deps, active, user, answerMode);
  if (existing) return existing;
  try {
    return await issueQueueTicket(sql, deps, active, user, answerMode);
  } catch (err) {
    // Pairing can commit while this request waits behind the queue row lock.
    if (!(err instanceof ApiError)) throw err;
    const paired = await recoverRankedMatch(sql, deps, active, user, answerMode);
    if (paired) return paired;
    throw err;
  }
}

async function recoverRankedMatch(
  sql: Sql,
  deps: {
    now: number;
    ticketSecret: string;
    realtimePublicUrl: string;
    realtime: Pick<RealtimeClient, 'memberStatus'>;
  },
  active: ActiveConfig,
  user: TicketUser,
  answerMode: AnswerMode,
) {
  const lock = await currentLock(sql, user.userId);
  if (
    !lock ||
    lock.kind !== 'MATCH' ||
    lock.ref_id !== `ranked:${answerMode}` ||
    lock.session_id !== user.sessionId ||
    lock.answer_mode !== answerMode ||
    !lock.match_id ||
    !lock.season_id ||
    !isBlocking(lock, deps.now) ||
    (lock.state !== 'IN_MATCH' && lock.state !== 'DISCONNECTED')
  )
    return null;
  const [rating] = await sql<{ rating: number }[]>`
    SELECT rating FROM game.ratings WHERE season_id = ${lock.season_id} AND answer_mode = ${answerMode} AND user_id = ${user.userId}`;
  if (!rating) throw new ApiError('TEMPORARY_UNAVAILABLE', 'ranked rating unavailable');
  const { ws } = await renewRoomTicket(sql, deps, user, lock.match_id, true);
  return {
    matchId: lock.match_id,
    ws: { ...ws, protocol: active.config.global.minProtocol },
    rating: rating.rating,
    seasonId: lock.season_id,
  };
}

async function issueQueueTicket(
  sql: Sql,
  deps: { now: number; ticketSecret: string; realtimePublicUrl: string },
  active: ActiveConfig,
  user: TicketUser,
  answerMode: AnswerMode,
) {
  const { seasonId, releaseId } = await rankedState(sql, active, answerMode, deps.now);
  const ref = `ranked:${answerMode}`;
  const { lock, rating } = await sql.begin(async (tx) => {
    const lock = await acquireLock(tx, {
      ...user,
      kind: 'QUEUE',
      refId: ref,
      answerMode,
      ttlMs: 10 * 60_000,
      now: deps.now,
      seasonId,
      releaseId,
    });
    const rating = await ensureRating(tx, active.config, seasonId, answerMode, user.userId);
    return { lock, rating };
  });
  const { ticket } = await issueWsTicket(
    deps.ticketSecret,
    {
      sub: user.userId,
      sid: user.sessionId,
      lid: lock.lock_id,
      kind: 'QUEUE',
      ref,
      answerMode,
      rating,
      seasonId,
      releaseId,
      nickname: user.nickname,
      ...(await ticketLooks(sql, active, user.userId)),
    },
    deps.now,
  );
  return {
    ws: {
      url: `${deps.realtimePublicUrl}/matchmaking/${answerMode}/ws`,
      ticket,
      protocol: active.config.global.minProtocol,
    },
    rating,
    seasonId,
  };
}

interface RankedHandoff {
  rival?: boolean;
  players: { userId: string; lockId: string; sessionId: string }[];
  matchId: string;
  answerMode: AnswerMode;
  seasonId: string;
  releaseId: string;
}

export async function matchRankedLocks(sql: Sql, p: RankedHandoff, now: () => number) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${p.matchId}, 0))`;
    if (p.players.length !== (p.rival ? 1 : 2)) throw new ApiError('VALIDATION_FAILED', 'invalid ranked seats');
    const rows = await lockRows(
      tx,
      p.players.map((player) => player.userId),
    );
    const members = p.players.map((player) => ({ player, row: rows.find((r) => r.user_id === player.userId) }));
    const pinned = ({ player, row }: (typeof members)[number]) =>
      row &&
      row.lock_id === player.lockId &&
      row.session_id === player.sessionId &&
      row.answer_mode === p.answerMode &&
      row.release_id === p.releaseId &&
      row.season_id === p.seasonId;
    const converted = (m: (typeof members)[number]) =>
      pinned(m) && m.row!.match_id === p.matchId && m.row!.kind === 'MATCH';
    // An identical handoff is replayable only while both reserved participants can still enter.
    if (members.some(converted)) {
      const at = now();
      const staleUserIds = members
        .filter(
          (m) =>
            !converted(m) ||
            !isBlocking(m.row!, at) ||
            (m.row!.state !== 'IN_MATCH' && m.row!.state !== 'DISCONNECTED'),
        )
        .map((m) => m.player.userId);
      if (staleUserIds.length)
        throw new ApiError('CONFLICT', 'committed ranked handoff is no longer current', {
          staleUserIds,
          committedHandoff: true,
        });
      return;
    }
    const [used] =
      await tx`SELECT 1 FROM game.activity_reservations WHERE match_id = ${p.matchId} UNION ALL SELECT 1 FROM game.matches WHERE match_id = ${p.matchId}
               UNION ALL SELECT 1 FROM ops.settlement_inbox WHERE match_id = ${p.matchId} LIMIT 1`;
    if (used) throw new ApiError('CONFLICT', 'match id already assigned');

    await tx`SELECT 1 FROM content.active_release WHERE id = 1 FOR SHARE`;
    await tx`SELECT 1 FROM game.seasons WHERE status = 'ACTIVE' FOR SHARE`;
    const at = now();
    const active = await loadActiveConfig(tx, at, { fresh: true });
    if (p.rival && !rivalEnabled(active.config.matchmaking.rivals, p.answerMode))
      throw new ApiError('QUEUE_CLOSED', 'AI opponents disabled');
    const current = await rankedState(tx, active, p.answerMode, at);
    if (current.releaseId !== p.releaseId || current.seasonId !== p.seasonId)
      throw new ApiError('CONFLICT', 'ranked release or season changed');
    const staleUserIds = members
      .filter((m) => !pinned(m) || m.row!.state !== 'MATCHMAKING' || m.row!.kind !== 'QUEUE' || !isBlocking(m.row!, at))
      .map((m) => m.player.userId);
    if (staleUserIds.length) throw new ApiError('CONFLICT', 'queue entry is no longer current', { staleUserIds });
    for (const { userId, lockId } of p.players) {
      const r = await transitionLock(
        tx,
        {
          userId,
          lockId,
          to: 'IN_MATCH',
          matchId: p.matchId,
          reason: 'ranked pairing committed',
          actor: 'realtime',
          ttlMs: MATCH_LOCK_TTL_MS,
        },
        at,
      );
      if (!r.applied) throw new ApiError('CONFLICT', 'queue entry is no longer current', { staleUserIds: [userId] });
    }
  });
}

export async function leaveRoom(
  sql: Sql,
  realtime: Pick<RealtimeClient, 'leaveRoom'>,
  user: Omit<TicketUser, 'nickname'>,
  roomId: string,
  now: number,
) {
  const lock = await currentLock(sql, user.userId);
  if (
    !lock ||
    !ownsActivity(lock, roomId) ||
    (lock.session_id !== null && lock.session_id !== user.sessionId) ||
    !isBlocking(lock, now)
  )
    return;
  const left = await realtime.leaveRoom({ roomId, userId: user.userId, lockId: lock.lock_id }).catch(() => {
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'realtime service unavailable');
  });
  // Once play starts, the DO's ordered effects own the forfeit and must follow any pending match activation.
  if (left.phase !== 'LOBBY' && left.phase !== null) return;
  await sql.begin(async (tx) => {
    const [current] = await lockRows(tx, [user.userId]);
    if (!current || current.lock_id !== lock.lock_id || current.state !== 'LOBBY') return;
    await transitionLock(
      tx,
      {
        userId: user.userId,
        lockId: lock.lock_id,
        refId: roomId,
        to: 'CANCELLED',
        reason: 'left room',
        actor: 'player',
      },
      now,
    );
  });
}

export async function leaveQueue(sql: Sql, user: Omit<TicketUser, 'nickname'>, now: number) {
  await sql.begin(async (tx) => {
    const [lock] = await lockRows(tx, [user.userId]);
    if (!lock || (lock.session_id !== null && lock.session_id !== user.sessionId) || !isBlocking(lock, now)) return;
    if (lock.kind === 'MATCH' && lock.ref_id.startsWith('ranked:') && lock.session_id === user.sessionId)
      throw new ApiError('CONFLICT', 'ranked match already paired', { reason: 'MATCH_ALREADY_PAIRED' });
    if (lock.state !== 'MATCHMAKING') return;
    await transitionLock(
      tx,
      { userId: user.userId, lockId: lock.lock_id, to: 'CANCELLED', reason: 'left queue', actor: 'player' },
      now,
    );
  });
}

/** What game.match_plans keeps (DBL-04): the choices, never the content the immutable variants already hold. */
interface StoredMatchPlan {
  rival?: { userId: string; rating: number; owner: string; rankedConsent?: true };
  v: 2;
  matchId: string;
  kind: 'RANKED' | 'ROOM';
  answerMode: AnswerMode;
  releaseId: string;
  limitMs: number;
  questions: {
    variantId: string;
    questionId: string;
    optionOrder: string[] | null;
    difficulty: string;
    category: string;
    /** ranked 極限攻防 topic pick: the leg this question belongs to */
    leg?: number;
  }[];
  /** ranked 極限攻防 topic pick: the topic of every leg */
  legs?: DuelLeg[];
}

/**
 * Rebuilds the plan the room receives from what is stored: question payloads, answer keys and rules come from the
 * immutable release and content versions, so a retry gets the same questions, options and keys. Media URLs are signed
 * again, so they are fresh. Plans stored before DBL-04 (no `v`) are returned as they are.
 */
async function expandMatchPlan(
  sql: Sql,
  deps: { now: number; media: MediaSigner | null },
  active: ActiveConfig,
  stored: unknown,
): Promise<unknown> {
  const s = stored as Partial<StoredMatchPlan>;
  if (s?.v !== 2) return stored;
  const plan = s as StoredMatchPlan;
  const config = plan.releaseId === active.releaseId ? active.config : await releaseConfig(sql, plan.releaseId);
  const rules =
    plan.kind === 'RANKED'
      ? rankedScoringRules(config, plan.answerMode)
      : plan.answerMode === 'MULTIPLE_CHOICE'
        ? config.pvp.mc
        : config.pvp.text;
  await prefetchVariants(
    sql,
    plan.questions.map((q) => q.variantId),
  );
  const questions = [];
  for (const [i, q] of plan.questions.entries()) {
    const pub = await publicQuestion(
      sql,
      config,
      {
        variant_id: q.variantId,
        question_id: q.questionId,
        question_index: i,
        option_order: q.optionOrder,
        opened_at: new Date(deps.now),
        deadline_at: new Date(deps.now + plan.limitMs),
        limit_ms: plan.limitMs,
      },
      deps.media,
      deps.now,
    );
    const { opensAt: _o, deadlineAt: _d, ...stable } = pub;
    questions.push({
      index: i,
      public: stable,
      key: await loadVariantKey(sql, q.variantId),
      difficulty: q.difficulty,
      category: q.category,
      ...(q.leg !== undefined ? { leg: q.leg } : {}),
    });
  }
  return {
    ...(plan.legs ? { legs: plan.legs } : {}),
    matchId: plan.matchId,
    kind: plan.kind,
    answerMode: plan.answerMode,
    releaseId: plan.releaseId,
    limitMs: plan.limitMs,
    rules,
    textProfiles: config.text.allowedProfiles,
    textLimits: { maxScalars: config.text.maxScalars, maxBytes: config.text.maxBytes },
    questions,
  };
}

/**
 * Internal (signed, DO → API): freeze a match plan. Returns per-question public payloads + server-only keys.
 * Plans do not count as exposure; the room reports opened questions in its signed settlement.
 * Only the choices are stored (StoredMatchPlan); a retry rebuilds the same plan from them.
 */
export async function createMatchPlan(
  sql: Sql,
  deps: { rng: Rng; now: number; media: MediaSigner | null },
  active: ActiveConfig,
  p: {
    matchId: string;
    kind: 'RANKED' | 'ROOM';
    answerMode: AnswerMode;
    userIds: string[];
    rival?: { userId: string; rating: number; rankedConsent?: true };
    questionCount?: number;
    topicIds?: string[];
    difficulty?: Difficulty | 'MIXED';
    releaseId?: string;
    timeLimitMs?: number;
    /** 極限攻防: the room asks for a duel plan (config.quizDuel sets its size and difficulty mix) */
    mode?: 'QUIZ_DUEL';
    /** ranked 極限攻防 topic pick: each player's picked topic (null = none picked; the server draws one) */
    topicPicks?: Record<string, string | null>;
  },
) {
  const [existing] = await sql<{ plan: unknown }[]>`SELECT plan FROM game.match_plans WHERE match_id = ${p.matchId}`;
  if (existing) return expandMatchPlan(sql, deps, active, existing.plan);
  const releaseId = p.releaseId ?? active.releaseId;
  const config = releaseId === active.releaseId ? active.config : await releaseConfig(sql, releaseId);
  const owners = p.userIds.filter((u) => u !== p.rival?.userId);
  if (p.rival) {
    const rules = config.matchmaking.rivals;
    if (p.kind !== 'RANKED' || !rivalEnabled(rules, p.answerMode) || p.userIds.length !== 2 || owners.length !== 1)
      throw new ApiError('VALIDATION_FAILED', 'invalid AI plan');
    const [seat] = await sql<{ rating: number }[]>`SELECT r.rating FROM game.activity_reservations l
      JOIN game.ratings r USING(user_id,season_id,answer_mode)
      WHERE l.match_id=${p.matchId} AND l.user_id=${owners[0]!} AND l.kind='MATCH'
      AND l.release_id=${releaseId} AND l.answer_mode=${p.answerMode}`;
    if (!seat || Math.abs(seat.rating - p.rival.rating) > rules.maxGap)
      throw new ApiError('CONFLICT', 'AI seat mismatch');
  }
  const rules =
    p.kind === 'RANKED'
      ? rankedScoringRules(config, p.answerMode)
      : p.answerMode === 'MULTIPLE_CHOICE'
        ? config.pvp.mc
        : config.pvp.text;
  // a duel plan is only valid for typed answers with the duel enabled in the match's own release
  const duel = p.mode === 'QUIZ_DUEL';
  if (duel && (p.answerMode !== 'TEXT_ENTRY' || !config.flags.quizDuel))
    throw new ApiError('MODE_DISABLED', 'quiz duel is disabled for this match');
  const count = duel
    ? config.quizDuel.planQuestions
    : p.kind === 'RANKED'
      ? rules.questionCount
      : (p.questionCount ?? rules.questionCount);
  const limitMs = p.kind === 'RANKED' ? rules.answerTimeMs : (p.timeLimitMs ?? config.room.defaultTimeMs[p.answerMode]);
  const selectionStarted = performance.now();
  let telemetry: SelectionTelemetryDelta | undefined;
  let legs: DuelLeg[] | undefined;
  type Planned = Awaited<ReturnType<typeof planMatch>>[number] & { leg?: number };
  let planned: Planned[];
  if (duel && p.topicPicks) {
    if (p.kind !== 'RANKED' || !config.quizDuel.rankedTopicPick)
      throw new ApiError('MODE_DISABLED', 'the 極限攻防 topic pick is for ranked matches with the pick on');
    const options = await duelTopicOptions(sql, config, releaseId, deps.now);
    legs = duelLegs(options, p.userIds, p.topicPicks, config.quizDuel.legs, deps.rng);
    // one plan part per leg from that leg's topic; a later leg never repeats a question or fact of an earlier one
    planned = [];
    const usedQuestions = new Set<string>();
    const usedFamilies = new Set<string>();
    for (const [leg, chosen] of legs.entries()) {
      // a leg whose topic cannot fill a plan any more (both players picked the same thin topic, or a question was
      // revoked since the picker opened) plays another ready topic instead of ending the match; the owner stays
      const tried = new Set<string>();
      let l = chosen;
      let part: Awaited<ReturnType<typeof planMatch>>;
      for (;;) {
        tried.add(l.topicId);
        try {
          part = await planMatch(sql, config, deps.rng, {
            at: deps.now,
            releaseId,
            kind: p.kind,
            answerMode: p.answerMode,
            userIds: owners,
            questionCount: config.quizDuel.topicLegQuestions,
            topicIds: [l.topicId],
            difficulty: 'MIXED',
            difficultyWeights: config.quizDuel.difficultyWeights,
            minQuestions: Math.min(DUEL_MIN_PLAN, config.quizDuel.topicLegQuestions),
            excludeQuestionIds: usedQuestions,
            excludeFamilies: usedFamilies,
          });
          break;
        } catch (e) {
          const used = new Set(legs.map((x) => x.topicId));
          const next =
            options.find((o) => !tried.has(o.topicId) && !used.has(o.topicId)) ??
            options.find((o) => !tried.has(o.topicId));
          if (!(e instanceof ApiError) || e.code !== 'POOL_UNAVAILABLE' || !next) throw e;
          l = { topicId: next.topicId, name: next.name, ownerUserId: l.ownerUserId };
          legs[leg] = l;
        }
      }
      for (const q of part) {
        usedQuestions.add(q.candidate.questionId);
        usedFamilies.add(q.candidate.factFamilyId);
        planned.push({ ...q, leg });
      }
    }
  } else
    planned = await planMatch(sql, config, deps.rng, {
      at: deps.now,
      releaseId,
      kind: p.kind,
      answerMode: p.answerMode,
      userIds: owners,
      questionCount: count,
      topicIds: p.topicIds,
      difficulty: duel ? 'MIXED' : p.difficulty,
      ...(duel
        ? {
            difficultyWeights: config.quizDuel.difficultyWeights,
            minQuestions: Math.min(DUEL_MIN_PLAN, config.quizDuel.planQuestions),
          }
        : {}),
      onSelection: config.flags.longTermExposure
        ? (result) => {
            telemetry = buildSelectionTelemetryDelta(
              {
                dayKey: dayKey(deps.now, config.global.rewardTimezone),
                mode: p.kind,
                topicId: p.topicIds?.length === 1 ? p.topicIds[0] : undefined,
                difficulty: p.difficulty,
                latencyMs: performance.now() - selectionStarted,
              },
              result,
            );
          }
        : undefined,
    });
  // every question's content in one round trip (it was up to nine statements per question)
  await prefetchVariants(
    sql,
    planned.map((q) => q.candidate.variantId),
  );
  const questions = [];
  let i = 0;
  for (const q of planned) {
    const pub = await publicQuestion(
      sql,
      config,
      {
        variant_id: q.candidate.variantId,
        question_id: q.candidate.questionId,
        question_index: i,
        option_order: q.optionOrder,
        opened_at: new Date(deps.now),
        deadline_at: new Date(deps.now + limitMs),
        limit_ms: limitMs,
      },
      deps.media,
      deps.now,
    );
    const key = await loadVariantKey(sql, q.candidate.variantId);
    const { opensAt: _o, deadlineAt: _d, ...stable } = pub;
    questions.push({
      index: i,
      public: stable,
      key,
      difficulty: q.candidate.difficulty,
      category: q.candidate.category,
      ...(q.leg !== undefined ? { leg: q.leg } : {}),
    });
    i++;
  }
  const stored: StoredMatchPlan = {
    ...(p.rival ? { rival: { ...p.rival, owner: owners[0]! } } : {}),
    v: 2,
    matchId: p.matchId,
    kind: p.kind,
    answerMode: p.answerMode,
    releaseId,
    limitMs,
    questions: planned.map((q) => ({
      variantId: q.candidate.variantId,
      questionId: q.candidate.questionId,
      optionOrder: q.optionOrder,
      difficulty: q.candidate.difficulty,
      category: q.candidate.category,
      ...(q.leg !== undefined ? { leg: q.leg } : {}),
    })),
    ...(legs ? { legs } : {}),
  };
  const plan = {
    ...(legs ? { legs } : {}),
    matchId: p.matchId,
    kind: p.kind,
    answerMode: p.answerMode,
    releaseId,
    limitMs,
    rules,
    textProfiles: config.text.allowedProfiles,
    textLimits: { maxScalars: config.text.maxScalars, maxBytes: config.text.maxBytes },
    questions,
  };
  const concurrentPlan = await sql.begin(async (tx) => {
    const [inserted] = await tx<{ match_id: string }[]>`
      INSERT INTO game.match_plans (match_id, kind, answer_mode, release_id, plan)
      VALUES (${p.matchId}, ${p.kind}, ${p.answerMode}, ${releaseId}, ${tx.json(stored as never)})
      ON CONFLICT (match_id) DO NOTHING
      RETURNING match_id`;
    if (!inserted) {
      // The competing transaction has committed. Use its persisted choices.
      const [winner] = await tx<{ plan: unknown }[]>`
        SELECT plan FROM game.match_plans WHERE match_id = ${p.matchId}`;
      if (!winner) throw new ApiError('CONFLICT', 'match plan expired during creation');
      return winner;
    }
    return null;
  });
  if (concurrentPlan) return expandMatchPlan(sql, deps, active, concurrentPlan.plan);
  if (telemetry) {
    // Only the committed insert winner records telemetry; retries must never double count.
    // Telemetry is best-effort and cannot invalidate an already committed game.
    try {
      await recordSelectionTelemetryPg(sql, telemetry);
    } catch {
      console.warn(JSON.stringify({ level: 'warn', msg: 'match selection telemetry unavailable', mode: p.kind }));
    }
  }
  return plan;
}
