/**
 * WebSocket protocol v1 (plan §09 "WebSocket 合約", §09.1, §09.2).
 * Envelope: {v, type, matchId, seq, requestId, payload}. Max inbound payload 8 KiB.
 */
import { z } from 'zod';
import { EMOTE_IDS } from '../config/schema';

export const WS_PROTOCOL_VERSION = 1;
export const WS_MAX_INBOUND_BYTES = 8 * 1024;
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
  // Category Survival (spec §23): the player whose turn it is submits a typed answer or gives up the turn. The
  // server judges against the pinned answer bank; the length cap mirrors config.survival.maxAnswerChars (max 64).
  env('CS_SUBMIT', z.strictObject({ text: z.string().min(1).max(64) })),
  env('CS_PASS', z.strictObject({})),
  env('RESUME', z.strictObject({ lastSeq: z.number().int().min(0) })),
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
  /** Category Survival: the public game view plus the events of one transition (never the answer bank) */
  | 'CS_UPDATE';

export interface ServerEnvelope<T = unknown> {
  v: 1;
  type: ServerMessageType;
  matchId: string;
  seq: number;
  requestId?: string;
  serverTime: number;
  payload: T;
}
