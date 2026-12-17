/**
 * Reward mailbox V2 in the CMS (takeover spec §6, API migration 0050): the draft the API receives from one
 * ka_mail_campaigns row, and the campaign report the editor reads. The API checks every rule again; this module only
 * shapes the request and the zh-TW summary. Amounts here are what the draft asks for, never a balance.
 */
export const MAIL_COLLECTION = 'ka_mail_campaigns';

const iso = (v) => (v ? new Date(v).toISOString() : null);
const intOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/**
 * V7 reward items: the editor lists shop item ids (a tag list or one per comma). The API checks each id against the
 * published catalog; this only tidies the list.
 */
export function rewardItems(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : [];
  return [...new Set(list.map((x) => String(x).trim()).filter(Boolean))];
}

/** The signed /internal/mail/drafts body for one row. Cohort and budget fields are only sent when used. */
export function mailDraftBody(m, staffId) {
  const body = {
    campaignId: m.id,
    kind: m.kind,
    title: m.title,
    body: m.body,
    coins: Number(m.coins ?? 0),
    credits: Number(m.credits ?? 0),
    audience: m.audience,
    recipients: Array.isArray(m.recipients) ? m.recipients : [],
    audienceCutoff: iso(m.audience_cutoff),
    startsAt: iso(m.starts_at),
    expiresAt: iso(m.expires_at),
    editedBy: staffId,
  };
  if (m.audience === 'COHORT')
    body.cohort = {
      joinedFrom: iso(m.cohort_joined_from),
      joinedTo: iso(m.cohort_joined_to),
      minLevel: intOrNull(m.cohort_min_level),
    };
  const budgetCoins = intOrNull(m.budget_coins);
  const budgetCredits = intOrNull(m.budget_credits);
  if (budgetCoins !== null) body.budgetCoins = budgetCoins;
  if (budgetCredits !== null) body.budgetCredits = budgetCredits;
  const items = rewardItems(m.reward_items);
  if (items.length) body.items = items;
  // V8 汪鑽 (API migration 0053): only sent when used, so a mail without gems reads exactly as before
  const gems = Number(m.gems ?? 0);
  if (gems > 0) body.gems = gems;
  const budgetGems = intOrNull(m.budget_gems);
  if (budgetGems !== null) body.budgetGems = budgetGems;
  return body;
}

/** zh-TW problems the editor can fix before saving; the API refuses the same drafts. */
export function mailProblems(m) {
  const out = [];
  const coins = Number(m.coins ?? 0);
  const credits = Number(m.credits ?? 0);
  if (m.audience === 'COHORT') {
    const lvl = intOrNull(m.cohort_min_level);
    if (!m.cohort_joined_from && !m.cohort_joined_to && lvl === null)
      out.push('指定族群至少要填註冊期間或最低等級其中一項');
    if (lvl !== null && (!Number.isInteger(lvl) || lvl < 1 || lvl > 1000)) out.push('最低等級要是 1–1000 的整數');
    if (m.cohort_joined_from && m.cohort_joined_to && new Date(m.cohort_joined_to) <= new Date(m.cohort_joined_from))
      out.push('註冊期間的結束要晚於開始');
  } else if (m.cohort_joined_from || m.cohort_joined_to || intOrNull(m.cohort_min_level) !== null)
    out.push('族群條件只用在「指定族群」');
  const items = rewardItems(m.reward_items);
  if (items.length > 5) out.push('一封信最多附 5 個造型');
  if (items.length && (m.kind === 'NOTICE' || m.audience === 'NOTICE_ALL')) out.push('公告不能附造型');
  const gems = Number(m.gems ?? 0);
  if (!Number.isInteger(gems) || gems < 0 || gems > 500) out.push('汪鑽要是 0–500 的整數');
  if (gems > 0 && (m.kind === 'NOTICE' || m.audience === 'NOTICE_ALL')) out.push('公告不能附汪鑽');
  const bg = intOrNull(m.budget_gems);
  if (bg !== null && (gems === 0 || bg < gems)) out.push('汪鑽總預算至少要夠發給一位玩家，而且信件要有汪鑽');
  const bc = intOrNull(m.budget_coins);
  const bk = intOrNull(m.budget_credits);
  if (bc !== null && (coins === 0 || bc < coins)) out.push('金幣總預算至少要夠發給一位玩家，而且信件要有金幣');
  if (bk !== null && (credits === 0 || bk < credits)) out.push('靈感總預算至少要夠發給一位玩家，而且信件要有靈感');
  return out;
}

/** One line for the list view: reach, payout so far and budget, from the API's report (api_stats). */
export function mailReportSummary(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const parts = [];
  if (Number.isFinite(stats.eligible)) parts.push(`可收到 ${stats.eligible} 人`);
  if (Number.isFinite(stats.claimed)) parts.push(`已領 ${stats.claimed} 人`);
  if (stats.paid)
    parts.push(
      `已發 ${stats.paid.coins ?? 0} 金幣／${stats.paid.credits ?? 0} 靈感${stats.paid.gems ? `／${stats.paid.gems} 汪鑽` : ''}`,
    );
  if (stats.projected) parts.push(`最多 ${stats.projected.coins ?? 0} 金幣／${stats.projected.credits ?? 0} 靈感`);
  const b = stats.budget ?? {};
  if (b.coins) parts.push(`金幣預算剩 ${b.coins.remaining}`);
  if (b.credits) parts.push(`靈感預算剩 ${b.credits.remaining}`);
  if (b.gems) parts.push(`汪鑽預算剩 ${b.gems.remaining}`);
  if (typeof stats.claimRate === 'number') parts.push(`領取率 ${Math.round(stats.claimRate * 100)}%`);
  return parts.join('・');
}
