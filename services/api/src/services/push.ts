/**
 * Push notifications (ADR 0049, docs/PUSH_NOTIFICATIONS.md). The CMS saves the switches and texts; the scheduled tick
 * picks who gets what. Only the tick sends (it holds the scheduler lease), so the daily limit needs no locks.
 *
 * A send is claimed by inserting its row first. If the tick dies between the claim and the answer, that player simply
 * misses one notification; nobody ever gets it twice.
 */
import type { AnySql, Sql, TxSql } from '@ka/db';
import {
  ApiError,
  dayKey,
  isQuiet,
  nextPush,
  PUSH_SETTING,
  pushDue,
  pushText,
  type PushKind,
  type PushRule,
  type PushSettings,
} from '@ka/shared';
import { PUSH_BATCH, PushRefused, RECEIPT_BATCH, type PushMessage, type PushSender } from './expo-push';
import { pushPresent } from './schema-caps';

const DAY = 86_400_000;
const MINUTE = 60_000;
/** Phones kept per player; a sixth one replaces the one not seen for longest. */
export const MAX_DEVICES = 5;
/** A phone that has not opened the app for this long is forgotten. */
export const DEVICE_DAYS = 180;
export const SEND_DAYS = 14;
/** Players claimed per statement. */
export const CLAIM = 500;
/** An invitation is worth a notification only while it is new. */
const INVITE_FRESH_MS = 5 * MINUTE;
const RECEIPT_AFTER_MS = 15 * MINUTE;
const RECEIPT_ROWS = 500;

const SAMPLE = { friend: '阿柯', days: 3 };

interface SettingsRow {
  enabled: boolean;
  daily_cap: number;
  invites_capped: boolean;
  quiet_from: number;
  quiet_to: number;
}
interface RuleRow {
  push_id: string;
  kind: PushKind;
  enabled: boolean;
  title: string;
  body: string;
  screen: string | null;
  audience: PushRule['audience'];
  platform: PushRule['platform'];
  idle_min: number;
  idle_max: number | null;
  send_minute: number | null;
  weekdays: number[];
  days_before: number[];
  send_at: Date | null;
  starts_at: Date | null;
  ends_at: Date | null;
  priority: number;
}
type Season = { id: string; endsAt: number } | null;

const settingsOf = (r: SettingsRow): PushSettings => ({
  enabled: r.enabled,
  dailyCap: r.daily_cap,
  invitesCapped: r.invites_capped,
  quietFrom: r.quiet_from,
  quietTo: r.quiet_to,
});
const schedule = (r: RuleRow) => ({
  kind: r.kind,
  sendMinute: r.send_minute,
  weekdays: r.weekdays,
  daysBefore: r.days_before,
  sendAt: r.send_at?.toISOString() ?? null,
  startsAt: r.starts_at?.toISOString() ?? null,
  endsAt: r.ends_at?.toISOString() ?? null,
});

async function readSettings(sql: AnySql): Promise<PushSettings> {
  const [r] = await sql<SettingsRow[]>`
    SELECT enabled, daily_cap, invites_capped, quiet_from, quiet_to FROM game.push_settings`;
  return r ? settingsOf(r) : { enabled: false, dailyCap: 1, invitesCapped: true, quietFrom: 1320, quietTo: 540 };
}
async function activeSeason(sql: AnySql, now: number): Promise<Season> {
  const [s] = await sql<{ season_id: string; ends_at: Date }[]>`
    SELECT season_id::text, ends_at FROM game.seasons WHERE status = 'ACTIVE' AND ends_at > ${new Date(now)}`;
  return s ? { id: s.season_id, endsAt: s.ends_at.getTime() } : null;
}

// ------------------------------------------------------------------ the player's side

/** Whether the app should offer notifications at all. Remembered for a minute per isolate: every start asks. */
let offered: { at: number; on: boolean } | null = null;
export async function pushOffered(sql: AnySql, now: number): Promise<boolean> {
  if (offered && Math.abs(now - offered.at) < MINUTE) return offered.on;
  const on = (await pushPresent(sql)) && (await readSettings(sql)).enabled;
  offered = { at: now, on };
  return on;
}
export const forgetPushOffered = () => {
  offered = null;
};

/** The app reports its phone once per start. A phone that changes hands moves to the new player. */
export async function saveDevice(
  tx: TxSql,
  userId: string,
  device: { token: string; platform: 'android' | 'ios' },
  now: number,
) {
  if (!(await pushPresent(tx))) throw new ApiError('FEATURE_UNAVAILABLE', 'notifications are not available yet');
  await tx`
    INSERT INTO game.push_devices (token, user_id, platform, created_at, last_seen_at)
    VALUES (${device.token}, ${userId}, ${device.platform}, ${new Date(now)}, ${new Date(now)})
    ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform,
      last_seen_at = EXCLUDED.last_seen_at`;
  await tx`
    DELETE FROM game.push_devices WHERE token IN (
      SELECT token FROM game.push_devices WHERE user_id = ${userId}
      ORDER BY last_seen_at DESC, token OFFSET ${MAX_DEVICES})`;
}

export async function dropDevice(sql: AnySql, userId: string, token: string) {
  if (await pushPresent(sql)) await sql`DELETE FROM game.push_devices WHERE token = ${token} AND user_id = ${userId}`;
}

/** Counted once per notification, and only for the player who got it. */
export async function markOpened(tx: TxSql, userId: string, sendId: string, now: number) {
  if (!(await pushPresent(tx))) return;
  const [row] = await tx<{ push_id: string }[]>`
    UPDATE game.push_sends SET opened_at = ${new Date(now)}
    WHERE send_id = ${sendId}::uuid AND user_id = ${userId} AND opened_at IS NULL RETURNING push_id::text`;
  if (row) await tx`UPDATE game.push_rules SET opened = opened + 1 WHERE push_id = ${row.push_id}::uuid`;
}

export async function erasePush(tx: TxSql, userId: string) {
  if (!(await pushPresent(tx))) return;
  await tx`DELETE FROM game.push_devices WHERE user_id = ${userId}`;
  await tx`DELETE FROM game.push_sends WHERE user_id = ${userId}`;
}

// ------------------------------------------------------------------ the CMS side

async function owner(tx: AnySql, staffId: string) {
  const [s] = await tx`SELECT 1 FROM ops.staff WHERE user_id = ${staffId}::uuid AND active AND role = 'OWNER'`;
  if (!s) throw new ApiError('FORBIDDEN', 'only the Owner manages notifications');
}
async function needPush(sql: AnySql) {
  if (!(await pushPresent(sql))) throw new ApiError('FEATURE_UNAVAILABLE', 'migration 0074 has not been applied');
}
const audit = (tx: TxSql, staffId: string, action: string, target: string, detail: unknown) => tx`
  INSERT INTO ops.audit_log (actor, actor_role, action, target, detail)
  VALUES (${staffId}, 'OWNER', ${action}, ${target}, ${tx.json(detail as never)})`;

export async function savePushSettings(sql: Sql, s: PushSettings, staffId: string) {
  await needPush(sql);
  await sql.begin(async (tx) => {
    await owner(tx, staffId);
    const values = {
      enabled: s.enabled,
      daily_cap: s.dailyCap,
      invites_capped: s.invitesCapped,
      quiet_from: s.quietFrom,
      quiet_to: s.quietTo,
      updated_by: staffId,
      updated_at: new Date(),
    };
    await tx`
      INSERT INTO game.push_settings ${tx({ id: true, ...values })}
      ON CONFLICT (id) DO UPDATE SET ${tx(values)}`;
    await audit(tx, staffId, 'push_settings_save', 'push', s);
  });
  forgetPushOffered();
}

export async function savePushRule(sql: Sql, r: PushRule, staffId: string, now: number) {
  await needPush(sql);
  return sql.begin(async (tx) => {
    await owner(tx, staffId);
    const settings = await readSettings(tx);
    // the clock would hold it back without a word, so it is refused while the Owner is looking at it
    const at =
      r.kind === 'CUSTOM'
        ? Date.parse(r.sendAt!)
        : r.sendMinute === null
          ? null
          : r.sendMinute * MINUTE - 8 * 3_600_000 + DAY;
    if (r.enabled && at !== null && isQuiet(at, settings))
      throw new ApiError('VALIDATION_FAILED', 'inside the quiet hours', { reason: 'QUIET_HOURS' });
    const values = {
      kind: r.kind,
      enabled: r.enabled,
      title: r.title,
      body: r.body,
      screen: r.screen,
      audience: r.audience,
      platform: r.platform,
      idle_min: r.idleMin,
      idle_max: r.idleMax,
      send_minute: r.kind === 'DAILY' || r.kind === 'SEASON_END' ? r.sendMinute : null,
      weekdays: r.weekdays,
      days_before: r.kind === 'SEASON_END' ? r.daysBefore : [],
      send_at: r.kind === 'CUSTOM' ? r.sendAt : null,
      starts_at: r.startsAt,
      ends_at: r.endsAt,
      priority: r.priority,
      updated_by: staffId,
      updated_at: new Date(now),
    };
    await tx`
      INSERT INTO game.push_rules ${tx({ push_id: r.pushId, ...values })}
      ON CONFLICT (push_id) DO UPDATE SET ${tx(values)}`;
    await audit(tx, staffId, 'push_rule_save', r.pushId, { kind: r.kind, enabled: r.enabled, title: r.title });
    return { nextAt: r.enabled ? iso(nextPush(r, now, await activeSeason(tx, now))) : null };
  });
}

export async function deletePushRule(sql: Sql, pushId: string, staffId: string) {
  await needPush(sql);
  await sql.begin(async (tx) => {
    await owner(tx, staffId);
    const gone = await tx`DELETE FROM game.push_rules WHERE push_id = ${pushId}::uuid`;
    if (gone.count) await audit(tx, staffId, 'push_rule_delete', pushId, {});
  });
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** Sends one text to one player's phones now, whatever the switches, the limit and the quiet hours say. */
export async function testPush(
  sql: Sql,
  sender: PushSender,
  req: { pushId: string; friendCode: string; staffId: string },
): Promise<{ outcome: 'SENT' | 'NO_PLAYER' | 'NO_DEVICE' | 'FAILED'; error?: string; phones?: number }> {
  await needPush(sql);
  await owner(sql, req.staffId);
  const [rule] = await sql<RuleRow[]>`SELECT * FROM game.push_rules WHERE push_id = ${req.pushId}::uuid`;
  if (!rule) throw new ApiError('NOT_FOUND', 'save the notification first');
  const [player] = await sql<{ user_id: string; nickname: string }[]>`
    SELECT p.user_id::text, p.nickname FROM game.friend_codes f JOIN game.profiles p USING (user_id)
    WHERE f.code = ${req.friendCode} AND p.deleted_at IS NULL`;
  if (!player) return { outcome: 'NO_PLAYER' };
  const devices = await sql<{ token: string }[]>`
    SELECT token FROM game.push_devices WHERE user_id = ${player.user_id}::uuid`;
  if (!devices.length) return { outcome: 'NO_DEVICE' };
  const words = { ...SAMPLE, name: player.nickname };
  try {
    const tickets = await sender.send(devices.map((d) => message(rule, d.token, words, { test: '1' }, 600)));
    await sql.begin((tx) => audit(tx, req.staffId, 'push_test', req.pushId, { phones: devices.length }));
    const ok = tickets.filter((t) => 'id' in t).length;
    const failed = tickets.find((t) => 'error' in t);
    return ok
      ? { outcome: 'SENT', phones: ok }
      : { outcome: 'FAILED', error: failed && 'error' in failed ? failed.error : 'UNKNOWN' };
  } catch (e) {
    return { outcome: 'FAILED', error: e instanceof PushRefused ? e.message : 'TIMEOUT' };
  }
}

/** Everything the CMS shows: today's totals, and per notification its numbers, reach and next time. No player data. */
export async function pushReport(sql: Sql, now: number) {
  await needPush(sql);
  const [settings, season] = [await readSettings(sql), await activeSeason(sql, now)];
  const rules = await sql<(RuleRow & { sent: string; opened: string; failed: string; last_sent_at: Date | null })[]>`
    SELECT * FROM game.push_rules ORDER BY created_at LIMIT 200`;
  const [n] = await sql<{ players: number; phones: number; ios: number; today: number; opened: number }[]>`
    SELECT (SELECT count(DISTINCT user_id)::int FROM game.push_devices) AS players,
      (SELECT count(*)::int FROM game.push_devices) AS phones,
      (SELECT count(*)::int FROM game.push_devices WHERE platform = 'ios') AS ios,
      (SELECT count(*)::int FROM game.push_sends WHERE day = ${dayKey(now)} AND state <> 'FAILED') AS today,
      (SELECT count(*)::int FROM game.push_sends WHERE day = ${dayKey(now)} AND opened_at IS NOT NULL) AS opened`;
  const out = [];
  for (const r of rules) {
    const [reach] =
      r.kind === 'FRIEND_INVITE'
        ? [{ n: null }]
        : await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM (${candidates(sql, r, now)}) c`;
    out.push({
      pushId: r.push_id,
      sent: Number(r.sent),
      opened: Number(r.opened),
      failed: Number(r.failed),
      lastSentAt: r.last_sent_at?.toISOString() ?? null,
      nextAt: r.enabled && settings.enabled ? iso(nextPush(schedule(r), now, season)) : null,
      reach: reach!.n,
    });
  }
  return { settings, totals: n!, rules: out };
}

// ------------------------------------------------------------------ sending

/** Players a scheduled notification is meant for, before the daily limit: phone, own switch, audience and idle days. */
function candidates(sql: AnySql, r: RuleRow, now: number) {
  const today = dayKey(now);
  return sql`
    SELECT p.user_id, p.nickname FROM (
      SELECT user_id, max(last_seen_at) AS seen, bool_or(${r.platform}::text IS NULL OR platform = ${r.platform}) AS fits
      FROM game.push_devices GROUP BY user_id) d
    JOIN game.profiles p USING (user_id)
    WHERE d.fits AND p.deleted_at IS NULL AND (p.banned_until IS NULL OR p.banned_until <= ${new Date(now)})
      AND COALESCE(p.settings->>${PUSH_SETTING[r.kind]}, 'true') <> 'false'
      AND (${r.audience} = 'ALL' OR p.is_guest = (${r.audience} = 'GUESTS'))
      AND ${today}::date - (d.seen AT TIME ZONE 'Asia/Taipei')::date >= ${r.idle_min}
      AND (${r.idle_max}::int IS NULL OR ${today}::date - (d.seen AT TIME ZONE 'Asia/Taipei')::date <= ${r.idle_max})
      ${
        r.kind === 'SEASON_END'
          ? sql`AND EXISTS (SELECT 1 FROM game.ratings g JOIN game.seasons s USING (season_id)
                            WHERE s.status = 'ACTIVE' AND g.user_id = p.user_id AND g.games > 0)`
          : sql``
      }`;
}

/** SQL: this player has had the day's share already. A send that failed does not use it up. */
const underCap = (sql: AnySql, cap: number, today: string) => sql`
  (SELECT count(*) FROM game.push_sends x
   WHERE x.user_id = c.user_id AND x.day = ${today}::date AND x.state <> 'FAILED') < ${cap}`;

interface Claimed {
  send_id: string;
  user_id: string;
  nickname: string;
  friend?: string;
  room_code?: string;
}

/** Claims the next players for one occasion. Rows of `c` name the player; a player is claimed once per occasion. */
async function claimScheduled(sql: Sql, r: RuleRow, period: string, s: PushSettings, now: number) {
  const today = dayKey(now);
  return sql<Claimed[]>`
    WITH c AS (${candidates(sql, r, now)}), pick AS (
      SELECT c.* FROM c
      WHERE NOT EXISTS (SELECT 1 FROM game.push_sends o
                        WHERE o.push_id = ${r.push_id}::uuid AND o.period = ${period} AND o.user_id = c.user_id)
        AND ${underCap(sql, s.dailyCap, today)}
      ORDER BY c.user_id LIMIT ${CLAIM}
    ), put AS (
      INSERT INTO game.push_sends (send_id, push_id, user_id, period, day, created_at)
      SELECT gen_random_uuid(), ${r.push_id}::uuid, user_id, ${period}, ${today}::date, ${new Date(now)} FROM pick
      ON CONFLICT DO NOTHING RETURNING send_id, user_id)
    SELECT put.send_id::text, put.user_id::text, pick.nickname FROM put JOIN pick USING (user_id)`;
}

/** New invitations whose receiver does not have the app open (an open app shows the card itself). */
async function claimInvites(sql: Sql, r: RuleRow, s: PushSettings, now: number) {
  const today = dayKey(now);
  return sql<Claimed[]>`
    WITH c AS (
      SELECT DISTINCT ON (i.to_user) i.to_user AS user_id, i.invitation_id, i.room_code, f.nickname AS friend, p.nickname
      FROM game.friend_invitations i
      JOIN game.profiles p ON p.user_id = i.to_user AND p.deleted_at IS NULL
      JOIN game.profiles f ON f.user_id = i.from_user AND f.deleted_at IS NULL
      LEFT JOIN game.presence o ON o.user_id = i.to_user
      WHERE i.status = 'SENT' AND i.created_at > ${new Date(now - INVITE_FRESH_MS)}
        AND i.expires_at > ${new Date(now + MINUTE)}
        AND (o.seen_at IS NULL OR o.seen_at < ${new Date(now - 3 * MINUTE)})
        AND (p.banned_until IS NULL OR p.banned_until <= ${new Date(now)})
        AND COALESCE(p.settings->>${PUSH_SETTING.FRIEND_INVITE}, 'true') <> 'false'
        AND EXISTS (SELECT 1 FROM game.push_devices d WHERE d.user_id = i.to_user
                    AND (${r.platform}::text IS NULL OR d.platform = ${r.platform}))
        AND NOT EXISTS (SELECT 1 FROM game.push_sends x
                        WHERE x.push_id = ${r.push_id}::uuid AND x.period = i.invitation_id::text AND x.user_id = i.to_user)
      ORDER BY i.to_user, i.created_at DESC
    ), pick AS (
      SELECT c.* FROM c WHERE ${s.invitesCapped ? underCap(sql, s.dailyCap, today) : sql`true`} LIMIT ${CLAIM}
    ), put AS (
      INSERT INTO game.push_sends (send_id, push_id, user_id, period, day, created_at)
      SELECT gen_random_uuid(), ${r.push_id}::uuid, user_id, invitation_id::text, ${today}::date, ${new Date(now)} FROM pick
      ON CONFLICT DO NOTHING RETURNING send_id, user_id)
    SELECT put.send_id::text, put.user_id::text, pick.nickname, pick.friend, pick.room_code
    FROM put JOIN pick USING (user_id)`;
}

function message(
  r: Pick<RuleRow, 'title' | 'body' | 'screen'>,
  to: string,
  words: Record<string, string | number | undefined>,
  data: Record<string, string>,
  ttl: number,
): PushMessage {
  return {
    to,
    title: pushText(r.title, words),
    body: pushText(r.body, words),
    ttl,
    data: { ...(r.screen ? { screen: r.screen } : {}), ...data },
  };
}

/** Sends to the claimed players. Returns false when the service refused, so the caller leaves the rest for later. */
async function deliver(
  sql: Sql,
  sender: PushSender,
  r: RuleRow,
  claimed: Claimed[],
  days: number | undefined,
  now: number,
) {
  const devices = await sql<{ user_id: string; token: string }[]>`
    SELECT user_id::text, token FROM game.push_devices
    WHERE user_id = ANY(${claimed.map((c) => c.user_id)}::uuid[])
      AND (${r.platform}::text IS NULL OR platform = ${r.platform})`;
  const by = new Map(claimed.map((c) => [c.user_id, c]));
  const out = devices.map((d) => {
    const c = by.get(d.user_id)!;
    return {
      sendId: c.send_id,
      token: d.token,
      msg: message(
        r,
        d.token,
        { name: c.nickname, friend: c.friend, days },
        { sendId: c.send_id, ...(c.room_code ? { room: c.room_code } : {}) },
        r.kind === 'FRIEND_INVITE' ? 600 : 6 * 3600,
      ),
    };
  });
  const tickets = new Map<string, { token: string; id: string }[]>(claimed.map((c) => [c.send_id, []]));
  const gone: string[] = [];
  let refused: string | null = null;
  const untried = new Set<string>();
  for (let i = 0; i < out.length; i += PUSH_BATCH) {
    const part = out.slice(i, i + PUSH_BATCH);
    if (refused) {
      part.forEach((x) => untried.add(x.sendId));
      continue;
    }
    try {
      const answers = await sender.send(part.map((x) => x.msg));
      answers.forEach((t, k) => {
        const x = part[k]!;
        if ('id' in t) tickets.get(x.sendId)!.push({ token: x.token, id: t.id });
        else if (t.error === 'DeviceNotRegistered') gone.push(x.token);
      });
    } catch (e) {
      // a clear refusal took nothing, so these players can be claimed again; after a timeout nobody knows
      if (!(e instanceof PushRefused)) continue;
      refused = e.message;
      part.forEach((x) => untried.add(x.sendId));
    }
  }
  const sent = [...tickets].filter(([, t]) => t.length);
  const again = [...untried].filter((id) => !tickets.get(id)!.length);
  const failed = [...tickets.keys()].filter((id) => !tickets.get(id)!.length && !untried.has(id));
  await sql.begin(async (tx) => {
    if (sent.length)
      await tx`
        UPDATE game.push_sends s SET state = 'SENT', tickets = v.t::jsonb
        FROM unnest(${sent.map(([id]) => id)}::uuid[], ${sent.map(([, t]) => JSON.stringify(t))}::text[]) AS v(id, t)
        WHERE s.send_id = v.id`;
    if (failed.length) await tx`UPDATE game.push_sends SET state = 'FAILED' WHERE send_id = ANY(${failed}::uuid[])`;
    if (again.length) await tx`DELETE FROM game.push_sends WHERE send_id = ANY(${again}::uuid[])`;
    if (gone.length) await tx`DELETE FROM game.push_devices WHERE token = ANY(${gone}::text[])`;
    await tx`
      UPDATE game.push_rules SET sent = sent + ${sent.length}, failed = failed + ${failed.length},
        last_sent_at = CASE WHEN ${sent.length > 0} THEN ${new Date(now)} ELSE last_sent_at END
      WHERE push_id = ${r.push_id}::uuid`;
  });
  return { sent: sent.length, failed: failed.length, refused };
}

/** Fifteen minutes later the service knows whether Apple or Google took it, and which phones are gone. */
async function readReceipts(sql: Sql, sender: PushSender, now: number) {
  // a claim nobody finished (the tick died): it counts as failed, never as unsent
  await sql`UPDATE game.push_sends SET state = 'FAILED' WHERE state = 'PENDING' AND created_at < ${new Date(now - 10 * MINUTE)}`;
  const rows = await sql<{ send_id: string; push_id: string; tickets: { token: string; id: string }[] }[]>`
    SELECT send_id::text, push_id::text, tickets FROM game.push_sends
    WHERE state = 'SENT' AND created_at < ${new Date(now - RECEIPT_AFTER_MS)}
    ORDER BY created_at LIMIT ${RECEIPT_ROWS}`;
  if (!rows.length) return 0;
  const all = rows.flatMap((r) => r.tickets);
  const known = new Map<string, string | null>();
  for (let i = 0; i < all.length; i += RECEIPT_BATCH)
    for (const [id, e] of await sender.receipts(all.slice(i, i + RECEIPT_BATCH).map((t) => t.id))) known.set(id, e);
  const gone = all.filter((t) => known.get(t.id) === 'DeviceNotRegistered').map((t) => t.token);
  const lost = rows.filter((r) => r.tickets.every((t) => !!known.get(t.id)));
  const lostBy = new Map<string, number>();
  for (const r of lost) lostBy.set(r.push_id, (lostBy.get(r.push_id) ?? 0) + 1);
  await sql.begin(async (tx) => {
    await tx`
      UPDATE game.push_sends SET tickets = NULL, state = CASE WHEN send_id = ANY(${lost.map((r) => r.send_id)}::uuid[])
        THEN 'FAILED' ELSE 'CHECKED' END
      WHERE send_id = ANY(${rows.map((r) => r.send_id)}::uuid[])`;
    if (gone.length) await tx`DELETE FROM game.push_devices WHERE token = ANY(${gone}::text[])`;
    for (const [id, n] of lostBy)
      await tx`UPDATE game.push_rules SET sent = greatest(0, sent - ${n}), failed = failed + ${n} WHERE push_id = ${id}::uuid`;
  });
  return rows.length;
}

export async function runPush(sql: Sql, sender: PushSender, now: number, hasTime: () => boolean = () => true) {
  if (!(await pushPresent(sql))) return { skipped: 'migration 0074' };
  const settings = await readSettings(sql);
  const result = { sent: 0, failed: 0, receipts: 0, refused: null as string | null };
  // receipts are read even while everything is switched off
  result.receipts = await readReceipts(sql, sender, now).catch((e: unknown) => {
    result.refused = (e as Error).message;
    return 0;
  });
  if (!settings.enabled || isQuiet(now, settings)) return result;
  const rules = await sql<RuleRow[]>`
    SELECT * FROM game.push_rules WHERE enabled ORDER BY (kind = 'FRIEND_INVITE') DESC, priority DESC, created_at`;
  const season = rules.some((r) => r.kind === 'SEASON_END') ? await activeSeason(sql, now) : null;
  for (const r of rules) {
    const due = r.kind === 'FRIEND_INVITE' ? { period: '' } : pushDue(schedule(r), now, season);
    if (!due) continue;
    while (hasTime()) {
      const claimed =
        r.kind === 'FRIEND_INVITE'
          ? await claimInvites(sql, r, settings, now)
          : await claimScheduled(sql, r, due.period, settings, now);
      if (!claimed.length) break;
      const d = await deliver(sql, sender, r, claimed, 'days' in due ? due.days : undefined, now);
      result.sent += d.sent;
      result.failed += d.failed;
      if (d.refused) {
        result.refused = d.refused;
        return result;
      }
      if (claimed.length < CLAIM) break;
    }
  }
  return result;
}

export async function prunePush(sql: AnySql, now: number) {
  if (!(await pushPresent(sql))) return { sends: 0, devices: 0 };
  const sends = await sql`
    DELETE FROM game.push_sends WHERE send_id IN (
      SELECT send_id FROM game.push_sends WHERE created_at < ${new Date(now - SEND_DAYS * DAY)} LIMIT 5000)`;
  const devices = await sql`DELETE FROM game.push_devices WHERE last_seen_at < ${new Date(now - DEVICE_DAYS * DAY)}`;
  return { sends: sends.count, devices: devices.count };
}
