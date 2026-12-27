/**
 * WebSocket connection tickets, version 2 (plan §06/§09; Stabilization Phase 2).
 *
 * A ticket is an HMAC-signed claim set issued by the API (rooms, queue) or the matchmaker (ranked match handoff):
 * - bound to one player (`sub`), the auth session that asked for it (`sid`), the activity lock it belongs to (`lid`)
 *   and one target (`kind` + `ref`);
 * - short-lived (`exp - iat` ≤ 30 s) and carrying a unique `jti`;
 * - consumed exactly once by the Durable Object it targets (the DO stores used jtis until they expire);
 * - revoked when the player leaves or is removed: the DO refuses tickets issued at or before that moment.
 * Tickets travel only in the `Sec-WebSocket-Protocol` header, never in a URL, and are never logged; logs may carry
 * `ticketTag(jti)`.
 */
import { randomHex, signToken } from './crypto';

export const WS_TICKET_VERSION = 2 as const;
export const WS_TICKET_TTL_MS = 30_000;
/** tolerance for clock skew between the issuer and the realtime service */
export const WS_TICKET_SKEW_MS = 5_000;

/**
 * Public cosmetics a player wears in rooms (opponent cosmetic sync, flag `flags.opponentCosmetics`, default off).
 * Item ids only: the app resolves pictures through GET /v1/cosmetics/looks, so a ticket never carries a URL or art.
 */
export const LOOK_SLOTS = [
  'avatar',
  'frame',
  'nameplate',
  'title',
  'emote_pack',
  'tug_pet',
  'victory_animation',
  'answer_effect',
] as const;
export type LookSlot = (typeof LOOK_SLOTS)[number];
export type PlayerLooks = Partial<Record<LookSlot, string>>;
const LOOK_ITEM = /^[a-z0-9_-]{1,64}$/;

/**
 * Keep only known slots with well-formed item ids. Cosmetics are decoration, so an unknown slot from a newer issuer
 * is dropped instead of rejecting the ticket (a room must never refuse a player over an outfit).
 */
export function cleanLooks(value: unknown): PlayerLooks | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: PlayerLooks = {};
  for (const slot of LOOK_SLOTS) {
    const id = (value as Record<string, unknown>)[slot];
    if (typeof id === 'string' && LOOK_ITEM.test(id)) out[slot] = id;
  }
  return Object.keys(out).length ? out : undefined;
}

export interface WsTicketClaims {
  v: typeof WS_TICKET_VERSION;
  jti: string;
  sub: string;
  sid: string;
  lid: string;
  kind: 'ROOM' | 'QUEUE';
  ref: string; // roomId / matchId, or 'ranked:<answerMode>'
  answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  nickname: string;
  host?: boolean;
  rating?: number;
  seasonId?: string | null;
  releaseId?: string;
  /** public cosmetics shown to the other players in the room (only while flags.opponentCosmetics is on) */
  looks?: PlayerLooks;
  iat: number;
  exp: number;
}

export type TicketTarget =
  | { kind: 'ROOM'; roomId: string }
  | { kind: 'QUEUE'; answerMode: WsTicketClaims['answerMode'] };

export type TicketCheck =
  | { ok: true; claims: WsTicketClaims }
  | { ok: false; reason: 'MALFORMED' | 'VERSION' | 'EXPIRED' | 'NOT_YET_VALID' | 'TTL_TOO_LONG' | 'WRONG_TARGET' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX32 = /^[0-9a-f]{32}$/;
const RELEASE_ID = /^[A-Za-z0-9._-]{3,64}$/;

/** Validate a signature-checked claim set against the socket it is being used for. */
export function checkTicketClaims(c: unknown, target: TicketTarget, now: number): TicketCheck {
  if (!c || typeof c !== 'object') return { ok: false, reason: 'MALFORMED' };
  const t = c as Partial<WsTicketClaims>;
  if (t.v !== WS_TICKET_VERSION) return { ok: false, reason: 'VERSION' };
  if (
    typeof t.jti !== 'string' ||
    !HEX32.test(t.jti) ||
    typeof t.sub !== 'string' ||
    !UUID.test(t.sub) ||
    typeof t.sid !== 'string' ||
    t.sid.length < 1 ||
    t.sid.length > 128 ||
    typeof t.lid !== 'string' ||
    !UUID.test(t.lid) ||
    typeof t.iat !== 'number' ||
    !Number.isSafeInteger(t.iat) ||
    typeof t.exp !== 'number' ||
    !Number.isSafeInteger(t.exp) ||
    t.exp <= t.iat ||
    typeof t.ref !== 'string' ||
    typeof t.nickname !== 'string' ||
    (t.host !== undefined && typeof t.host !== 'boolean') ||
    (t.rating !== undefined && (!Number.isSafeInteger(t.rating) || t.rating < 0)) ||
    (t.seasonId != null && (typeof t.seasonId !== 'string' || !UUID.test(t.seasonId))) ||
    (t.releaseId !== undefined && (typeof t.releaseId !== 'string' || !RELEASE_ID.test(t.releaseId))) ||
    (t.answerMode !== 'MULTIPLE_CHOICE' && t.answerMode !== 'TEXT_ENTRY')
  )
    return { ok: false, reason: 'MALFORMED' };
  if (t.exp - t.iat > WS_TICKET_TTL_MS) return { ok: false, reason: 'TTL_TOO_LONG' };
  if (t.iat > now + WS_TICKET_SKEW_MS) return { ok: false, reason: 'NOT_YET_VALID' };
  if (t.exp < now) return { ok: false, reason: 'EXPIRED' };
  if (target.kind === 'ROOM') {
    if (t.kind !== 'ROOM' || t.ref !== target.roomId) return { ok: false, reason: 'WRONG_TARGET' };
  } else {
    if (t.kind !== 'QUEUE' || t.answerMode !== target.answerMode || t.ref !== `ranked:${target.answerMode}`)
      return { ok: false, reason: 'WRONG_TARGET' };
    if (t.rating === undefined || !t.seasonId || !t.releaseId) return { ok: false, reason: 'MALFORMED' };
  }
  const { looks, ...rest } = t as WsTicketClaims;
  const clean = cleanLooks(looks);
  return { ok: true, claims: clean ? { ...rest, looks: clean } : rest };
}

/** Issue a ticket: adds version, a fresh jti and the 30 s lifetime. */
export async function issueWsTicket(
  secret: string,
  claims: Omit<WsTicketClaims, 'v' | 'jti' | 'iat' | 'exp'>,
  now: number,
): Promise<{ ticket: string; jti: string; expiresAt: number }> {
  const jti = randomHex(16);
  const exp = now + WS_TICKET_TTL_MS;
  const ticket = await signToken(secret, {
    ...claims,
    v: WS_TICKET_VERSION,
    jti,
    iat: now,
    exp,
  } satisfies WsTicketClaims);
  return { ticket, jti, expiresAt: exp };
}

/** Short, non-secret tag for logs (the jti alone does not authorise anything; the signed ticket is never logged). */
export function ticketTag(jti: string): string {
  return jti.slice(0, 8);
}
