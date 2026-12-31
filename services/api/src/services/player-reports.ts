/**
 * Player reports (App Review 1.2): a player reports another one for the name or the behaviour, the CMS shows one work
 * row per report, and the Owner decides. The decision here can only give the player a new name; stopping an account
 * stays a separate admin request with its own confirmation. Every decision writes the audit log and thanks the reporter.
 */
import type { Sql, TxSql } from '@ka/db';
import { ApiError, type ReportReq } from '@ka/shared';
import { isUuid, newId } from '../lib/ids';
import { recordAdminReset } from './nickname';

export const PLAYER_TARGETS = ['NICKNAME', 'PLAYER_BEHAVIOR'] as const;
export const isPlayerReport = (t: string) => (PLAYER_TARGETS as readonly string[]).includes(t);

/** A report of a player: a real other player, and one open report of the same kind at a time. */
export async function createPlayerReport(tx: TxSql, reporterId: string, req: ReportReq): Promise<string> {
  if (req.targetId === reporterId) throw new ApiError('VALIDATION_FAILED', 'cannot report yourself');
  // compared as uuid, so the lookup uses the primary key instead of reading every profile
  const [target] = isUuid(req.targetId)
    ? await tx`SELECT 1 FROM game.profiles WHERE user_id = ${req.targetId}::uuid AND deleted_at IS NULL`
    : [];
  if (!target) throw new ApiError('NOT_FOUND', 'player not found');
  await tx`SELECT pg_advisory_xact_lock(hashtext(${`player-report:${reporterId}:${req.targetId}`}))`;
  const [open] = await tx<{ report_id: string }[]>`
    SELECT report_id::text FROM game.reports
    WHERE reporter_id = ${reporterId} AND target_type = ${req.targetType} AND target_id = ${req.targetId}
      AND reason = ${req.reason} AND status IN ('OPEN', 'TRIAGED') LIMIT 1`;
  if (open) return open.report_id;
  const [row] = await tx<{ report_id: string }[]>`
    INSERT INTO game.reports (reporter_id, target_type, target_id, reason, note, context_id)
    VALUES (${reporterId}, ${req.targetType}, ${req.targetId}, ${req.reason}, ${req.note?.trim() || null}, ${req.contextId ?? null})
    RETURNING report_id::text`;
  await tx`
    INSERT INTO ops.projection_outbox (entity, entity_id, op, payload)
    VALUES ('report', ${row!.report_id}, 'UPSERT', ${tx.json({ targetType: req.targetType, reason: req.reason })})`;
  return row!.report_id;
}

export async function playerReportDetails(sql: Sql, ids: readonly string[]) {
  if (!ids.length) return [];
  return sql<
    {
      reportId: string;
      targetId: string;
      targetType: string;
      reason: string;
      note: string | null;
      status: string;
      reportedAt: Date;
      targetName: string | null;
      targetGuest: boolean | null;
      targetLevel: number | null;
      bannedUntil: Date | null;
      reporterName: string | null;
      reports: number;
      reporters: number;
    }[]
  >`
    SELECT r.report_id::text AS "reportId", r.target_id AS "targetId", r.target_type AS "targetType", r.reason, r.note,
           r.status, r.created_at AS "reportedAt", t.nickname AS "targetName", t.is_guest AS "targetGuest",
           t.level AS "targetLevel", t.banned_until AS "bannedUntil", p.nickname AS "reporterName",
           a.reports, a.reporters
    FROM game.reports r
    LEFT JOIN game.profiles t
      ON t.user_id = CASE WHEN r.target_type = ANY(${[...PLAYER_TARGETS]}::text[]) THEN r.target_id::uuid END AND t.deleted_at IS NULL
    LEFT JOIN game.profiles p ON p.user_id = r.reporter_id AND p.deleted_at IS NULL
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS reports, count(DISTINCT o.reporter_id)::int AS reporters FROM game.reports o
      WHERE o.target_id = r.target_id AND o.target_type = ANY(${[...PLAYER_TARGETS]}::text[])) a
    WHERE r.report_id = ANY(${[...ids]}::uuid[]) AND r.target_type = ANY(${[...PLAYER_TARGETS]}::text[])`;
}

export async function decidePlayerReport(
  sql: Sql,
  reportId: string,
  req: { decision: 'RESET_NAME' | 'HANDLED' | 'NO_ACTION'; staffId: string },
  now: number,
  newName: () => string,
) {
  return sql.begin(async (tx) => {
    const [staff] = await tx<{ role: string; active: boolean }[]>`
      SELECT role, active FROM ops.staff WHERE user_id = ${req.staffId}`;
    if (!staff?.active || staff.role !== 'OWNER') throw new ApiError('FORBIDDEN', 'only the Owner decides reports');
    const [r] = await tx<{ reporter_id: string; target_id: string; status: string }[]>`
      SELECT reporter_id::text, target_id, status FROM game.reports
      WHERE report_id = ${reportId}::uuid AND target_type = ANY(${[...PLAYER_TARGETS]}::text[]) FOR UPDATE`;
    if (!r) throw new ApiError('NOT_FOUND', 'report not found');
    if (r.status === 'RESOLVED' || r.status === 'REJECTED')
      return { status: r.status, outcome: 'ALREADY_DECIDED' as const, nickname: null };

    let nickname: string | null = null;
    if (req.decision === 'RESET_NAME') {
      nickname = newName();
      const [done] = await tx`
        UPDATE game.profiles SET nickname = ${nickname}, nickname_free_change = true
        WHERE user_id = ${r.target_id}::uuid AND deleted_at IS NULL RETURNING user_id`;
      if (!done) throw new ApiError('NOT_FOUND', 'player not found');
      await recordAdminReset(tx, r.target_id);
      await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op, payload)
               VALUES ('player', ${r.target_id}, 'UPSERT', ${tx.json({ nickname })})`;
      await sendNotice(tx, r.target_id, req.staffId, now, '你的暱稱已重設', [
        `你的暱稱不符合社群規範，已經改成「${nickname}」。你可以免費再改一次，請換一個大家看了都舒服的名字。`,
      ]);
    }
    const status = req.decision === 'NO_ACTION' ? 'REJECTED' : 'RESOLVED';
    await tx`UPDATE game.reports SET status = ${status} WHERE report_id = ${reportId}::uuid`;
    // what happened to the other player is theirs to know, so the reporter only learns that somebody looked
    await sendNotice(tx, r.reporter_id, req.staffId, now, '檢舉處理完成', [
      '謝謝你的檢舉，我們已經看過，也依照社群規範處理完畢。為了保護每位玩家的隱私，處理方式不會公開。',
      '如果不想再遇到對方，可以在他的玩家檔案按「封鎖」。',
    ]);
    await tx`
      INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id)
      VALUES (${req.staffId}, ${staff.role}, 'player_report_decide', ${reportId},
              ${tx.json({ decision: req.decision, playerId: r.target_id } as never)}, ${reportId})`;
    return { status, outcome: req.decision, nickname };
  });
}

async function sendNotice(tx: TxSql, userId: string, staffId: string, now: number, title: string, lines: string[]) {
  const [p] = await tx`SELECT 1 FROM game.profiles WHERE user_id = ${userId}::uuid AND deleted_at IS NULL`;
  if (!p) return;
  const id = newId();
  const at = new Date(now);
  await tx`
    INSERT INTO game.mail_campaigns (campaign_id, kind, title, body, audience, audience_cutoff, status, created_by, publish_request, published_at)
    VALUES (${id}::uuid, 'NOTICE', ${title}, ${lines.join('\n\n')}, 'USER_LIST', ${at}, 'PUBLISHED', ${staffId}, ${id}, ${at})`;
  await tx`INSERT INTO game.mail_recipients (campaign_id, user_id) VALUES (${id}::uuid, ${userId}::uuid)`;
}
