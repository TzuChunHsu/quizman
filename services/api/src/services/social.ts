/**
 * Friends (ADR 0033, docs/SOCIAL_SYSTEM.md): permanent friend codes, friend requests, friendships, presence, room
 * invitations and privacy settings. Blocking reuses game.blocks.
 *
 * Rules the server enforces (the app only sends intents):
 *  - A friend code is server-generated from Web Crypto randomness, unique (retry on collision), never changed or reused.
 *  - Friend actions need a linked account; guests see their own code and a link-account prompt.
 *  - A block in either direction hides the other player: lookups, requests and invitations answer NOT_FOUND, so a
 *    block is never revealed.
 *  - One open request per pair. A request to someone who already asked you accepts theirs, in one transaction under
 *    a per-pair advisory lock, so two crossing requests make exactly one friendship.
 *  - Presence is written at most once per social.presenceWriteIntervalS per player and expires after
 *    social.presenceTtlS; a player can hide it (show_presence).
 *  - Lookups and requests are rate limited per player; lookups need the exact code (no search, no enumeration).
 * Consumers of config.social: maxFriends, maxPendingOutgoing, requestExpiryDays, requestsPerDay, lookupsPerHour,
 * presenceTtlS, presenceWriteIntervalS, inviteTtlS, invitesPerHour, pageSize.
 */
import type { AnySql, TxSql } from '@ka/db';
import { ApiError, formatFriendCode, friendCodeFrom, type GameConfig, type PresenceState } from '@ka/shared';
import { newId } from '../lib/ids';
import { rateLimit } from '../lib/ratelimit';
import type { ProfileRow } from './profiles';
import { assertRegistered } from './profiles';

const DAY = 86_400_000;

/** Feature gate: the flag (kill switch included). */
export async function assertSocial(sql: AnySql, cfg: GameConfig, flag: 'friends' | 'referrals' = 'friends') {
  if (!cfg.flags[flag]) throw new ApiError('MODE_DISABLED', `${flag} is disabled`);
}

const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** The player's permanent code, created on first use. Collisions (31^8 ≈ 8.5e11 codes) retry with a new code. */
export async function ensureFriendCode(sql: AnySql, userId: string): Promise<string> {
  const [have] = await sql<{ code: string }[]>`SELECT code FROM game.friend_codes WHERE user_id = ${userId}`;
  if (have) return have.code;
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = friendCodeFrom(randomBytes);
    // ON CONFLICT DO NOTHING covers both a taken code and a concurrent first call for the same player
    const rows = await sql<{ code: string }[]>`
      INSERT INTO game.friend_codes (user_id, code) VALUES (${userId}, ${code}) ON CONFLICT DO NOTHING RETURNING code`;
    if (rows[0]) return rows[0].code;
    const [raced] = await sql<{ code: string }[]>`SELECT code FROM game.friend_codes WHERE user_id = ${userId}`;
    if (raced) return raced.code;
  }
  throw new ApiError('TEMPORARY_UNAVAILABLE', 'could not allocate a friend code; try again');
}

/** Backfill codes for registered players without one, a bounded batch per scheduler tick. */
export async function backfillFriendCodes(sql: AnySql, limit = 200): Promise<{ created: number }> {
  const rows = await sql<{ user_id: string }[]>`
    SELECT p.user_id FROM game.profiles p
    WHERE p.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM game.friend_codes f WHERE f.user_id = p.user_id)
    ORDER BY p.created_at LIMIT ${limit}`;
  for (const r of rows) await ensureFriendCode(sql, r.user_id);
  return { created: rows.length };
}

interface Settings {
  allowRequests: boolean;
  allowRoomInvites: boolean;
  showPresence: boolean;
}

export async function settingsOf(sql: AnySql, userId: string): Promise<Settings> {
  const [s] = await sql<{ allow_requests: boolean; allow_room_invites: boolean; show_presence: boolean }[]>`
    SELECT allow_requests, allow_room_invites, show_presence FROM game.social_settings WHERE user_id = ${userId}`;
  return {
    allowRequests: s?.allow_requests ?? true,
    allowRoomInvites: s?.allow_room_invites ?? true,
    showPresence: s?.show_presence ?? true,
  };
}

export async function setSettings(tx: TxSql, p: ProfileRow, patch: Partial<Settings>): Promise<Settings> {
  assertRegistered(p);
  const cur = await settingsOf(tx, p.user_id);
  const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
  await tx`INSERT INTO game.social_settings (user_id, allow_requests, allow_room_invites, show_presence)
           VALUES (${p.user_id}, ${next.allowRequests}, ${next.allowRoomInvites}, ${next.showPresence})
           ON CONFLICT (user_id) DO UPDATE SET allow_requests = EXCLUDED.allow_requests,
             allow_room_invites = EXCLUDED.allow_room_invites, show_presence = EXCLUDED.show_presence`;
  if (!next.showPresence) await tx`DELETE FROM game.presence WHERE user_id = ${p.user_id}`;
  return next;
}

const pair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);

async function blockedEitherWay(sql: AnySql, a: string, b: string): Promise<boolean> {
  const [row] = await sql`
    SELECT 1 FROM game.blocks
    WHERE (user_id = ${a} AND blocked_user_id = ${b}) OR (user_id = ${b} AND blocked_user_id = ${a}) LIMIT 1`;
  return !!row;
}

async function areFriends(sql: AnySql, a: string, b: string): Promise<boolean> {
  const [lo, hi] = pair(a, b);
  const [row] = await sql`SELECT 1 FROM game.friendships WHERE user_lo = ${lo} AND user_hi = ${hi}`;
  return !!row;
}

async function friendCount(sql: AnySql, userId: string): Promise<number> {
  const [{ n } = { n: 0 }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.friendships WHERE user_lo = ${userId} OR user_hi = ${userId}`;
  return n;
}

interface Target {
  user_id: string;
  nickname: string;
  level: number;
  is_guest: boolean;
}

/** The live profile behind a code; deleted accounts and blocks (either way) read as not found. */
async function resolveCode(sql: AnySql, viewer: string, code: string): Promise<Target> {
  const [t] = await sql<Target[]>`
    SELECT p.user_id, p.nickname, p.level, p.is_guest
    FROM game.friend_codes f JOIN game.profiles p ON p.user_id = f.user_id
    WHERE f.code = ${code} AND p.deleted_at IS NULL`;
  if (!t || (t.user_id !== viewer && (await blockedEitherWay(sql, viewer, t.user_id))))
    throw new ApiError('NOT_FOUND', 'no player has this code');
  return t;
}

/** The live profile behind a user id the caller was shown in a room or a friend list; the same rules as a code. */
async function resolvePlayer(sql: AnySql, viewer: string, userId: string): Promise<Target> {
  const [t] = await sql<Target[]>`
    SELECT user_id, nickname, level, is_guest FROM game.profiles WHERE user_id = ${userId} AND deleted_at IS NULL`;
  if (!t || (t.user_id !== viewer && (await blockedEitherWay(sql, viewer, t.user_id))))
    throw new ApiError('NOT_FOUND', 'player not found');
  return t;
}

/** Expired requests are decided lazily too, so a list never shows one the prune job has not reached yet. */
const openSince = (cfg: GameConfig, now: number) => new Date(now - cfg.social.requestExpiryDays * DAY);

export async function socialMe(sql: AnySql, cfg: GameConfig, p: ProfileRow, now: number) {
  const code = await ensureFriendCode(sql, p.user_id);
  const since = openSince(cfg, now);
  const [counts] = p.is_guest
    ? [{ friends: 0, incoming: 0, outgoing: 0 }]
    : await sql<{ friends: number; incoming: number; outgoing: number }[]>`
        SELECT (SELECT count(*)::int FROM game.friendships WHERE user_lo = ${p.user_id} OR user_hi = ${p.user_id}) AS friends,
               (SELECT count(*)::int FROM game.friend_requests
                 WHERE to_user = ${p.user_id} AND status = 'PENDING' AND created_at > ${since}) AS incoming,
               (SELECT count(*)::int FROM game.friend_requests
                 WHERE from_user = ${p.user_id} AND status = 'PENDING' AND created_at > ${since}) AS outgoing`;
  return {
    code,
    display: formatFriendCode(code),
    linked: !p.is_guest,
    settings: await settingsOf(sql, p.user_id),
    counts,
    limits: { maxFriends: cfg.social.maxFriends, maxPendingOutgoing: cfg.social.maxPendingOutgoing },
    presenceIntervalS: cfg.social.presenceWriteIntervalS,
  };
}

export type Relation = 'SELF' | 'FRIEND' | 'REQUESTED' | 'REQUESTED_YOU' | 'NONE';

/** How two players stand with each other, seen from `viewer`. */
export async function relationBetween(
  sql: AnySql,
  cfg: GameConfig,
  viewer: string,
  other: string,
  now: number,
): Promise<Relation> {
  if (viewer === other) return 'SELF';
  if (await areFriends(sql, viewer, other)) return 'FRIEND';
  const [r] = await sql<{ from_user: string }[]>`
    SELECT from_user FROM game.friend_requests
    WHERE status = 'PENDING' AND created_at > ${openSince(cfg, now)}
      AND ((from_user = ${viewer} AND to_user = ${other}) OR (from_user = ${other} AND to_user = ${viewer}))`;
  if (!r) return 'NONE';
  return r.from_user === viewer ? 'REQUESTED' : 'REQUESTED_YOU';
}

/** Exact-code preview (nickname and level only). Rate limited per player so codes cannot be enumerated. */
export async function lookup(sql: AnySql, cfg: GameConfig, p: ProfileRow, code: string, now: number) {
  await rateLimit(sql, p.user_id, 'social.lookup', cfg.social.lookupsPerHour, 3_600_000, now);
  const t = await resolveCode(sql, p.user_id, code);
  const relation = await relationBetween(sql, cfg, p.user_id, t.user_id, now);
  const theirs = await settingsOf(sql, t.user_id);
  return {
    nickname: t.nickname,
    level: t.level,
    relation,
    canRequest: relation === 'NONE' && !t.is_guest && theirs.allowRequests,
  };
}

async function lockPair(tx: TxSql, a: string, b: string) {
  const [lo, hi] = pair(a, b);
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`friend:${lo}:${hi}`}, 0))`;
}

async function makeFriends(tx: TxSql, cfg: GameConfig, a: string, b: string, now: number) {
  for (const u of [a, b])
    if ((await friendCount(tx, u)) >= cfg.social.maxFriends)
      throw new ApiError('INVALID_STATE', 'friend list is full', {
        reason: u === a ? 'YOUR_FRIEND_LIMIT' : 'THEIR_FRIEND_LIMIT',
      });
  const [lo, hi] = pair(a, b);
  await tx`INSERT INTO game.friendships (user_lo, user_hi, created_at) VALUES (${lo}, ${hi}, ${new Date(now)})
           ON CONFLICT DO NOTHING`;
}

/**
 * Send a request by friend code, or to a player met in a room by user id. Idempotent: a repeat returns the open request; a request to someone who already asked you
 * accepts theirs (one friendship, never two requests).
 */
export async function sendRequest(
  tx: TxSql,
  cfg: GameConfig,
  p: ProfileRow,
  to: { code: string } | { userId: string },
  now: number,
) {
  assertRegistered(p);
  await rateLimit(tx, p.user_id, 'social.request', cfg.social.requestsPerDay, DAY, now);
  const t = 'code' in to ? await resolveCode(tx, p.user_id, to.code) : await resolvePlayer(tx, p.user_id, to.userId);
  if (t.user_id === p.user_id) throw new ApiError('VALIDATION_FAILED', 'this is your own code', { reason: 'SELF' });
  if (t.is_guest)
    throw new ApiError('INVALID_STATE', 'this player has not linked an account', { reason: 'TARGET_GUEST' });
  await lockPair(tx, p.user_id, t.user_id);
  if (await areFriends(tx, p.user_id, t.user_id)) return { status: 'ALREADY_FRIENDS' as const, nickname: t.nickname };
  // expire a stale open request between the two first, so it cannot block a new one
  await tx`UPDATE game.friend_requests SET status = 'EXPIRED', decided_at = ${new Date(now)}
           WHERE status = 'PENDING' AND created_at <= ${openSince(cfg, now)}
             AND least(from_user, to_user) = ${pair(p.user_id, t.user_id)[0]}
             AND greatest(from_user, to_user) = ${pair(p.user_id, t.user_id)[1]}`;
  const [open] = await tx<{ request_id: string; from_user: string }[]>`
    SELECT request_id, from_user FROM game.friend_requests
    WHERE status = 'PENDING' AND least(from_user, to_user) = ${pair(p.user_id, t.user_id)[0]}
      AND greatest(from_user, to_user) = ${pair(p.user_id, t.user_id)[1]} FOR UPDATE`;
  if (open && open.from_user === p.user_id)
    return { status: 'REQUESTED' as const, requestId: open.request_id, nickname: t.nickname };
  if (open) {
    // they asked first: accepting theirs is what both players want
    await makeFriends(tx, cfg, p.user_id, t.user_id, now);
    await tx`UPDATE game.friend_requests SET status = 'ACCEPTED', decided_at = ${new Date(now)}
             WHERE request_id = ${open.request_id}`;
    return { status: 'ACCEPTED' as const, requestId: open.request_id, nickname: t.nickname };
  }
  const theirs = await settingsOf(tx, t.user_id);
  if (!theirs.allowRequests)
    throw new ApiError('FORBIDDEN', 'this player is not accepting friend requests', { reason: 'REQUESTS_CLOSED' });
  const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.friend_requests
    WHERE from_user = ${p.user_id} AND status = 'PENDING' AND created_at > ${openSince(cfg, now)}`;
  if (n >= cfg.social.maxPendingOutgoing)
    throw new ApiError('INVALID_STATE', 'too many unanswered requests', { reason: 'PENDING_LIMIT' });
  if ((await friendCount(tx, p.user_id)) >= cfg.social.maxFriends)
    throw new ApiError('INVALID_STATE', 'friend list is full', { reason: 'YOUR_FRIEND_LIMIT' });
  const requestId = newId();
  await tx`INSERT INTO game.friend_requests (request_id, from_user, to_user, created_at)
           VALUES (${requestId}, ${p.user_id}, ${t.user_id}, ${new Date(now)})`;
  return { status: 'REQUESTED' as const, requestId, nickname: t.nickname };
}

/** Accept or reject a request sent to you, or cancel one you sent. Repeating a decision returns the same result. */
export async function decideRequest(
  tx: TxSql,
  cfg: GameConfig,
  p: ProfileRow,
  requestId: string,
  action: 'accept' | 'reject' | 'cancel',
  now: number,
) {
  assertRegistered(p);
  const [peek] = await tx<{ from_user: string; to_user: string }[]>`
    SELECT from_user, to_user FROM game.friend_requests WHERE request_id = ${requestId}`;
  const mine = peek && (action === 'cancel' ? peek.from_user === p.user_id : peek.to_user === p.user_id);
  if (!peek || !mine) throw new ApiError('NOT_FOUND', 'request not found');
  await lockPair(tx, peek.from_user, peek.to_user);
  const [r] = await tx<{ status: string; created_at: Date }[]>`
    SELECT status, created_at FROM game.friend_requests WHERE request_id = ${requestId} FOR UPDATE`;
  const want = action === 'accept' ? 'ACCEPTED' : action === 'reject' ? 'REJECTED' : 'CANCELLED';
  if (r!.status === want) return { status: want };
  if (r!.status !== 'PENDING') throw new ApiError('INVALID_STATE', `request is ${r!.status.toLowerCase()}`);
  if (r!.created_at.getTime() <= openSince(cfg, now).getTime()) {
    await tx`UPDATE game.friend_requests SET status = 'EXPIRED', decided_at = ${new Date(now)} WHERE request_id = ${requestId}`;
    throw new ApiError('EXPIRED', 'request expired');
  }
  if (action === 'accept') {
    if (await blockedEitherWay(tx, peek.from_user, peek.to_user)) throw new ApiError('NOT_FOUND', 'request not found');
    await makeFriends(tx, cfg, peek.from_user, peek.to_user, now);
  }
  await tx`UPDATE game.friend_requests SET status = ${want}, decided_at = ${new Date(now)} WHERE request_id = ${requestId}`;
  return { status: want };
}

export async function removeFriend(tx: TxSql, p: ProfileRow, friendId: string) {
  assertRegistered(p);
  const [lo, hi] = pair(p.user_id, friendId);
  const res = await tx`DELETE FROM game.friendships WHERE user_lo = ${lo} AND user_hi = ${hi}`;
  return { removed: res.count > 0 };
}

/** Blocking ends a friendship and any open request between the two (game.blocks itself is unchanged). */
export async function onBlocked(tx: TxSql, userId: string, blockedId: string, now: number) {
  const [lo, hi] = pair(userId, blockedId);
  await tx`DELETE FROM game.friendships WHERE user_lo = ${lo} AND user_hi = ${hi}`;
  await tx`UPDATE game.friend_requests SET status = 'CANCELLED', decided_at = ${new Date(now)}
           WHERE status = 'PENDING' AND least(from_user, to_user) = ${lo} AND greatest(from_user, to_user) = ${hi}`;
  await tx`DELETE FROM game.friend_invitations
           WHERE (from_user = ${userId} AND to_user = ${blockedId}) OR (from_user = ${blockedId} AND to_user = ${userId})`;
}

export function presenceState(
  row: { state: string | null; seen_at: Date | null; show_presence: boolean | null },
  cfg: GameConfig,
  now: number,
): PresenceState {
  if (row.show_presence === false || !row.seen_at || !row.state) return 'OFFLINE';
  if (now - row.seen_at.getTime() > cfg.social.presenceTtlS * 1000) return 'OFFLINE';
  return row.state === 'IN_GAME' ? 'IN_GAME' : 'ONLINE';
}

/** How long the app stays silent when nobody would see its player and nobody could invite them (soon). */
export const PRESENCE_QUIET_S = 600;

export interface RoomInvite {
  invitationId: string;
  roomCode: string;
  from: string;
  expiresAt: string;
  /** the game of the room (settings.mode); null for a room of an older app */
  mode: string | null;
}

/**
 * Record that the player is here, and hand over the room invitations that wait for them: the app asks nothing else to
 * show an invitation. Writes only when the stored row is older than presenceWriteIntervalS or the state changed, so a
 * chatty client costs no extra writes.
 */
export async function touchPresence(
  sql: AnySql,
  cfg: GameConfig,
  p: ProfileRow,
  state: 'ONLINE' | 'IN_GAME',
  now: number,
) {
  if (p.is_guest) return { written: false };
  const cutoff = new Date(now - cfg.social.presenceWriteIntervalS * 1000);
  // nobody looks at the presence of a player without friends, or of one who hides it: nothing is stored
  const [r] = await sql<{ seen: boolean; waits: boolean; written: boolean; invites: RoomInvite[] | null }[]>`
    WITH friend AS (
      SELECT EXISTS (SELECT 1 FROM game.friendships WHERE user_lo = ${p.user_id})
          OR EXISTS (SELECT 1 FROM game.friendships WHERE user_hi = ${p.user_id}) AS any,
             EXISTS (SELECT 1 FROM game.friend_requests WHERE from_user = ${p.user_id} AND status = 'PENDING') AS soon
    ), me AS (
      SELECT f.any AND coalesce(s.show_presence, true) AS seen,
             (f.any OR f.soon) AND coalesce(s.allow_room_invites, true) AS waits
      FROM friend f LEFT JOIN game.social_settings s ON s.user_id = ${p.user_id}
    ), up AS (
      INSERT INTO game.presence (user_id, state, seen_at)
      SELECT ${p.user_id}::uuid, ${state}, ${new Date(now)}::timestamptz FROM me WHERE seen
      ON CONFLICT (user_id) DO UPDATE SET state = EXCLUDED.state, seen_at = EXCLUDED.seen_at
      WHERE game.presence.seen_at < ${cutoff} OR game.presence.state <> EXCLUDED.state
      RETURNING 1)
    SELECT seen, waits, EXISTS (SELECT 1 FROM up) AS written,
           CASE WHEN waits THEN (
             SELECT json_agg(x) FROM (
               SELECT i.invitation_id AS "invitationId", i.room_code AS "roomCode", pr.nickname AS "from",
                      i.expires_at AS "expiresAt", r.settings->>'mode' AS mode
               FROM game.friend_invitations i
               JOIN game.profiles pr ON pr.user_id = i.from_user AND pr.deleted_at IS NULL
               JOIN game.rooms r ON r.room_id = i.room_id AND r.status = 'OPEN'
               WHERE i.to_user = ${p.user_id} AND i.status = 'SENT' AND i.expires_at > ${new Date(now)}
               ORDER BY i.created_at DESC LIMIT 3) x) END AS invites
    FROM me`;
  return {
    written: !!r?.written,
    nextInS: r?.seen || r?.waits ? cfg.social.presenceWriteIntervalS : PRESENCE_QUIET_S,
    invites: (r?.invites ?? []).map((i) => ({ ...i, expiresAt: new Date(i.expiresAt).toISOString() })),
  };
}

const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
function decodeCursor(c: string | null): { at: Date; id: string } | null {
  if (!c) return null;
  const [at, id] = Buffer.from(c, 'base64url').toString('utf8').split('|');
  const d = new Date(at ?? '');
  if (Number.isNaN(d.getTime()) || !/^[0-9a-f-]{36}$/.test(id ?? ''))
    throw new ApiError('VALIDATION_FAILED', 'invalid cursor');
  return { at: d, id: id! };
}

export async function listFriends(sql: AnySql, cfg: GameConfig, p: ProfileRow, cursor: string | null, now: number) {
  assertRegistered(p);
  const after = decodeCursor(cursor);
  const limit = cfg.social.pageSize;
  const rows = await sql<
    {
      user_id: string;
      nickname: string;
      level: number;
      badges: { id: string; title: string; category: string; rarity: string }[];
      since: Date;
      state: string | null;
      seen_at: Date | null;
      show_presence: boolean | null;
      allow_room_invites: boolean | null;
    }[]
  >`
    SELECT f.other AS user_id, pr.nickname, pr.level, f.created_at AS since, ps.state, ps.seen_at,
           ss.show_presence, ss.allow_room_invites,
 COALESCE((SELECT json_agg(json_build_object('id',a.award_id,'title',a.definition_snapshot->>'title','category',a.definition_snapshot->>'category','rarity',a.definition_snapshot->>'rarity') ORDER BY array_position(pr.showcase,a.award_id))
 FROM game.player_awards a WHERE a.user_id=f.other AND a.award_id=ANY(pr.showcase) AND a.kind='ACHIEVEMENT' AND a.definition_snapshot IS NOT NULL),'[]'::json) AS badges
    FROM (SELECT CASE WHEN user_lo = ${p.user_id} THEN user_hi ELSE user_lo END AS other, created_at
          FROM game.friendships WHERE user_lo = ${p.user_id} OR user_hi = ${p.user_id}) f
    JOIN game.profiles pr ON pr.user_id = f.other AND pr.deleted_at IS NULL
    LEFT JOIN game.presence ps ON ps.user_id = f.other
    LEFT JOIN game.social_settings ss ON ss.user_id = f.other
    WHERE ${after ? sql`(f.created_at, f.other) < (${after.at}, ${after.id}::uuid)` : sql`true`}
    ORDER BY f.created_at DESC, f.other DESC
    LIMIT ${limit + 1}`;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    friends: page.map((r) => ({
      userId: r.user_id,
      nickname: r.nickname,
      level: r.level,
      badges: r.badges,
      since: r.since.toISOString(),
      presence: presenceState(r, cfg, now),
      acceptsInvites: r.allow_room_invites !== false,
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.since, last.user_id) : null,
  };
}

export async function listRequests(sql: AnySql, cfg: GameConfig, p: ProfileRow, now: number) {
  assertRegistered(p);
  const since = openSince(cfg, now);
  const rows = await sql<
    { request_id: string; from_user: string; to_user: string; created_at: Date; nickname: string; level: number }[]
  >`
    SELECT r.request_id, r.from_user, r.to_user, r.created_at, o.nickname, o.level
    FROM game.friend_requests r
    JOIN game.profiles o ON o.user_id = CASE WHEN r.from_user = ${p.user_id} THEN r.to_user ELSE r.from_user END
    WHERE r.status = 'PENDING' AND r.created_at > ${since} AND o.deleted_at IS NULL
      AND (r.from_user = ${p.user_id} OR r.to_user = ${p.user_id})
    ORDER BY r.created_at DESC LIMIT ${cfg.social.pageSize * 2}`;
  const dto = (r: (typeof rows)[number]) => ({
    requestId: r.request_id,
    nickname: r.nickname,
    level: r.level,
    sentAt: r.created_at.toISOString(),
    expiresAt: new Date(r.created_at.getTime() + cfg.social.requestExpiryDays * DAY).toISOString(),
  });
  return {
    incoming: rows.filter((r) => r.to_user === p.user_id).map(dto),
    outgoing: rows.filter((r) => r.from_user === p.user_id).map(dto),
  };
}

export async function listBlocks(sql: AnySql, cfg: GameConfig, p: ProfileRow) {
  const rows = await sql<{ blocked_user_id: string; nickname: string; created_at: Date }[]>`
    SELECT b.blocked_user_id, CASE WHEN pr.user_id IS NOT NULL AND pr.deleted_at IS NULL THEN pr.nickname ELSE '已刪除玩家' END AS nickname,
           b.created_at
    FROM game.blocks b LEFT JOIN game.profiles pr ON pr.user_id = b.blocked_user_id
    WHERE b.user_id = ${p.user_id} ORDER BY b.created_at DESC LIMIT ${cfg.social.pageSize * 4}`;
  return {
    blocked: rows.map((r) => ({ userId: r.blocked_user_id, nickname: r.nickname, since: r.created_at.toISOString() })),
  };
}

/**
 * Invite a friend to the room you host. The invitation carries the room code only (joining still goes through the
 * normal room join with its block, capacity and entry checks) and expires after social.inviteTtlS.
 */
export async function inviteToRoom(
  tx: TxSql,
  cfg: GameConfig,
  p: ProfileRow,
  friendId: string,
  roomCode: string,
  now: number,
) {
  assertRegistered(p);
  await rateLimit(tx, p.user_id, 'social.invite', cfg.social.invitesPerHour, 3_600_000, now);
  if (!(await areFriends(tx, p.user_id, friendId)) || (await blockedEitherWay(tx, p.user_id, friendId)))
    throw new ApiError('NOT_FOUND', 'friend not found');
  const theirs = await settingsOf(tx, friendId);
  if (!theirs.allowRoomInvites)
    throw new ApiError('FORBIDDEN', 'this friend is not accepting room invitations', { reason: 'INVITES_CLOSED' });
  const [room] = await tx<{ room_id: string; expires_at: Date }[]>`
    SELECT room_id, expires_at FROM game.rooms
    WHERE code = ${roomCode} AND status = 'OPEN' AND host_user_id = ${p.user_id}`;
  if (!room || room.expires_at.getTime() <= now) throw new ApiError('ROOM_NOT_FOUND', 'room not found or expired');
  const expires = new Date(Math.min(now + cfg.social.inviteTtlS * 1000, room.expires_at.getTime()));
  const [row] = await tx<{ invitation_id: string; expires_at: Date }[]>`
    INSERT INTO game.friend_invitations (invitation_id, from_user, to_user, room_id, room_code, created_at, expires_at)
    VALUES (${newId()}, ${p.user_id}, ${friendId}, ${room.room_id}, ${roomCode}, ${new Date(now)}, ${expires})
    ON CONFLICT (from_user, to_user, room_id) DO UPDATE SET expires_at = EXCLUDED.expires_at, status = 'SENT'
    RETURNING invitation_id, expires_at`;
  return { invitationId: row!.invitation_id, expiresAt: row!.expires_at.toISOString() };
}

export async function listInvitations(sql: AnySql, p: ProfileRow, now: number) {
  if (p.is_guest) return { invitations: [] };
  const rows = await sql<{ invitation_id: string; room_code: string; expires_at: Date; nickname: string }[]>`
    SELECT i.invitation_id, i.room_code, i.expires_at, pr.nickname
    FROM game.friend_invitations i JOIN game.profiles pr ON pr.user_id = i.from_user AND pr.deleted_at IS NULL
    JOIN game.rooms r ON r.room_id = i.room_id AND r.status = 'OPEN'
    WHERE i.to_user = ${p.user_id} AND i.status = 'SENT' AND i.expires_at > ${new Date(now)}
    ORDER BY i.created_at DESC LIMIT 20`;
  return {
    invitations: rows.map((r) => ({
      invitationId: r.invitation_id,
      roomCode: r.room_code,
      from: r.nickname,
      expiresAt: r.expires_at.toISOString(),
    })),
  };
}

export async function answerInvitation(tx: TxSql, p: ProfileRow, invitationId: string, accept: boolean, now: number) {
  const [i] = await tx<{ room_code: string; expires_at: Date; status: string }[]>`
    SELECT room_code, expires_at, status FROM game.friend_invitations
    WHERE invitation_id = ${invitationId} AND to_user = ${p.user_id} FOR UPDATE`;
  if (!i) throw new ApiError('NOT_FOUND', 'invitation not found');
  if (i.expires_at.getTime() <= now) throw new ApiError('EXPIRED', 'invitation expired');
  await tx`UPDATE game.friend_invitations SET status = ${accept ? 'ACCEPTED' : 'DECLINED'}
           WHERE invitation_id = ${invitationId}`;
  // the app joins with the room code through the normal room join
  return accept ? { roomCode: i.room_code } : { declined: true };
}

/** Retention: decided requests after 30 days, expired requests marked, invitations a day after they expire. */
export async function pruneSocial(sql: AnySql, cfg: GameConfig, now: number) {
  const expired = await sql`
    UPDATE game.friend_requests SET status = 'EXPIRED', decided_at = ${new Date(now)}
    WHERE status = 'PENDING' AND created_at <= ${openSince(cfg, now)}`;
  const decided = await sql`
    DELETE FROM game.friend_requests WHERE status <> 'PENDING' AND decided_at < ${new Date(now - 30 * DAY)}`;
  const invitations = await sql`DELETE FROM game.friend_invitations WHERE expires_at < ${new Date(now - DAY)}`;
  const presence = await sql`DELETE FROM game.presence WHERE seen_at < ${new Date(now - DAY)}`;
  return {
    expired: expired.count,
    decided: decided.count,
    invitations: invitations.count,
    presence: presence.count,
  };
}

/** Account deletion: personal social rows go; the friend code row stays (codes are never reused). */
export async function eraseSocial(tx: TxSql, userId: string) {
  await tx`DELETE FROM game.friendships WHERE user_lo = ${userId} OR user_hi = ${userId}`;
  await tx`UPDATE game.friend_requests SET status = 'CANCELLED', decided_at = now()
           WHERE status = 'PENDING' AND (from_user = ${userId} OR to_user = ${userId})`;
  await tx`DELETE FROM game.friend_invitations WHERE from_user = ${userId} OR to_user = ${userId}`;
  await tx`DELETE FROM game.presence WHERE user_id = ${userId}`;
  await tx`DELETE FROM game.social_settings WHERE user_id = ${userId}`;
  await tx`UPDATE game.referral_bindings SET status = 'VOID'
           WHERE (invitee_id = ${userId} OR inviter_id = ${userId}) AND status IN ('PENDING', 'REVIEW')`;
  await tx`DELETE FROM game.referral_progress WHERE invitee_id = ${userId}`;
}
