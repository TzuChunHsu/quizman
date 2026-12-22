// 錯題回報 (ops_question_reports): one work row per player report. The API holds the reports and pays; this file only
// turns its answers into CMS rows and its outcome into a sentence.
export const REPORTS_COLLECTION = 'ops_question_reports';

export function reportRow(r, knownQuestions = new Set()) {
  return {
    id: r.reportId,
    status: r.status === 'TRIAGED' ? 'OPEN' : r.status,
    reason: r.reason,
    note: r.note ?? '',
    question_text: r.prompt ?? '（這題已經不在題庫）',
    options_text: r.options?.length
      ? r.options.map((o) => (o === r.answer ? `✓ ${o}（正解）` : `\u3000 ${o}`)).join('\n')
      : r.answer
        ? `正解：${r.answer}`
        : '',
    explanation: r.explanation ?? '',
    question: knownQuestions.has(r.questionId) ? r.questionId : null,
    nickname: `${r.nickname ?? '已刪除的帳號'}${r.guest ? '（訪客）' : ''}`,
    same_question: r.sameQuestion,
    reported_at: r.reportedAt,
  };
}

export function outcomeText(r) {
  if (!r.ok) return `沒有處理：${r.error?.message ?? r.status}`;
  const { outcome, gems } = r.data;
  return {
    PAID: `已發 ${gems} 汪鑽，並寄信通知玩家`,
    NOT_FIRST: '這題已經發過獎勵，這次只寄信感謝',
    GUEST: '玩家是訪客，不能領汪鑽，已寄信提醒綁定帳號',
    NO_REWARD: '已標記屬實，沒有發獎勵',
    REJECTED: '已寄信告訴玩家題目沒有問題',
    ALREADY_DECIDED: '這筆已經處理過，沒有重複發放',
  }[outcome];
}
