/**
 * REST side of multiplayer (plan §03.3 房間 / 排位, §06 DO, §09 WS tickets). Consumer of config.room and config.ranked.
 * - Rooms: the API validates settings against config.room, reserves the user's activity lock, generates the code with
 *   Web Crypto (rejection sampling), and primes the Room Durable Object. Gameplay itself lives in the DO.
 * - Queue: checks the Asia/Taipei schedule (config.ranked.schedule), takes the activity lock and returns a short-lived,
 *   scoped WS ticket. The ticket carries the server-side rating; the client never sends rating/score/role.
 * - Match plans: the DO asks the API (signed) for a frozen plan — same questions & option order for everyone.
 */
import type { Sql, TxSql } from '@ka/db';
import { randomCode, type AnswerMode, type Difficulty, type Rng } from '@ka/game-engine';
import { ApiError, isQueueOpen, randomHex, sha256, signToken, type GameConfig } from '@ka/shared';
import type { z } from 'zod';
import type { CreateRoomReqZ } from '@ka/shared';
import type { RealtimeClient } from '../deps';
import { assertModeEnabled } from '../lib/guards';
import { newId } from '../lib/ids';
import type { ActiveConfig } from './config-provider';
import { publicQuestion, releaseConfig, type MediaSigner } from './content';
import { loadVariantKey } from './judge';
import { planMatch } from './plans';
import { activeSeason, ensureRating } from './settlement';

export interface TicketClaims {
  sub: string;
  kind: 'ROOM' | 'QUEUE';
  ref: string; // roomId or 'ranked:<answerMode>'
  answerMode: AnswerMode;
  rating?: number;
  seasonId?: string | null;
  nickname: string;
  host?: boolean;
  exp: number;
}

const TICKET_TTL_MS = 60_000;

/**
 * A room lock whose room is closed or past its expiry protects nothing (the room can no longer be played), yet it
 * would block every other activity until its own TTL ran out — e.g. after the app lost the socket and never sent
 * LEAVE. Drop it before any one-activity check (plan §03.3). Queue and match locks are left to their TTL and the
 * realtime service.
 */
export async function clearStaleRoomLock(sql: Sql | TxSql, userId: string, now: number) {
  await sql`
    DELETE FROM game.activity_reservations a USING game.rooms r
    WHERE a.user_id = ${userId} AND a.kind = 'ROOM' AND r.room_id::text = a.ref_id
      AND (r.status = 'CLOSED' OR r.expires_at <= ${new Date(now)})`;
}

async function reserve(
  sql: Sql,
  userId: string,
  kind: 'QUEUE' | 'ROOM',
  refId: string,
  answerMode: AnswerMode,
  ttlMs: number,
  now: number,
) {
  const [active] =
    await sql`SELECT 1 FROM game.solo_runs WHERE user_id = ${userId} AND state NOT IN ('FINISHED', 'CANCELLED')`;
  if (active) throw new ApiError('ACTIVE_RUN_EXISTS', 'finish your solo run first');
  await clearStaleRoomLock(sql, userId, now);
  // replace an expired lock, or refresh our own lock for the same activity; otherwise conflict
  const rows = await sql`
    INSERT INTO game.activity_reservations (user_id, kind, ref_id, answer_mode, expires_at)
    VALUES (${userId}, ${kind}, ${refId}, ${answerMode}, ${new Date(now + ttlMs)})
    ON CONFLICT (user_id) DO UPDATE SET kind = EXCLUDED.kind, ref_id = EXCLUDED.ref_id, answer_mode = EXCLUDED.answer_mode, expires_at = EXCLUDED.expires_at, created_at = now()
      WHERE game.activity_reservations.expires_at <= ${new Date(now)} OR (game.activity_reservations.kind = ${kind} AND game.activity_reservations.ref_id = ${refId})
    RETURNING user_id`;
  if (rows.length === 0)
    throw new ApiError('CONFLICT', 'you are already in another room, queue or match', { reason: 'ACTIVITY_LOCKED' });
}

export async function releaseReservation(sql: Sql, userId: string, refId?: string) {
  if (refId) await sql`DELETE FROM game.activity_reservations WHERE user_id = ${userId} AND ref_id = ${refId}`;
  else await sql`DELETE FROM game.activity_reservations WHERE user_id = ${userId}`;
}

export function validateRoomSettings(cfg: GameConfig, s: z.infer<typeof CreateRoomReqZ>) {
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
    speedEnabled: s.answerMode === 'TEXT_ENTRY' ? (s.speedEnabled ?? r.textSpeedEnabledDefault) : true,
    pressureTrial: s.pressureTrial ?? false,
  };
}

export async function createRoom(
  sql: Sql,
  deps: {
    rng: Rng;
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
  user: { userId: string; nickname: string },
  input: z.infer<typeof CreateRoomReqZ>,
) {
  const cfg = active.config;
  assertModeEnabled(cfg, 'ROOM', input.answerMode);
  const settings = validateRoomSettings(cfg, input);
  // every topic must exist in the active release and be open for this answer mode
  const topics = await sql<{ topic_id: string; answer_modes: string[] }[]>`
    SELECT topic_id, answer_modes FROM content.release_topics WHERE release_id = ${active.releaseId} AND topic_id = ANY(${settings.topicIds}::uuid[])`;
  if (topics.length !== settings.topicIds.length || topics.some((t) => !t.answer_modes.includes(settings.answerMode))) {
    throw new ApiError('VALIDATION_FAILED', 'one or more topics are unavailable for this answer mode');
  }
  const roomId = newId();
  await reserve(sql, user.userId, 'ROOM', roomId, settings.answerMode, cfg.room.lobbyTtlMs, deps.now);
  const inviteToken = randomHex(16);
  let code = '';
  for (let attempt = 0; attempt < 8 && !code; attempt++) {
    const candidate = randomCode(deps.rng, 6);
    const ins = await sql`
      INSERT INTO game.rooms (room_id, code, host_user_id, answer_mode, settings, invite_hash, release_id, config_hash, status, expires_at)
      VALUES (${roomId}, ${candidate}, ${user.userId}, ${settings.answerMode}, ${sql.json(settings)}, ${await sha256(inviteToken)}, ${active.releaseId}, ${active.configHash},
              'OPEN', ${new Date(deps.now + cfg.room.lobbyTtlMs)})
      ON CONFLICT DO NOTHING RETURNING room_id`;
    if (ins.length) code = candidate;
  }
  if (!code) {
    await releaseReservation(sql, user.userId, roomId);
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'could not allocate a room code; retry');
  }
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
    await sql`UPDATE game.rooms SET status = 'CLOSED' WHERE room_id = ${roomId}`;
    await releaseReservation(sql, user.userId, roomId);
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'realtime service unavailable', {
      cause: String((e as Error).message),
    });
  }
  const ticket = await signToken(deps.ticketSecret, {
    sub: user.userId,
    kind: 'ROOM',
    ref: roomId,
    answerMode: settings.answerMode,
    nickname: user.nickname,
    host: true,
    exp: deps.now + TICKET_TTL_MS,
  } satisfies TicketClaims);
  return {
    roomId,
    code,
    settings,
    inviteUrl: `${deps.inviteBaseUrl}/r/${code}?t=${inviteToken}`,
    expiresAt: new Date(deps.now + cfg.room.lobbyTtlMs).toISOString(),
    ws: { url: `${deps.realtimePublicUrl}/rooms/${roomId}/ws`, ticket, protocol: cfg.global.minProtocol },
  };
}

/**
 * Fresh 60 s connection ticket for someone already in a room or match (plan §06 POST /rooms/{id}/ticket): the WS
 * client calls this before each reconnect, because the original ticket has expired by then. Membership is decided
 * by the room's own Durable Object, so a renewed ticket never admits anyone /rooms/join would refuse.
 */
export async function renewRoomTicket(
  deps: {
    now: number;
    ticketSecret: string;
    realtimePublicUrl: string;
    realtime: Pick<RealtimeClient, 'memberStatus'>;
  },
  user: { userId: string; nickname: string },
  roomId: string,
) {
  const m = await deps.realtime.memberStatus({ roomId, userId: user.userId }).catch(() => {
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'realtime service unavailable');
  });
  if (!m.member || !m.answerMode) throw new ApiError('FORBIDDEN', 'not a member of this room');
  const ticket = await signToken(deps.ticketSecret, {
    sub: user.userId,
    kind: 'ROOM',
    ref: roomId,
    answerMode: m.answerMode,
    nickname: user.nickname,
    exp: deps.now + TICKET_TTL_MS,
  } satisfies TicketClaims);
  return { roomId, ws: { url: `${deps.realtimePublicUrl}/rooms/${roomId}/ws`, ticket } };
}

export async function joinRoom(
  sql: Sql,
  deps: { now: number; ticketSecret: string; realtimePublicUrl: string },
  active: ActiveConfig,
  user: { userId: string; nickname: string },
  code: string,
  inviteToken?: string,
) {
  const [room] = await sql<
    {
      room_id: string;
      answer_mode: AnswerMode;
      invite_hash: string;
      status: string;
      expires_at: Date;
      host_user_id: string;
      settings: { maxPlayers: number };
    }[]
  >`
    SELECT room_id, answer_mode, invite_hash, status, expires_at, host_user_id, settings FROM game.rooms WHERE code = ${code} AND status <> 'CLOSED'`;
  if (!room || room.expires_at.getTime() <= deps.now) throw new ApiError('ROOM_NOT_FOUND', 'room not found or expired');
  if (room.status !== 'OPEN') throw new ApiError('INVALID_STATE', 'match already started');
  assertModeEnabled(active.config, 'ROOM', room.answer_mode);
  if (inviteToken !== undefined && (await sha256(inviteToken)) !== room.invite_hash)
    throw new ApiError('FORBIDDEN', 'invalid invite link');
  const [blocked] =
    await sql`SELECT 1 FROM game.blocks WHERE (user_id = ${room.host_user_id} AND blocked_user_id = ${user.userId}) OR (user_id = ${user.userId} AND blocked_user_id = ${room.host_user_id})`;
  if (blocked) throw new ApiError('ROOM_NOT_FOUND', 'room not found or expired'); // do not reveal blocks
  await reserve(sql, user.userId, 'ROOM', room.room_id, room.answer_mode, active.config.room.lobbyTtlMs, deps.now);
  const ticket = await signToken(deps.ticketSecret, {
    sub: user.userId,
    kind: 'ROOM',
    ref: room.room_id,
    answerMode: room.answer_mode,
    nickname: user.nickname,
    host: room.host_user_id === user.userId,
    exp: deps.now + TICKET_TTL_MS,
  } satisfies TicketClaims);
  return {
    roomId: room.room_id,
    ws: {
      url: `${deps.realtimePublicUrl}/rooms/${room.room_id}/ws`,
      ticket,
      protocol: active.config.global.minProtocol,
    },
  };
}

export async function queueTicket(
  sql: Sql,
  deps: { now: number; ticketSecret: string; realtimePublicUrl: string },
  active: ActiveConfig,
  user: { userId: string; nickname: string },
  answerMode: AnswerMode,
) {
  const cfg = active.config;
  assertModeEnabled(cfg, 'RANKED', answerMode);
  if (!isQueueOpen(deps.now, cfg.ranked.schedule[answerMode], cfg.ranked.timezone))
    throw new ApiError('QUEUE_CLOSED', 'ranked queue is closed now', { schedule: cfg.ranked.schedule[answerMode] });
  const [rel] = await sql<
    { summary: { rankedReady?: Record<string, { ok: boolean }> } }[]
  >`SELECT summary FROM content.releases WHERE release_id = ${active.releaseId}`;
  if (!rel?.summary.rankedReady?.[answerMode]?.ok)
    throw new ApiError('QUEUE_CLOSED', 'ranked pool for this answer mode is not ready');
  const season = await activeSeason(sql, deps.now);
  if (!season) throw new ApiError('TEMPORARY_UNAVAILABLE', 'no active season');
  const ref = `ranked:${answerMode}`;
  await reserve(sql, user.userId, 'QUEUE', ref, answerMode, 10 * 60_000, deps.now);
  const rating = await sql.begin((tx) => ensureRating(tx, cfg, season.season_id, answerMode, user.userId));
  const ticket = await signToken(deps.ticketSecret, {
    sub: user.userId,
    kind: 'QUEUE',
    ref,
    answerMode,
    rating,
    seasonId: season.season_id,
    nickname: user.nickname,
    exp: deps.now + TICKET_TTL_MS,
  } satisfies TicketClaims);
  return {
    ws: { url: `${deps.realtimePublicUrl}/matchmaking/${answerMode}/ws`, ticket, protocol: cfg.global.minProtocol },
    rating,
    seasonId: season.season_id,
  };
}

/**
 * Internal (signed, DO → API): freeze a match plan. Returns per-question public payloads + server-only keys.
 * Exposure is recorded for every player at plan time (conservative: a question shown in an aborted match still counts).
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
    questionCount?: number;
    topicIds?: string[];
    difficulty?: Difficulty | 'MIXED';
    releaseId?: string;
    timeLimitMs?: number;
  },
) {
  const [existing] = await sql<{ plan: unknown }[]>`SELECT plan FROM game.match_plans WHERE match_id = ${p.matchId}`;
  if (existing) return existing.plan;
  const releaseId = p.releaseId ?? active.releaseId;
  const config = releaseId === active.releaseId ? active.config : await releaseConfig(sql, releaseId);
  const rules = p.answerMode === 'MULTIPLE_CHOICE' ? config.pvp.mc : config.pvp.text;
  const count = p.kind === 'RANKED' ? rules.questionCount : (p.questionCount ?? rules.questionCount);
  const limitMs = p.kind === 'RANKED' ? rules.answerTimeMs : (p.timeLimitMs ?? config.room.defaultTimeMs[p.answerMode]);
  const planned = await planMatch(sql, config, deps.rng, {
    releaseId,
    kind: p.kind,
    answerMode: p.answerMode,
    userIds: p.userIds,
    questionCount: count,
    topicIds: p.topicIds,
    difficulty: p.difficulty,
  });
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
    });
    i++;
  }
  const plan = {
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
  await sql.begin(async (tx) => {
    await tx`INSERT INTO game.match_plans (match_id, kind, answer_mode, release_id, plan) VALUES (${p.matchId}, ${p.kind}, ${p.answerMode}, ${releaseId}, ${tx.json(plan as never)}) ON CONFLICT DO NOTHING`;
    for (const u of p.userIds) {
      let idx = 0;
      for (const q of planned) {
        await tx`INSERT INTO game.question_exposures (user_id, context_id, question_index, question_id, fact_family_id, answer_mode, difficulty)
                 VALUES (${u}, ${p.matchId}, ${idx}, ${q.candidate.questionId}, ${q.candidate.factFamilyId}, ${p.answerMode}, ${q.candidate.difficulty}) ON CONFLICT DO NOTHING`;
        idx++;
      }
    }
  });
  const [stored] = await sql<{ plan: unknown }[]>`SELECT plan FROM game.match_plans WHERE match_id = ${p.matchId}`;
  return stored!.plan;
}
