/**
 * Friend-room shared entry (Owner policy P3, spec §24). One player pays one Topic Challenge entry for the whole room.
 *
 * - The price is the Topic Challenge entry cost (`credits.entryCost.TOPIC`), paid in play credits (靈感). No new currency.
 * - Paying is always the player's explicit choice: they ask for a quote, see the price, and send the quote to the room.
 *   The host is never charged automatically.
 * - The room (Realtime Durable Object) serialises claims, so at most one reservation is active per room round. It names
 *   the reservation id; the API takes the credits at once into `economy.entry_spends` keyed by that id, so the same
 *   credits can never be used twice and a retry with the same id is a no-op.
 * - Starting the match keeps the charge. Cancelling before start, the payer leaving before start, or the start failing
 *   returns the credits to the exact sources they came from (`refundEntry`), once.
 * - Works on the production schema as of migration 0026: it reuses `economy.entry_quotes` (mode `FRIEND_ROOM`) and
 *   `economy.entry_spends`; no new tables or columns.
 */
import type { Sql, TxSql } from '@ka/db';
import { ApiError } from '@ka/shared';
import { newId } from '../lib/ids';
import { assertFlag } from '../lib/guards';
import type { ActiveConfig } from './config-provider';
import { creditProjection, policyFrom, refundEntry, spendForEntry } from './credits';

export const FRIEND_ROOM_ENTRY_MODE = 'FRIEND_ROOM';

export type RoomEntryReleaseReason = 'CANCELLED' | 'PAYER_LEFT' | 'START_FAILED' | 'ROOM_EXPIRED';

/** Price quote for paying a friend room's shared entry. */
export async function roomEntryQuote(
  sql: Sql,
  active: ActiveConfig,
  userId: string,
  room: { roomId: string; member: boolean },
  now: number,
) {
  const cfg = active.config;
  assertFlag(cfg, 'rooms');
  assertFlag(cfg, 'roomSharedEntry');
  const [r] = await sql<{ status: string; expires_at: Date; answer_mode: string }[]>`
    SELECT status, expires_at, answer_mode FROM game.rooms WHERE room_id = ${room.roomId}`;
  if (!r || !room.member) throw new ApiError('NOT_FOUND', 'room not found');
  if (r.status !== 'OPEN' || r.expires_at.getTime() <= now)
    throw new ApiError('INVALID_STATE', 'the room has started, closed or expired');
  const cost = cfg.credits.entryCost.TOPIC;
  const policy = policyFrom(cfg);
  const proj = await creditProjection(sql, userId, policy, now, cost);
  if (!proj) throw new ApiError('GUEST_NOT_ALLOWED', 'register to pay the room entry');
  if (proj.free + proj.reserve < cost)
    throw new ApiError('INSUFFICIENT_PLAY_CREDIT', 'not enough play credits', {
      nextEntryAt: proj.nextEntryAt,
      nextCreditAt: proj.nextCreditAt,
    });
  const quoteId = newId();
  const expiresAt = new Date(now + cfg.shop.quoteTtlMs);
  // In FRIEND_ROOM mode the target UUID identifies the room. Solo modes cannot consume this quote.
  await sql`
    INSERT INTO economy.entry_quotes (quote_id, user_id, mode, answer_mode, topic_id, difficulty, release_id, config_hash, cost, expires_at)
    VALUES (${quoteId}, ${userId}, ${FRIEND_ROOM_ENTRY_MODE}, ${r.answer_mode}, ${room.roomId}, NULL, ${active.releaseId}, ${active.configHash}, ${cost}, ${expiresAt})`;
  const fromFree = Math.min(cost, proj.free);
  return {
    quoteId,
    roomId: room.roomId,
    cost,
    resource: 'play_credit' as const,
    expiresAt: expiresAt.toISOString(),
    payment: { fromFree, fromReserve: cost - fromFree },
    balance: { free: proj.free, reserve: proj.reserve },
    coversWholeRoom: true,
  };
}

interface SpendRow {
  user_id: string;
  quote_id: string;
  free_spent: number;
  reserve_spent: number;
  refunded_at: Date | null;
}

/**
 * Take the entry for a room reservation. Called only by the room (signed internal call) after the player sent their
 * quote with consent. Idempotent by reservation id.
 */
export async function reserveRoomEntry(
  tx: TxSql,
  active: ActiveConfig,
  req: { roomId: string; userId: string; quoteId: string; reservationId: string },
  now: number,
) {
  // Serialize distinct payers and same-id retries before reading either quote or spend.
  // Under READ COMMITTED the next statement observes the preceding holder's commit.
  const [room] = await tx<
    { status: string; expires_at: Date }[]
  >`SELECT status, expires_at FROM game.rooms WHERE room_id = ${req.roomId} FOR UPDATE`;
  const [existing] = await tx<SpendRow[]>`
    SELECT user_id, quote_id, free_spent, reserve_spent, refunded_at FROM economy.entry_spends
    WHERE run_id = ${req.reservationId} FOR UPDATE`;
  if (existing) {
    if (existing.user_id !== req.userId || existing.quote_id !== req.quoteId)
      throw new ApiError('CONFLICT', 'reservation id already used');
    const [target] = await tx<
      { topic_id: string | null }[]
    >`SELECT topic_id FROM economy.entry_quotes WHERE quote_id=${req.quoteId} AND mode=${FRIEND_ROOM_ENTRY_MODE}`;
    if (target?.topic_id !== req.roomId) throw new ApiError('CONFLICT', 'reservation belongs to another room');
    if (existing.refunded_at) throw new ApiError('CONFLICT', 'reservation already released');
    return {
      reservationId: req.reservationId,
      cost: existing.free_spent + existing.reserve_spent,
      freeSpent: existing.free_spent,
      reserveSpent: existing.reserve_spent,
      replayed: true,
    };
  }
  const cfg = active.config;
  assertFlag(cfg, 'rooms');
  assertFlag(cfg, 'roomSharedEntry');
  const [q] = await tx<
    {
      user_id: string;
      mode: string;
      topic_id: string | null;
      cost: number;
      expires_at: Date;
      used_at: Date | null;
      release_id: string;
      config_hash: string;
    }[]
  >`SELECT user_id, mode, topic_id, cost, expires_at, used_at, release_id, config_hash FROM economy.entry_quotes
    WHERE quote_id = ${req.quoteId} FOR UPDATE`;
  if (!q || q.user_id !== req.userId || q.mode !== FRIEND_ROOM_ENTRY_MODE || q.topic_id !== req.roomId)
    throw new ApiError('NOT_FOUND', 'quote not found');
  if (q.used_at) throw new ApiError('CONFLICT', 'quote already used');
  if (q.expires_at.getTime() <= now) throw new ApiError('QUOTE_EXPIRED', 'quote expired');
  if (q.config_hash !== active.configHash || q.release_id !== active.releaseId)
    throw new ApiError('QUOTE_EXPIRED', 'rules changed; request a new quote');
  if (!room || room.status !== 'OPEN' || room.expires_at.getTime() <= now)
    throw new ApiError('INVALID_STATE', 'the room has started, closed or expired');
  // A room UUID represents one match. A refunded reservation frees the room for a new payer.
  const [held] = await tx`
    SELECT 1 FROM economy.entry_quotes q
    JOIN economy.entry_spends s ON s.quote_id = q.quote_id
    WHERE q.mode = 'FRIEND_ROOM' AND q.topic_id = ${req.roomId}
      AND q.used_at IS NOT NULL AND s.refunded_at IS NULL
    LIMIT 1`;
  if (held) throw new ApiError('CONFLICT', 'the room entry is already reserved');
  const spent = await spendForEntry(tx, req.userId, policyFrom(cfg), q.cost, req.reservationId, req.quoteId, now);
  await tx`UPDATE economy.entry_quotes SET used_at = ${new Date(now)} WHERE quote_id = ${req.quoteId}`;
  return {
    reservationId: req.reservationId,
    cost: q.cost,
    freeSpent: spent.freeSpent,
    reserveSpent: spent.reserveSpent,
    replayed: false,
  };
}

/**
 * Return a room reservation's credits to their sources. Idempotent: a second release, or a release of an id that was
 * never charged, changes nothing. Allowed even if the flag was switched off meanwhile, so no player is left charged.
 */
export async function releaseRoomEntry(
  tx: TxSql,
  active: ActiveConfig,
  req: { userId: string; reservationId: string; reason: RoomEntryReleaseReason },
  now: number,
) {
  const [row] = await tx<SpendRow[]>`
    SELECT user_id, quote_id, free_spent, reserve_spent, refunded_at FROM economy.entry_spends
    WHERE run_id = ${req.reservationId} FOR UPDATE`;
  if (!row) return { released: false, reason: 'NOT_CHARGED' as const };
  if (row.user_id !== req.userId) throw new ApiError('CONFLICT', 'reservation belongs to another player');
  if (row.refunded_at) return { released: false, reason: 'ALREADY_RELEASED' as const };
  const [q] = await tx<{ mode: string }[]>`SELECT mode FROM economy.entry_quotes WHERE quote_id = ${row.quote_id}`;
  if (q?.mode !== FRIEND_ROOM_ENTRY_MODE) throw new ApiError('CONFLICT', 'not a room reservation');
  await refundEntry(tx, req.userId, policyFrom(active.config), req.reservationId, `ROOM_${req.reason}`, now);
  return { released: true, reason: 'REFUNDED' as const };
}
