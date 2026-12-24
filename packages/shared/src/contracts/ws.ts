/**
 * WebSocket protocol v1 (plan §09 "WebSocket 合約", §09.1, §09.2) + V5 delta/voting extensions.
 * Envelope: {v, type, matchId, seq, rev?, eventId?, requestId, payload}. Max inbound payload 8 KiB.
 */
import { z } from 'zod';
import { EMOTE_IDS } from '../config/schema';

export const WS_PROTOCOL_VERSION = 1;
export const WS_MAX_INBOUND_BYTES = 8 * 1024;
/**
 * The keep-alive of a room socket, answered by the platform itself while the room's Durable Object sleeps. A PING frame
 * wakes the object; four of them a minute from every player kept a waiting lobby awake, and billed, all the time.
 */
export const WS_KEEPALIVE = { ask: 'ping', answer: 'pong' } as const;
/**
 * Rooms with more than two players send "who has locked" as one delta per window instead of one frame per answer
 * (plan §09: 12-player rooms coalesce locked deltas, 1v1 shows the opponent at once). It never moves the question
 * clock: the deadline, the answer's received time and REVEAL are unchanged.
 */
export const WS_LOCK_BATCH_MS = 200;

const env = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.strictObject({ v: z.literal(1), type: z.literal(type), requestId: z.string().min(8).max(64), payload });

export const ClientMessageZ = z.discriminatedUnion('type', [
  env('JOIN', z.strictObject({})),
  env('READY', z.strictObject({ ready: z.boolean() })),
  env('START', z.strictObject({})),
  // friend rooms with the shared entry: the sender consents to cover one entry for the whole room (Owner policy P3)
  env('ENTRY_CLAIM', z.strictObject({ quoteId: z.string().uuid(), consent: z.literal(true) })),
  env(
    'ANSWER',
    z.discriminatedUnion('answerMode', [
      z.strictObject({
        questionIndex: z.number().int().min(0),
        answerMode: z.literal('MULTIPLE_CHOICE'),
        optionId: z.string().min(1).max(64),
      }),
      z.strictObject({
        questionIndex: z.number().int().min(0),
        answerMode: z.literal('TEXT_ENTRY'),
        action: z.enum(['SUBMIT', 'PASS']),
        answerText: z.string().max(256).optional(),
      }),
    ]),
  ),
  // Category Survival (spec §23 + V5 Part A): submit, pass, consensus vote, room topic vote, one-tap rematch.
  env('CS_SUBMIT', z.strictObject({ text: z.string().min(1).max(64) })),
  env('CS_PASS', z.strictObject({})),
  env(
    'CS_VOTE',
    z.strictObject({
      voteId: z.string().min(4).max(64),
      choice: z.enum(['ACCEPT', 'REJECT', 'UNSURE']),
    }),
  ),
  // V7 Challenge mode: challenge or explicitly accept the answer in its challenge window
  env(
    'CS_CHALLENGE',
    z.strictObject({ pendingId: z.string().min(4).max(64), action: z.enum(['CHALLENGE', 'ACCEPT']) }),
  ),
  env('CS_TOPIC_VOTE', z.strictObject({ categoryId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/) })),
  env('CS_REMATCH', z.strictObject({})),
  // 極限攻防 (Quiz Duel): the player whose turn it is answers or skips; `rev` is the duel revision they saw
  env('DUEL_ANSWER', z.strictObject({ rev: z.number().int().min(0), answerText: z.string().max(256) })),
  env('DUEL_SKIP', z.strictObject({ rev: z.number().int().min(0) })),
  // ranked 極限攻防: the topic of the player's own leg (ADR 0037)
  env('DUEL_PICK_TOPIC', z.strictObject({ topicId: z.string().uuid() })),
  env('RESUME', z.strictObject({ lastSeq: z.number().int().min(0) })),
  // after a friend room ended: the host opened the next room for the same people
  env('ROOM_NEXT', z.strictObject({ code: z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/) })),
  env('LEAVE', z.strictObject({})),
  env('EMOTE', z.strictObject({ emoteId: z.enum(EMOTE_IDS) })),
  // probe: echo of a server nonce from QUEUE_STATUS, so the queue can time the round trip itself (ADR 0025)
  env(
    'PING',
    z.strictObject({
      clientTime: z.number(),
      probe: z
        .string()
        .regex(/^[A-Za-z0-9_-]{8,32}$/)
        .optional(),
    }),
  ),
]);
export type ClientMessage = z.infer<typeof ClientMessageZ>;

export type ServerMessageType =
  | 'SNAPSHOT'
  | 'MATCH_START'
  | 'QUESTION'
  | 'ANSWER_ACK'
  | 'PLAYER_LOCKED'
  | 'EMOTE'
  | 'REVEAL'
  | 'SCORE_DELTA'
  | 'MATCH_END'
  | 'DEADLINE_REVISION'
  | 'PONG'
  | 'ERROR'
  | 'QUEUE_STATUS'
  | 'MATCH_FOUND'
  | 'LOBBY'
  | 'ROOM_CLOSED'
  /** the host of an ended friend room opened its next room (回到房間) */
  | 'ROOM_NEXT'
  /** Category Survival: full public game view on join/resync (never the answer bank) */
  | 'CS_UPDATE'
  /** Category Survival V2 (G02): compact delta events without resending full Answer Wall */
  | 'CS_DELTA'
  | 'CS_VOTE_STARTED'
  | 'CS_VOTE_COMPLETED'
  /** 極限攻防: public duel view (clocks, turn, legs), the events since the last update and the questions on screen */
  | 'DUEL_UPDATE'
  /** ranked 極限攻防 topic pick: the options, the time left, the player's own pick and who has picked */
  | 'DUEL_TOPICS'
  | 'RESYNC_REQUIRED';

export interface ServerEnvelope<T = unknown> {
  v: 1;
  type: ServerMessageType;
  matchId: string;
  seq: number;
  /** Optional monotonic state revision for delta gap detection (G02). */
  rev?: number;
  /** Optional deterministic event ID for client-side idempotent deduplication (G02). */
  eventId?: string;
  requestId?: string;
  serverTime: number;
  payload: T;
}
