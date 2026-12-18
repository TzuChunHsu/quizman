// 好友集結大作戰 referral campaigns in the CMS (docs/SOCIAL_SYSTEM.md, services/api/src/services/referral.ts).
//
// Saving a row sends the draft to the signed /internal/referral/drafts route before Directus writes it; a refused
// draft is not saved. Activation, suspension, resumption, ending and review decisions are admin actions
// (ops_admin_requests: referral_*), never fields here. Rewards are official reward mails named by id; their budgets
// are the campaign's budget, and the API checks them again at activation.

export const REFERRAL_COLLECTION = 'ka_referral_campaigns';

/** Fields the API stamps back into the item; editors can never write them. */
export const REFERRAL_API_FIELDS = [
  'api_status',
  'api_revision',
  'api_stats',
  'api_report',
  'api_reviews',
  'api_result',
];

const num = (v, d) => (v === null || v === undefined || v === '' ? d : Number(v));
const iso = (v) => (v ? new Date(v).toISOString() : null);

/** Milestones as the API expects them; a JSON string from the code editor is parsed, anything else becomes []. */
export function milestonesFrom(v) {
  let list = v;
  if (typeof v === 'string') {
    try {
      list = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((m) => m && typeof m === 'object')
    .map((m) => ({ count: Number(m.count), mailCampaignId: String(m.mailCampaignId ?? '') }));
}

/** The draft the API validates (ReferralDraftZ). `row` is the merged item. */
export function referralDraftFromRow(row, staffId) {
  return {
    campaignId: row.id,
    title: String(row.title ?? ''),
    rulesText: String(row.rules_text ?? ''),
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    qualifyMinGames: num(row.qualify_min_games, 3),
    qualifyMinDays: num(row.qualify_min_days, 2),
    qualifyWindowDays: num(row.qualify_window_days, 30),
    maxRewardedInvites: num(row.max_rewarded_invites, 50),
    reviewBindsPerDay: num(row.review_binds_per_day, 10),
    inviteeMailCampaign: row.invitee_mail_campaign || null,
    milestones: milestonesFrom(row.milestones),
    editedBy: staffId,
  };
}

/** Remove every API-owned field from an editor payload, so a forged status cannot reach the review screen. */
export function cleanReferralPayload(payload) {
  const clean = { ...payload };
  for (const f of REFERRAL_API_FIELDS) delete clean[f];
  return clean;
}

/** Plain-text reason for the editor. */
export function referralRefusalText(error) {
  const msg = typeof error?.message === 'string' ? error.message : 'the API refused the draft';
  const issues = Array.isArray(error?.details?.issues)
    ? error.details.issues
        .slice(0, 5)
        .map((i) => `${i.path}: ${i.message}`)
        .join('；')
    : '';
  return `邀請活動沒有存檔：${msg.slice(0, 200)}${issues ? `（${issues.slice(0, 300)}）` : ''}`;
}

/** One zh-TW line for the campaign list from the API's numbers (campaignStats). No player names. */
export function referralReportSummary(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const b = stats.bindings ?? {};
  const r = stats.rewards ?? {};
  const total = Object.values(b).reduce((a, n) => a + (Number.isFinite(n) ? n : 0), 0);
  const milestones = Object.entries(r)
    .filter(([k]) => k.startsWith('MILESTONE:'))
    .reduce((a, [, n]) => a + n, 0);
  const parts = [`綁定 ${total} 人（達成 ${b.QUALIFIED ?? 0}、進行中 ${b.PENDING ?? 0}）`];
  parts.push(`已發被邀請獎勵 ${r.INVITEE ?? 0} 封、里程碑 ${milestones} 封`);
  if (Number.isFinite(stats.bindsLast24h)) parts.push(`最近 24 小時綁定 ${stats.bindsLast24h} 人`);
  if (stats.openReviews > 0) parts.push(`注意：${stats.openReviews} 件待人工審核`);
  if ((b.REJECTED ?? 0) > 0) parts.push(`已駁回 ${b.REJECTED}`);
  return parts.join('・');
}
