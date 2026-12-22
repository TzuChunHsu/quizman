/**
 * Activity lock state machine (plan §03.3: one room, queue or match at a time; Stabilization Phase 2).
 *
 *   (none | terminal | expired) ──acquire──▶ LOBBY (room) / MATCHMAKING (ranked queue)
 *   LOBBY ──start──▶ IN_MATCH            LOBBY ──leave before start / room closed──▶ CANCELLED
 *   MATCHMAKING ──handoff──▶ IN_MATCH    MATCHMAKING ──leave / queue closed / grace over──▶ CANCELLED
 *   IN_MATCH ⇄ DISCONNECTED (socket lost / back within grace)
 *   IN_MATCH | DISCONNECTED ──leave or grace over──▶ FORFEITED
 *   IN_MATCH | DISCONNECTED | FORFEITED ──match ended──▶ SETTLEMENT_PENDING ──settlement committed──▶ COMPLETED
 *   any blocking state ──match never started (no plan) / admin──▶ CANCELLED
 *   any blocking state ──expired without an owner (reaper)──▶ ABANDONED
 *
 * Rules that keep stale requests harmless:
 * - Every transition names the lock it means (lock id, or the ref the lock must still point at). A request about an
 *   older lock never touches the current one.
 * - An optional expected revision turns a transition into compare-and-set.
 * - A lock leaves the blocking states only by an allowed edge; a disconnect never releases it, and a normal match
 *   releases it only inside the settlement transaction (COMPLETED).
 * - Every applied change appends a row to game.activity_lock_events (append-only trigger).
 */
import type { Sql, TxSql } from '@ka/db';
import type { AnswerMode } from '@ka/game-engine';
import { ApiError } from '@ka/shared';
import { newId } from '../lib/ids';

export const LOCK_STATES = [
  'LOBBY',
  'MATCHMAKING',
  'IN_MATCH',
  'DISCONNECTED',
  'FORFEITED',
  'SETTLEMENT_PENDING',
  'COMPLETED',
  'CANCELLED',
  'ABANDONED',
] as const;
export type LockState = (typeof LOCK_STATES)[number];
export type LockKind = 'ROOM' | 'QUEUE' | 'MATCH';
export type LockActor = 'player' | 'realtime' | 'settlement' | 'reaper' | 'admin' | 'system';
export const MATCH_LOCK_TTL_MS = 3_600_000;

export const TERMINAL_LOCK_STATES: ReadonlySet<LockState> = new Set(['COMPLETED', 'CANCELLED', 'ABANDONED']);

const NEXT: Record<LockState, readonly LockState[]> = {
  LOBBY: ['IN_MATCH', 'CANCELLED', 'ABANDONED'],
  MATCHMAKING: ['IN_MATCH', 'CANCELLED', 'ABANDONED'],
  IN_MATCH: ['DISCONNECTED', 'FORFEITED', 'SETTLEMENT_PENDING', 'COMPLETED', 'CANCELLED', 'ABANDONED'],
  DISCONNECTED: ['IN_MATCH', 'FORFEITED', 'SETTLEMENT_PENDING', 'COMPLETED', 'CANCELLED', 'ABANDONED'],
  FORFEITED: ['SETTLEMENT_PENDING', 'COMPLETED', 'CANCELLED', 'ABANDONED'],
  SETTLEMENT_PENDING: ['COMPLETED', 'ABANDONED'],
  COMPLETED: [],
  CANCELLED: [],
  ABANDONED: [],
};

export function canTransition(from: LockState, to: LockState): boolean {
  return NEXT[from].includes(to);
}

export function isBlocking(l: { state: LockState; expires_at: Date }, now: number): boolean {
  return !TERMINAL_LOCK_STATES.has(l.state) && l.expires_at.getTime() > now;
}

export interface LockRow {
  user_id: string;
  lock_id: string;
  kind: LockKind;
  ref_id: string;
  match_id: string | null;
  answer_mode: AnswerMode | null;
  state: LockState;
  revision: number;
  session_id: string | null;
  release_id: string | null;
  season_id: string | null;
  expires_at: Date;
}

type Db = Sql | TxSql;

async function event(
  db: TxSql,
  l: { lock_id: string; user_id: string; ref_id: string },
  from: LockState | null,
  to: LockState,
  revision: number,
  reason: string,
  actor: LockActor,
  sourceEventId?: string,
) {
  await db`INSERT INTO game.activity_lock_events (lock_id, user_id, from_state, to_state, revision, ref_id, reason, actor, source_event_id)
           VALUES (${l.lock_id}, ${l.user_id}, ${from}, ${to}, ${revision}, ${l.ref_id}, ${reason.slice(0, 80)}, ${actor}, ${sourceEventId ?? null})`;
}

export async function lockRows(tx: TxSql, userIds: string[]): Promise<LockRow[]> {
  return tx<LockRow[]>`
    SELECT * FROM game.activity_reservations WHERE user_id = ANY(${userIds}::uuid[]) ORDER BY user_id FOR UPDATE`;
}

const lockedRow = async (tx: TxSql, userId: string) => (await lockRows(tx, [userId]))[0] ?? null;

export async function currentLock(db: Db, userId: string): Promise<LockRow | null> {
  const [row] = await db<LockRow[]>`SELECT * FROM game.activity_reservations WHERE user_id = ${userId}`;
  return row ?? null;
}

export async function lockPlayerActivity(tx: TxSql, userId: string, now: number) {
  const [p] = await tx<{ deleted_at: Date | null; banned_until: Date | null }[]>`
    SELECT deleted_at, banned_until FROM game.profiles WHERE user_id = ${userId} FOR UPDATE`;
  if (!p || p.deleted_at || (p.banned_until && p.banned_until.getTime() > now))
    throw new ApiError('FORBIDDEN', 'player account unavailable');
}

export async function hasBlockingLock(tx: TxSql, userId: string, now: number): Promise<boolean> {
  await reclaimStaleRoomLock(tx, userId, now);
  const l = await currentLock(tx, userId);
  return !!l && isBlocking(l, now);
}

const locked = () =>
  new ApiError('CONFLICT', 'you are already in another room, queue or match', { reason: 'ACTIVITY_LOCKED' });

/**
 * Take the lock for a new lobby or queue entry, or refresh the caller's own lock for the same activity (same kind
 * and ref, still blocking). Returns the lock to embed in connection tickets. Throws CONFLICT/ACTIVITY_LOCKED while
 * another activity holds it. Serializes with solo run creation using the player's profile row.
 */
export async function acquireLock(
  tx: TxSql,
  p: {
    userId: string;
    kind: 'ROOM' | 'QUEUE';
    refId: string;
    answerMode: AnswerMode;
    ttlMs: number;
    sessionId: string;
    releaseId?: string;
    seasonId?: string;
    now: number;
  },
): Promise<LockRow> {
  await lockPlayerActivity(tx, p.userId, p.now);
  const [solo] = await tx<
    { run_id: string }[]
  >`SELECT run_id FROM game.solo_runs WHERE user_id = ${p.userId} AND state NOT IN ('FINISHED', 'CANCELLED')`;
  if (solo) throw new ApiError('ACTIVE_RUN_EXISTS', 'finish your solo run first', { runId: solo.run_id });
  await reclaimStaleRoomLock(tx, p.userId, p.now);
  const state: LockState = p.kind === 'QUEUE' ? 'MATCHMAKING' : 'LOBBY';
  const exp = new Date(p.now + p.ttlMs);
  let cur = await lockedRow(tx, p.userId);
  if (cur && isBlocking(cur, p.now)) {
    if (
      cur.kind !== p.kind ||
      cur.ref_id !== p.refId ||
      cur.state !== state ||
      (cur.session_id !== null && cur.session_id !== p.sessionId)
    )
      throw locked();
    if (p.kind === 'ROOM' || (cur.release_id === p.releaseId && cur.season_id === p.seasonId))
      return updateLease(tx, cur, p.sessionId, exp, p.now);
    await transitionLock(
      tx,
      { userId: p.userId, lockId: cur.lock_id, to: 'CANCELLED', reason: 'ranked rules changed', actor: 'system' },
      p.now,
    );
    cur = { ...cur, state: 'CANCELLED' };
  }
  if (cur && !TERMINAL_LOCK_STATES.has(cur.state)) {
    // expired while still blocking: nobody completed it; record it as abandoned before replacing it
    await event(tx, cur, cur.state, 'ABANDONED', cur.revision + 1, 'expired before new activity', 'reaper');
  }
  const lockId = newId();
  const rows = await tx<LockRow[]>`
      INSERT INTO game.activity_reservations (user_id, kind, ref_id, answer_mode, expires_at, lock_id, state, revision, session_id, match_id, release_id, season_id, created_at, updated_at)
      VALUES (${p.userId}, ${p.kind}, ${p.refId}, ${p.answerMode}, ${exp}, ${lockId}, ${state}, 1, ${p.sessionId}, NULL, ${p.releaseId ?? null}, ${p.seasonId ?? null}, ${new Date(p.now)}, ${new Date(p.now)})
      ON CONFLICT (user_id) DO UPDATE SET kind = EXCLUDED.kind, ref_id = EXCLUDED.ref_id, answer_mode = EXCLUDED.answer_mode,
        expires_at = EXCLUDED.expires_at, lock_id = EXCLUDED.lock_id, state = EXCLUDED.state, revision = 1,
        session_id = EXCLUDED.session_id, match_id = NULL, release_id = EXCLUDED.release_id, season_id = EXCLUDED.season_id,
        created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at
        WHERE ${cur ? cur.lock_id : null}::uuid IS NOT NULL AND game.activity_reservations.lock_id = ${cur ? cur.lock_id : null}::uuid
      RETURNING *`;
  // no row: a concurrent request took the lock between our read and write
  if (!rows[0]) throw locked();
  await event(tx, rows[0], null, state, 1, p.kind === 'QUEUE' ? 'queue joined' : 'room entered', 'player');
  return rows[0];
}

async function updateLease(tx: TxSql, cur: LockRow, sessionId: string, exp: Date, now: number): Promise<LockRow> {
  const [r] = await tx<LockRow[]>`
    UPDATE game.activity_reservations SET expires_at = ${exp}, session_id = ${sessionId}, revision = revision + 1, updated_at = ${new Date(now)}
    WHERE user_id = ${cur.user_id} AND lock_id = ${cur.lock_id} AND revision = ${cur.revision} RETURNING *`;
  if (!r) throw locked();
  await event(tx, r, cur.state, r.state, r.revision, 'renewed', 'player');
  return r;
}

export function ownsActivity(l: LockRow, refId: string): boolean {
  return l.ref_id === refId || l.match_id === refId;
}

const roomTicketStates: ReadonlySet<LockState> = new Set(['LOBBY', 'IN_MATCH', 'DISCONNECTED']);

export async function roomTicketLock(tx: TxSql, userId: string, sessionId: string, roomId: string, now: number) {
  await reclaimStaleRoomLock(tx, userId, now);
  const row = await lockedRow(tx, userId);
  if (
    !row ||
    !ownsActivity(row, roomId) ||
    !isBlocking(row, now) ||
    !roomTicketStates.has(row.state) ||
    (row.session_id !== null && row.session_id !== sessionId)
  )
    throw new ApiError('FORBIDDEN', 'session does not own the current activity');
  return row.session_id ? row : updateLease(tx, row, sessionId, row.expires_at, now);
}

export async function validateTicketLock(
  db: Db,
  p: { userId: string; lockId: string; sessionId: string; refId: string; answerMode: AnswerMode },
  now: number,
) {
  // The reservation is not proof of a live account: an old snapshot can retain lock state.
  // Read the tombstone and ticket ownership in the same statement.
  const [row] = await db<LockRow[]>`
    SELECT lock.* FROM game.activity_reservations lock
    JOIN game.profiles p ON p.user_id = lock.user_id
    WHERE lock.user_id = ${p.userId} AND p.deleted_at IS NULL
  `;
  const stateMatches =
    row && (p.refId.startsWith('ranked:') ? row.state === 'MATCHMAKING' : roomTicketStates.has(row.state));
  if (
    !row ||
    !stateMatches ||
    !ownsActivity(row, p.refId) ||
    !isBlocking(row, now) ||
    row.lock_id !== p.lockId ||
    row.session_id !== p.sessionId ||
    row.answer_mode !== p.answerMode
  )
    throw new ApiError('FORBIDDEN', 'session does not own the current activity');
}

export interface TransitionRequest {
  userId: string;
  /** the lock this request is about; preferred over refId */
  lockId?: string;
  /** otherwise: the room/match/queue ref the lock must still point at (ref_id or match_id) */
  refId?: string;
  expectRevision?: number;
  to: LockState;
  reason: string;
  actor: LockActor;
  /** IN_MATCH: the match this lock now belongs to */
  matchId?: string;
  ttlMs?: number;
  sourceEventId?: string;
  sessionId?: string;
}

export type TransitionResult =
  | { applied: true; lockId: string; state: LockState; revision: number }
  | {
      applied: false;
      reason: 'NO_LOCK' | 'STALE' | 'REVISION' | 'INVALID_TRANSITION';
      state: LockState | null;
      revision: number | null;
    };

/** Compare-and-set transition. Never throws for a stale or impossible request: it reports why nothing changed. */
export async function transitionLock(tx: TxSql, r: TransitionRequest, now: number): Promise<TransitionResult> {
  if (!r.lockId && !r.refId) throw new ApiError('VALIDATION_FAILED', 'lockId or refId is required');
  const cur = await lockedRow(tx, r.userId);
  if (!cur) return { applied: false, reason: 'NO_LOCK', state: null, revision: null };
  const owns =
    (!r.lockId || cur.lock_id === r.lockId) &&
    (!r.refId || ownsActivity(cur, r.refId)) &&
    (!r.sessionId || cur.session_id === r.sessionId);
  if (!owns) return { applied: false, reason: 'STALE', state: cur.state, revision: cur.revision };
  if (r.sourceEventId) {
    const [prior] = await tx`SELECT 1 FROM game.activity_lock_events WHERE source_event_id = ${r.sourceEventId}`;
    if (prior) return { applied: false, reason: 'STALE', state: cur.state, revision: cur.revision };
  }
  if (r.expectRevision !== undefined && r.expectRevision !== cur.revision)
    return { applied: false, reason: 'REVISION', state: cur.state, revision: cur.revision };
  if (!canTransition(cur.state, r.to))
    return { applied: false, reason: 'INVALID_TRANSITION', state: cur.state, revision: cur.revision };
  const toMatch = r.to === 'IN_MATCH' && r.matchId;
  const exp = r.ttlMs ? new Date(now + r.ttlMs) : cur.expires_at;
  const [row] = await tx<{ revision: number }[]>`
    UPDATE game.activity_reservations
    SET state = ${r.to}, revision = revision + 1, updated_at = ${new Date(now)}, expires_at = ${exp},
        kind = ${toMatch ? 'MATCH' : cur.kind}, match_id = ${toMatch ? r.matchId! : cur.match_id}
    WHERE user_id = ${r.userId} AND lock_id = ${cur.lock_id} AND revision = ${cur.revision}
    RETURNING revision`;
  if (!row) return { applied: false, reason: 'REVISION', state: cur.state, revision: cur.revision };
  await event(tx, cur, cur.state, r.to, row.revision, r.reason, r.actor, r.sourceEventId);
  return { applied: true, lockId: cur.lock_id, state: r.to, revision: row.revision };
}

/** Admin ban, account deletion: end whatever the user holds (CANCELLED), with an event. */
export async function forceEndLock(tx: TxSql, userId: string, reason: string, actor: LockActor, now: number) {
  const cur = await lockedRow(tx, userId);
  if (!cur || TERMINAL_LOCK_STATES.has(cur.state)) return false;
  await tx`UPDATE game.activity_reservations SET state = 'CANCELLED', revision = revision + 1, updated_at = ${new Date(now)}
           WHERE user_id = ${userId} AND lock_id = ${cur.lock_id}`;
  await event(tx, cur, cur.state, 'CANCELLED', cur.revision + 1, reason, actor);
  return true;
}

/**
 * Settlement committed (called inside the settlement transaction): every lock still pointing at this match ends as
 * COMPLETED. Locks the players have since moved on from are not touched.
 */
export async function completeMatchLocks(tx: TxSql, matchId: string, now: number) {
  const locks = await tx<{ user_id: string; lock_id: string }[]>`
    SELECT user_id, lock_id FROM game.activity_reservations WHERE match_id = ${matchId} ORDER BY user_id FOR UPDATE`;
  let n = 0;
  for (const { user_id: userId, lock_id: lockId } of locks) {
    const r = await transitionLock(
      tx,
      { userId, lockId, refId: matchId, to: 'COMPLETED', reason: 'settlement committed', actor: 'settlement' },
      now,
    );
    if (r.applied) n++;
  }
  return n;
}

/**
 * A lobby lock whose room is closed or past its expiry protects nothing (the room can no longer be played) but would
 * block every other activity until its own TTL ran out, e.g. after the app lost its socket and never sent LEAVE.
 * Only LOBBY locks are reclaimed this way: a lock that is part of a match waits for settlement or the reaper.
 */
export async function reclaimStaleRoomLock(db: TxSql, userId: string, now: number) {
  const rows = await db<{ lock_id: string; ref_id: string; revision: number; state: LockState }[]>`
    UPDATE game.activity_reservations a SET state = 'CANCELLED', revision = a.revision + 1, updated_at = ${new Date(now)}
    FROM game.rooms r
    WHERE a.user_id = ${userId} AND a.kind = 'ROOM' AND a.state = 'LOBBY' AND r.room_id::text = a.ref_id
      AND (r.status = 'CLOSED' OR r.expires_at <= ${new Date(now)})
    RETURNING a.lock_id, a.ref_id, a.revision, 'LOBBY'::text AS state`;
  for (const r of rows)
    await event(db, { ...r, user_id: userId }, 'LOBBY', 'CANCELLED', r.revision, 'room closed or expired', 'system');
  return rows.length;
}

/**
 * Orphan reaper (cron): blocking locks past their expiry have no live owner left (the room never reported back, the
 * API was down during settlement, ...). They end as ABANDONED with an event; the row stays as a terminal record.
 */
export async function reapExpiredLocks(sql: Sql, now: number, limit = 500) {
  return sql.begin(async (tx) => {
    const rows = await tx<{ user_id: string; lock_id: string; ref_id: string; state: LockState; revision: number }[]>`
    WITH due AS (
      SELECT user_id, lock_id, state AS old_state FROM game.activity_reservations
      WHERE state NOT IN ('COMPLETED', 'CANCELLED', 'ABANDONED') AND expires_at <= ${new Date(now)}
      ORDER BY expires_at LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    UPDATE game.activity_reservations a SET state = 'ABANDONED', revision = a.revision + 1, updated_at = ${new Date(now)}
    FROM due WHERE a.user_id = due.user_id AND a.lock_id = due.lock_id
    RETURNING a.user_id, a.lock_id, a.ref_id, due.old_state AS state, a.revision`;
    for (const r of rows) await event(tx, r, r.state, 'ABANDONED', r.revision, 'expired without owner', 'reaper');
    return rows.length;
  });
}
