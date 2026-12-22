/**
 * Question reports (Owner 2026-12-22): a player says what is wrong, the CMS shows one work row per report, and the
 * Owner's decision pays 汪鑽 in the same step. Only the first valid report of a question pays, only linked accounts
 * can hold 汪鑽, and the amount comes from rewards.questionReportGems. Every decision writes the audit log.
 */
import type { Sql } from '@ka/db';
import { ApiError, dayKey, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { credit, ensureWallets } from './wallet';

export const REPORT_SOURCE = 'QUESTION_REPORT';

export async function reportDetails(sql: Sql, ids: readonly string[]) {
  if (!ids.length) return [];
  const rows = await sql<
    {
      report_id: string;
      target_id: string;
      reason: string;
      note: string | null;
      status: string;
      created_at: Date;
      nickname: string | null;
      is_guest: boolean | null;
      prompt: string | null;
      explanation: string | null;
      options: { text: string; correct: boolean }[] | null;
      canonical: string | null;
      same: number;
      gems: number | null;
    }[]
  >`
    SELECT r.report_id::text, r.target_id, r.reason, r.note, r.status, r.created_at, p.nickname, p.is_guest,
           v.prompt, v.explanation, v.options, v.canonical,
           (SELECT count(*)::int FROM game.reports o WHERE o.target_type = 'QUESTION' AND o.target_id = r.target_id) AS same,
           (SELECT l.delta::int FROM economy.ledger l WHERE l.user_id = r.reporter_id AND l.currency = 'gems'
              AND l.source_type = ${REPORT_SOURCE} AND l.source_id = 'question:' || r.target_id) AS gems
    FROM game.reports r
    LEFT JOIN game.profiles p ON p.user_id = r.reporter_id
    LEFT JOIN LATERAL (
      SELECT qv.explanation,
             (SELECT pv.prompt_text FROM content.prompt_versions pv WHERE pv.question_version_id = qv.question_version_id LIMIT 1) AS prompt,
             (SELECT jsonb_agg(jsonb_build_object('text', o.text, 'correct', o.is_correct) ORDER BY o.option_id)
                FROM content.answer_variants a JOIN content.variant_options o ON o.variant_id = a.variant_id
                WHERE a.question_version_id = qv.question_version_id) AS options,
             (SELECT a.canonical_answer FROM content.answer_variants a
                WHERE a.question_version_id = qv.question_version_id AND a.canonical_answer IS NOT NULL LIMIT 1) AS canonical
      FROM content.question_versions qv WHERE qv.question_id::text = r.target_id ORDER BY qv.version DESC, qv.question_version_id LIMIT 1
    ) v ON true
    WHERE r.report_id = ANY(${[...ids]}::uuid[]) AND r.target_type = 'QUESTION'`;
  return rows.map((r) => ({
    reportId: r.report_id,
    questionId: r.target_id,
    reason: r.reason,
    note: r.note,
    status: r.status,
    reportedAt: r.created_at.toISOString(),
    nickname: r.nickname,
    guest: r.is_guest === true,
    prompt: r.prompt,
    explanation: r.explanation,
    answer: r.options?.find((o) => o.correct)?.text ?? r.canonical,
    options: (r.options ?? []).map((o) => o.text),
    sameQuestion: r.same,
    gems: r.gems ?? 0,
  }));
}

export async function decideReport(
  sql: Sql,
  cfg: GameConfig,
  reportId: string,
  req: { decision: 'VALID' | 'INVALID'; staffId: string; reply?: string | undefined },
  now: number,
) {
  return sql.begin(async (tx) => {
    const [staff] = await tx<{ role: string; active: boolean }[]>`
      SELECT role, active FROM ops.staff WHERE user_id = ${req.staffId}`;
    if (!staff?.active || staff.role !== 'OWNER') throw new ApiError('FORBIDDEN', 'only the Owner decides reports');
    const [r] = await tx<{ reporter_id: string; target_id: string; status: string }[]>`
      SELECT reporter_id::text, target_id, status FROM game.reports
      WHERE report_id = ${reportId}::uuid AND target_type = 'QUESTION' FOR UPDATE`;
    if (!r) throw new ApiError('NOT_FOUND', 'report not found');
    if (r.status === 'RESOLVED' || r.status === 'REJECTED')
      return { status: r.status, gems: 0, outcome: 'ALREADY_DECIDED' as const };

    const valid = req.decision === 'VALID';
    let gems = 0;
    let outcome: 'PAID' | 'NOT_FIRST' | 'GUEST' | 'NO_REWARD' | 'REJECTED' = valid ? 'NO_REWARD' : 'REJECTED';
    // one payment per question: two decisions about the same question wait for each other here
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`question-report:${r.target_id}`}))`;
    const [p] = await tx<{ is_guest: boolean; deleted_at: Date | null }[]>`
      SELECT is_guest, deleted_at FROM game.profiles WHERE user_id = ${r.reporter_id}::uuid`;
    const source = `question:${r.target_id}`;
    if (valid && cfg.rewards.questionReportGems > 0 && p && !p.deleted_at) {
      const [paid] = await tx`
        SELECT 1 FROM economy.ledger WHERE source_type = ${REPORT_SOURCE} AND source_id = ${source} LIMIT 1`;
      if (paid) outcome = 'NOT_FIRST';
      else if (p.is_guest) outcome = 'GUEST';
      else {
        gems = cfg.rewards.questionReportGems;
        await ensureWallets(tx, r.reporter_id);
        await credit(tx, r.reporter_id, 'gems', gems, {
          sourceType: REPORT_SOURCE,
          sourceId: source,
          transactionGroup: newId(),
          dayKey: dayKey(now, cfg.global.rewardTimezone),
        });
        outcome = 'PAID';
      }
    }
    await tx`UPDATE game.reports SET status = ${valid ? 'RESOLVED' : 'REJECTED'} WHERE report_id = ${reportId}::uuid`;
    if (p && !p.deleted_at) {
      const [q] = await tx<{ prompt: string | null }[]>`
        SELECT pv.prompt_text AS prompt FROM content.question_versions qv
        JOIN content.prompt_versions pv ON pv.question_version_id = qv.question_version_id
        WHERE qv.question_id::text = ${r.target_id} ORDER BY qv.version DESC LIMIT 1`;
      const about = q?.prompt
        ? `「${[...q.prompt].slice(0, 40).join('')}${[...q.prompt].length > 40 ? '…' : ''}」`
        : '';
      const text = !valid
        ? `我們查過你回報的題目${about}，題目和答案沒有錯。謝謝你幫忙把關。`
        : `你回報的題目${about}確實有問題，我們會修正。` +
          (outcome === 'PAID'
            ? `謝禮 ${gems} 汪鑽已經放進你的錢包。`
            : outcome === 'NOT_FIRST'
              ? '這題已經有人先回報了，所以這次沒有汪鑽。'
              : outcome === 'GUEST'
                ? '綁定帳號之後，回報屬實就能收到汪鑽。'
                : '');
      const id = newId();
      const at = new Date(now);
      await tx`
        INSERT INTO game.mail_campaigns (campaign_id, kind, title, body, audience, audience_cutoff, status, created_by, publish_request, published_at)
        VALUES (${id}::uuid, 'NOTICE', ${valid ? '謝謝你抓到錯題' : '題目回報結果'}, ${req.reply ? `${text}\n\n${req.reply}` : text},
                'USER_LIST', ${at}, 'PUBLISHED', ${req.staffId}, ${reportId}, ${at})`;
      await tx`INSERT INTO game.mail_recipients (campaign_id, user_id) VALUES (${id}::uuid, ${r.reporter_id}::uuid)`;
    }
    await tx`
      INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id)
      VALUES (${req.staffId}, ${staff.role}, 'question_report_decide', ${reportId},
              ${tx.json({ decision: req.decision, outcome, gems, questionId: r.target_id } as never)}, ${reportId})`;
    return { status: valid ? 'RESOLVED' : 'REJECTED', gems, outcome };
  });
}
