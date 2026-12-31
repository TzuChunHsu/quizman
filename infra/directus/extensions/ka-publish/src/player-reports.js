// 玩家檢舉 (ops_player_reports): one work row per report of a player. The API holds the reports and carries out the
// decision; this file only turns its answers into CMS rows and its outcome into a sentence.
export const PLAYER_REPORTS_COLLECTION = 'ops_player_reports';
export const PLAYER_DECISIONS = ['RESET_NAME', 'HANDLED', 'NO_ACTION'];

/** `isNew`: the name is kept as it was when the report came in, so a later rename does not hide it. */
export function playerReportRow(r, isNew) {
  const banned = r.bannedUntil && Date.parse(r.bannedUntil) > Date.now();
  return {
    id: r.reportId,
    status: r.status === 'TRIAGED' ? 'OPEN' : r.status,
    reason: r.targetType === 'NICKNAME' ? 'NICKNAME' : r.reason,
    note: r.note ?? '',
    ...(isNew ? { reported_name: r.targetName ?? '（帳號已刪除）' } : {}),
    current_name: r.targetName
      ? `${r.targetName}${r.targetGuest ? '（訪客）' : ''}・${r.targetLevel ?? 1} 級${banned ? '・停權中' : ''}`
      : '（帳號已刪除）',
    player_id: r.targetId,
    reporter: r.reporterName ?? '（帳號已刪除）',
    total_reports: `共 ${r.reports} 筆，來自 ${r.reporters} 位玩家`,
    reported_at: r.reportedAt,
  };
}

export function playerOutcomeText(r) {
  if (!r.ok) return `沒有處理：${r.error?.message ?? r.status}`;
  return {
    RESET_NAME: `已把暱稱改成「${r.data.nickname}」，並寄信通知雙方`,
    HANDLED: '已標記處理完成，並寄信通知檢舉的玩家',
    NO_ACTION: '已結案，沒有處分，並寄信通知檢舉的玩家',
    ALREADY_DECIDED: '這筆已經處理過，沒有再做一次',
  }[r.data.outcome];
}
