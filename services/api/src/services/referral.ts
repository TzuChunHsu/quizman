/**
 * 好友集結大作戰 referral campaign (ADR 0033, docs/SOCIAL_SYSTEM.md).
 *
 * Binding: a player may enter one inviter's friend code within social.referralLateEntryDays of creating their account
 * (server time), after seeing the inviter's preview and confirming. A deep link never binds by itself. Self, reverse
 * pairs and cycles are refused; binding never makes the two players friends.
 *
 * Qualification (per campaign): the invitee finishes campaign.qualify_min_games valid server-settled games on at least
 * campaign.qualify_min_days distinct Taipei days within campaign.qualify_window_days of binding, and has a linked
 * account. Each qualifying game is recorded once in game.referral_progress, so progress is exact and idempotent and
 * survives the retention purge of runs and matches.
 *
 * Rewards: only while the campaign is ACTIVE, only through published USER_LIST reward mail with budgets (the invitee
 * mail and the milestone mails the approved campaign names), only to linked accounts, and at most once per
 * (campaign, player, reward key) by a database unique key. 汪鑽 need their own budget. The mail claim pays through the wallet and
 * credit services and enforces the mail's budget, so a referral never creates value outside the existing paths.
 *
 * Anti-abuse: bind attempts are rate limited; an inviter who binds more than campaign.review_binds_per_day players in
 * a day sends the qualification to the review queue instead of paying (never an automatic ban); inviter milestones
 * stop at campaign.max_rewarded_invites. No device fingerprint and no raw network address is stored.
 * Consumers of config.social: referralLateEntryDays, referralBindAttemptsPerDay.
 */
import type { AnySql, Sql, TxSql } from '@ka/db';
import {
  ApiError,
  dayKey,
  formatFriendCode,
  ReferralMilestonesZ,
  type GameConfig,
  type ReferralDraft,
} from '@ka/shared';
import { newId } from '../lib/ids';
import { rateLimit } from '../lib/ratelimit';
import type { ProfileRow } from './profiles';

import { activeReleaseId, describeItems } from './reward-grant';
import { SharedCache } from './shared-cache';
import { ensureFriendCode } from './social';

const DAY = 86_400_000;
/** How far up the inviter chain a cycle is looked for; chains are short because invitees must be new accounts. */
const CYCLE_DEPTH = 32;
/** Friends listed on the activity page, the newest first. */
const INVITEES_SHOWN = 100;

interface Campaign {
  campaign_id: string;
  title: string;
  rules_text: string;
  status: 'DRAFT' | 'ACTIVE' | 'SUSPENDED' | 'ENDED';
  starts_at: Date;
  ends_at: Date;
  qualify_min_games: number;
  qualify_min_days: number;
  qualify_window_days: number;
  max_rewarded_invites: number;
  review_binds_per_day: number;
  invitee_mail_campaign: string | null;
  milestones: { count: number; mailCampaignId: string }[];
  revision: number;
}

async function liveCampaign(sql: AnySql): Promise<Campaign | null> {
  const [c] = await sql<Campaign[]>`
    SELECT * FROM game.referral_campaigns WHERE status IN ('ACTIVE', 'SUSPENDED') LIMIT 1`;
  return c ?? null;
}

const running = (c: Campaign | null, now: number): boolean =>
  !!c && c.status === 'ACTIVE' && c.starts_at.getTime() <= now && now < c.ends_at.getTime();

export type BindRefusal =
  | 'DISABLED'
  | 'WINDOW_CLOSED'
  | 'ALREADY_BOUND'
  | 'SELF'
  | 'REVERSE_PAIR'
  | 'CYCLE'
  | 'NOT_FOUND';

/** Whether this player may still enter a code, and until when. */
function bindWindow(cfg: GameConfig, p: ProfileRow, bound: boolean, now: number) {
  const deadline = new Date(p.created_at.getTime() + cfg.social.referralLateEntryDays * DAY);
  const refusal: BindRefusal | null = bound ? 'ALREADY_BOUND' : now >= deadline.getTime() ? 'WINDOW_CLOSED' : null;
  return { refusal, deadline };
}

/** Resolve and check a code for binding; throws with a stable reason. */
async function checkInviter(tx: AnySql, cfg: GameConfig, p: ProfileRow, code: string, now: number) {
  const bound = await tx`SELECT 1 FROM game.referral_bindings WHERE invitee_id = ${p.user_id}`;
  const w = bindWindow(cfg, p, bound.length > 0, now);
  if (w.refusal) throw new ApiError('INVALID_STATE', 'invite code cannot be entered', { reason: w.refusal });
  const [t] = await tx<{ user_id: string; nickname: string; level: number }[]>`
    SELECT pr.user_id, pr.nickname, pr.level FROM game.friend_codes f
    JOIN game.profiles pr ON pr.user_id = f.user_id
    WHERE f.code = ${code} AND pr.deleted_at IS NULL`;
  if (!t) throw new ApiError('NOT_FOUND', 'no player has this code', { reason: 'NOT_FOUND' });
  if (t.user_id === p.user_id) throw new ApiError('VALIDATION_FAILED', 'this is your own code', { reason: 'SELF' });
  // reverse pair and longer cycles: walk the inviter's own chain upwards
  let cur: string | undefined = t.user_id;
  for (let depth = 0; cur && depth < CYCLE_DEPTH; depth++) {
    const [up]: { inviter_id: string }[] = await tx<{ inviter_id: string }[]>`
      SELECT inviter_id FROM game.referral_bindings WHERE invitee_id = ${cur} AND status <> 'VOID'`;
    if (!up) break;
    if (up.inviter_id === p.user_id)
      throw new ApiError('INVALID_STATE', 'invite codes cannot go in a circle', {
        reason: depth === 0 ? 'REVERSE_PAIR' : 'CYCLE',
      });
    cur = up.inviter_id;
  }
  return { ...t, deadline: w.deadline };
}

export async function assertReferrals(sql: AnySql, cfg: GameConfig) {
  if (!cfg.flags.referrals) throw new ApiError('MODE_DISABLED', 'referrals are disabled');
}

/** The inviter preview shown before the player confirms (nickname and level only). */
export async function previewInviter(sql: AnySql, cfg: GameConfig, p: ProfileRow, code: string, now: number) {
  await rateLimit(sql, p.user_id, 'referral.bind', cfg.social.referralBindAttemptsPerDay, DAY, now);
  const t = await checkInviter(sql, cfg, p, code, now);
  return { nickname: t.nickname, level: t.level, deadline: t.deadline.toISOString() };
}

/** Bind after confirmation. Repeating with the same code returns the binding; a different code is refused. */
export async function bindInviter(tx: TxSql, cfg: GameConfig, p: ProfileRow, code: string, now: number) {
  await rateLimit(tx, p.user_id, 'referral.bind', cfg.social.referralBindAttemptsPerDay, DAY, now);
  // serialise binds by this invitee (two devices confirming at once)
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`referral:${p.user_id}`}, 0))`;
  const [existing] = await tx<{ inviter_id: string; code: string; nickname: string }[]>`
    SELECT b.inviter_id, f.code, CASE WHEN pr.deleted_at IS NULL THEN pr.nickname ELSE '已刪除玩家' END AS nickname FROM game.referral_bindings b
    JOIN game.friend_codes f ON f.user_id = b.inviter_id JOIN game.profiles pr ON pr.user_id = b.inviter_id
    WHERE b.invitee_id = ${p.user_id}`;
  if (existing) {
    if (existing.code === code) return { bound: true as const, inviter: existing.nickname, replayed: true };
    throw new ApiError('INVALID_STATE', 'an inviter is already set', { reason: 'ALREADY_BOUND' });
  }
  const t = await checkInviter(tx, cfg, p, code, now);
  const c = await liveCampaign(tx);
  await tx`INSERT INTO game.referral_bindings (invitee_id, inviter_id, campaign_id, bound_at)
           VALUES (${p.user_id}, ${t.user_id}, ${running(c, now) ? c!.campaign_id : null}, ${new Date(now)})`;
  return { bound: true as const, inviter: t.nickname, replayed: false };
}

interface Binding {
  invitee_id: string;
  inviter_id: string;
  campaign_id: string | null;
  bound_at: Date;
  status: 'PENDING' | 'QUALIFIED' | 'REVIEW' | 'REJECTED' | 'VOID';
}

/** Record the invitee's qualifying games inside the window (bounded, idempotent). */
async function collectProgress(tx: TxSql, cfg: GameConfig, b: Binding, c: Campaign, now: number) {
  const from = b.bound_at;
  const to = new Date(Math.min(now, b.bound_at.getTime() + c.qualify_window_days * DAY));
  const games = await tx<{ ref: string; settled_at: Date }[]>`
    SELECT 'run:' || run_id AS ref, settled_at FROM game.solo_runs
    WHERE user_id = ${b.invitee_id} AND state = 'FINISHED' AND settled_at IS NOT NULL AND correct >= 1
      AND settled_at >= ${from} AND settled_at <= ${to}
    UNION ALL
    SELECT 'match:' || m.match_id, m.settled_at FROM game.match_players mp JOIN game.matches m USING (match_id)
    WHERE mp.user_id = ${b.invitee_id} AND m.status = 'COMPLETED' AND mp.valid_for_reward AND NOT mp.abandoned
      AND m.settled_at >= ${from} AND m.settled_at <= ${to}
    ORDER BY settled_at LIMIT 100`;
  if (games.length)
    await tx`
      INSERT INTO game.referral_progress (invitee_id, game_ref, day_key, settled_at)
      SELECT ${b.invitee_id}::uuid, r, d, s
      FROM unnest(${games.map((g) => g.ref)}::text[],
                  ${games.map((g) => dayKey(g.settled_at.getTime(), cfg.global.rewardTimezone))}::text[],
                  ${games.map((g) => g.settled_at.toISOString())}::timestamptz[]) AS t(r, d, s)
      ON CONFLICT DO NOTHING`;
  const [p] = await tx<{ games: number; days: number }[]>`
    SELECT count(*)::int AS games, count(DISTINCT day_key)::int AS days
    FROM game.referral_progress WHERE invitee_id = ${b.invitee_id}`;
  return p ?? { games: 0, days: 0 };
}

/** A reward mail must be a live published USER_LIST campaign. */
async function rewardMailOk(tx: AnySql, mailId: string, now: number): Promise<boolean> {
  const [m] = await tx<{ status: string; audience: string; expires_at: Date | null }[]>`
    SELECT status, audience, expires_at
    FROM game.mail_campaigns c WHERE campaign_id = ${mailId}::uuid`;
  return (
    !!m && m.status === 'PUBLISHED' && m.audience === 'USER_LIST' && (!m.expires_at || m.expires_at.getTime() > now)
  );
}

/** Pay one reward once: the unique row first, then the mail recipient (the claim itself pays and checks the budget). */
async function grant(
  tx: TxSql,
  c: Campaign,
  userId: string,
  key: string,
  mailId: string,
  inviteeId: string | null,
  now: number,
): Promise<'GRANTED' | 'ALREADY' | 'NOT_LINKED' | 'MAIL_UNAVAILABLE'> {
  const [u] = await tx<{ is_guest: boolean; deleted_at: Date | null }[]>`
    SELECT is_guest, deleted_at FROM game.profiles WHERE user_id = ${userId}`;
  if (!u || u.deleted_at || u.is_guest) return 'NOT_LINKED';
  if (!(await rewardMailOk(tx, mailId, now))) return 'MAIL_UNAVAILABLE';
  const rows = await tx`
    INSERT INTO game.referral_rewards (reward_id, campaign_id, user_id, reward_key, mail_campaign_id, invitee_id, created_at)
    VALUES (${newId()}, ${c.campaign_id}, ${userId}, ${key}, ${mailId}, ${inviteeId}, ${new Date(now)})
    ON CONFLICT (campaign_id, user_id, reward_key) DO NOTHING RETURNING reward_id`;
  if (!rows.length) return 'ALREADY';
  await tx`INSERT INTO game.mail_recipients (campaign_id, user_id) VALUES (${mailId}::uuid, ${userId}) ON CONFLICT DO NOTHING`;
  return 'GRANTED';
}

/** Inviter milestones reached by qualified invitees, capped at max_rewarded_invites. */
async function grantMilestones(tx: TxSql, c: Campaign, inviterId: string, now: number) {
  const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.referral_bindings
    WHERE inviter_id = ${inviterId} AND campaign_id = ${c.campaign_id} AND status = 'QUALIFIED'`;
  const counted = Math.min(n, c.max_rewarded_invites);
  const out: Record<string, string> = {};
  for (const m of c.milestones)
    if (m.count <= counted)
      out[`MILESTONE:${m.count}`] = await grant(tx, c, inviterId, `MILESTONE:${m.count}`, m.mailCampaignId, null, now);
  return out;
}

async function qualify(tx: TxSql, c: Campaign, b: Binding, now: number) {
  await tx`UPDATE game.referral_bindings SET status = 'QUALIFIED', qualified_at = ${new Date(now)}
           WHERE invitee_id = ${b.invitee_id}`;
  const invitee = c.invitee_mail_campaign
    ? await grant(tx, c, b.invitee_id, 'INVITEE', c.invitee_mail_campaign, b.invitee_id, now)
    : null;
  return { invitee, milestones: await grantMilestones(tx, c, b.inviter_id, now) };
}

export type Evaluation =
  | { state: 'QUALIFIED'; rewards: unknown }
  | { state: 'REVIEW' }
  | { state: 'PENDING'; games: number; days: number; reason?: 'LINK_REQUIRED' | 'WINDOW_ENDED' }
  | { state: 'INACTIVE' | 'DONE' | 'NONE' };

/** Check one invitee and pay if they qualify. Safe to call any number of times, concurrently. */
export async function evaluate(sql: Sql, cfg: GameConfig, inviteeId: string, now: number): Promise<Evaluation> {
  return sql.begin(async (tx) => {
    const [b] = await tx<Binding[]>`
      SELECT invitee_id, inviter_id, campaign_id, bound_at, status FROM game.referral_bindings
      WHERE invitee_id = ${inviteeId} FOR UPDATE`;
    if (!b) return { state: 'NONE' as const };
    if (b.status !== 'PENDING') return { state: 'DONE' as const };
    if (!b.campaign_id) return { state: 'INACTIVE' as const };
    const [c] = await tx<Campaign[]>`SELECT * FROM game.referral_campaigns WHERE campaign_id = ${b.campaign_id}`;
    if (!running(c ?? null, now)) return { state: 'INACTIVE' as const };
    const progress = await collectProgress(tx, cfg, b, c!, now);
    const windowOver = now > b.bound_at.getTime() + c!.qualify_window_days * DAY;
    if (progress.games < c!.qualify_min_games || progress.days < c!.qualify_min_days)
      return { state: 'PENDING' as const, ...progress, ...(windowOver && { reason: 'WINDOW_ENDED' as const }) };
    const [invitee] = await tx<
      { is_guest: boolean }[]
    >`SELECT is_guest FROM game.profiles WHERE user_id = ${inviteeId}`;
    if (invitee?.is_guest) return { state: 'PENDING' as const, ...progress, reason: 'LINK_REQUIRED' as const };
    // velocity: many players bound to one inviter within a day of this binding goes to a person, never auto-paid
    const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM game.referral_bindings
      WHERE inviter_id = ${b.inviter_id} AND campaign_id = ${c!.campaign_id}
        AND bound_at > ${new Date(b.bound_at.getTime() - DAY)} AND bound_at <= ${new Date(b.bound_at.getTime() + DAY)}`;
    if (n > c!.review_binds_per_day) {
      await tx`UPDATE game.referral_bindings SET status = 'REVIEW' WHERE invitee_id = ${inviteeId}`;
      await tx`INSERT INTO game.referral_reviews (case_id, invitee_id, reason, detail, created_at)
               VALUES (${newId()}, ${inviteeId}, 'VELOCITY', ${tx.json({ bindsNearby: n, limit: c!.review_binds_per_day })},
                       ${new Date(now)})
               ON CONFLICT DO NOTHING`;
      return { state: 'REVIEW' as const };
    }
    return { state: 'QUALIFIED' as const, rewards: await qualify(tx, c!, b, now) };
  });
}

/** What each reward mail of the campaign holds, so the page can show the prize instead of only its number. */
async function rewardContents(sql: Sql, c: Campaign) {
  const ids = [c.invitee_mail_campaign, ...c.milestones.map((m) => m.mailCampaignId)].filter((x) => x !== null);
  const mails = await sql<{ campaign_id: string; coins: number; credits: number; gems: number; items: string[] }[]>`
    SELECT campaign_id, coins, credits, gems, items FROM game.mail_campaigns WHERE campaign_id = ANY(${ids}::uuid[])`;
  const wanted = [...new Set(mails.flatMap((m) => m.items))];
  const releaseId = wanted.length ? await activeReleaseId(sql) : null;
  const named = new Map((releaseId ? await describeItems(sql, releaseId, wanted) : []).map((i) => [i.itemId, i]));
  return new Map(
    mails.map((m) => [
      m.campaign_id,
      { coins: m.coins, credits: m.credits, gems: m.gems, items: m.items.flatMap((id) => named.get(id) ?? []) },
    ]),
  );
}

/** The prizes of a campaign are the same for everybody who opens the page. */
const prizeCache = new SharedCache<Awaited<ReturnType<typeof rewardContents>>>(60_000, 4);

/**
 * What the activity page shows. The caller's own open binding and milestones are settled first (lazy, idempotent), but
 * only when there is one to settle: for nearly every player this page is a handful of reads and no transaction.
 */
export async function referralStatus(sql: Sql, cfg: GameConfig, p: ProfileRow, now: number) {
  const code = await ensureFriendCode(sql, p.user_id);
  const c = await liveCampaign(sql);
  const readBinding = async () =>
    (
      await sql<{ nickname: string; status: string; bound_at: Date }[]>`
      SELECT CASE WHEN pr.deleted_at IS NULL THEN pr.nickname ELSE '已刪除玩家' END AS nickname, b.status, b.bound_at
      FROM game.referral_bindings b JOIN game.profiles pr ON pr.user_id = b.inviter_id
      WHERE b.invitee_id = ${p.user_id}`
    )[0];
  let binding = await readBinding();
  let mine: Evaluation = { state: 'NONE' };
  if (binding?.status === 'PENDING') {
    mine = await evaluate(sql, cfg, p.user_id, now);
    if (mine.state === 'QUALIFIED' || mine.state === 'REVIEW') binding = await readBinding();
  }
  const w = bindWindow(cfg, p, !!binding, now);
  const invitees = c
    ? await sql<{ nickname: string; status: string; bound_at: Date; linked: boolean; games: number; days: number }[]>`
        SELECT CASE WHEN pr.deleted_at IS NULL THEN pr.nickname ELSE '已刪除玩家' END AS nickname, b.status, b.bound_at, NOT pr.is_guest AS linked,
               (SELECT count(*)::int FROM game.referral_progress g WHERE g.invitee_id = b.invitee_id) AS games,
               (SELECT count(DISTINCT day_key)::int FROM game.referral_progress g WHERE g.invitee_id = b.invitee_id) AS days
        FROM game.referral_bindings b JOIN game.profiles pr ON pr.user_id = b.invitee_id
        WHERE b.inviter_id = ${p.user_id} AND b.campaign_id = ${c.campaign_id}
        ORDER BY b.bound_at DESC LIMIT ${INVITEES_SHOWN}`
    : [];
  const qualified = invitees.filter((i) => i.status === 'QUALIFIED').length;
  const readRewards = async () =>
    c
      ? [
          ...(await sql<{ reward_key: string; created_at: Date }[]>`
          SELECT reward_key, created_at FROM game.referral_rewards WHERE campaign_id = ${c.campaign_id} AND user_id = ${p.user_id}`),
        ]
      : [];
  let rewards = await readRewards();
  const owed = (m: { count: number }) =>
    (qualified >= m.count || invitees.length === INVITEES_SHOWN) &&
    m.count <= c!.max_rewarded_invites &&
    !rewards.some((r) => r.reward_key === `MILESTONE:${m.count}`);
  if (running(c, now) && !p.is_guest && c!.milestones.some(owed)) {
    await sql.begin((tx) => grantMilestones(tx, c!, p.user_id, now));
    rewards = await readRewards();
  }
  const prizes = c ? await prizeCache.get(`${c.campaign_id}|${c.revision}`, now, () => rewardContents(sql, c)) : null;
  return {
    code,
    display: formatFriendCode(code),
    linked: !p.is_guest,
    campaign: c
      ? {
          campaignId: c.campaign_id,
          title: c.title,
          rulesText: c.rules_text,
          status: running(c, now) ? 'ACTIVE' : c.status === 'SUSPENDED' ? 'PAUSED' : 'NOT_STARTED',
          startsAt: c.starts_at.toISOString(),
          endsAt: c.ends_at.toISOString(),
          qualify: { games: c.qualify_min_games, days: c.qualify_min_days, windowDays: c.qualify_window_days },
          maxRewardedInvites: c.max_rewarded_invites,
          inviteeReward: !!c.invitee_mail_campaign,
          inviteePrize: prizes?.get(c.invitee_mail_campaign ?? '') ?? null,
          milestones: c.milestones.map((m) => ({
            count: m.count,
            prize: prizes?.get(m.mailCampaignId) ?? null,
            reached: Math.min(qualified, c.max_rewarded_invites) >= m.count,
            granted: rewards.some((r) => r.reward_key === `MILESTONE:${m.count}`),
          })),
        }
      : null,
    invited: invitees.length,
    qualified,
    records: invitees.map((i) => ({
      nickname: i.nickname,
      status: i.status,
      boundAt: i.bound_at.toISOString(),
      linked: i.linked,
      games: i.games,
      days: i.days,
    })),
    myInviter: binding
      ? {
          nickname: binding.nickname,
          status: binding.status,
          boundAt: binding.bound_at.toISOString(),
          progress:
            mine.state === 'PENDING' ? { games: mine.games, days: mine.days, reason: mine.reason ?? null } : null,
          rewarded: rewards.some((r) => r.reward_key === 'INVITEE'),
        }
      : null,
    canBind: { allowed: !w.refusal, reason: w.refusal, deadline: w.deadline.toISOString() },
  };
}

// ---------------------------------------------------------------- CMS: drafts, activation, review
async function activeStaff(sql: AnySql, userId: string) {
  const [s] = await sql<{ role: string }[]>`SELECT role FROM ops.staff WHERE user_id = ${userId}::uuid AND active`;
  if (!s) throw new ApiError('FORBIDDEN', 'not an active staff member');
  return s.role;
}

export async function upsertDraft(sql: Sql, d: ReferralDraft) {
  const role = await activeStaff(sql, d.editedBy);
  return sql.begin(async (tx) => {
    const [cur] = await tx<{ status: string }[]>`
      SELECT status FROM game.referral_campaigns WHERE campaign_id = ${d.campaignId} FOR UPDATE`;
    if (cur && cur.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${cur.status}; make a new one`);
    const v = [
      d.title,
      d.rulesText,
      new Date(d.startsAt),
      new Date(d.endsAt),
      d.qualifyMinGames,
      d.qualifyMinDays,
      d.qualifyWindowDays,
      d.maxRewardedInvites,
      d.reviewBindsPerDay,
      d.inviteeMailCampaign,
    ] as const;
    if (cur)
      await tx`
        UPDATE game.referral_campaigns SET title = ${v[0]}, rules_text = ${v[1]}, starts_at = ${v[2]}, ends_at = ${v[3]},
          qualify_min_games = ${v[4]}, qualify_min_days = ${v[5]}, qualify_window_days = ${v[6]},
          max_rewarded_invites = ${v[7]}, review_binds_per_day = ${v[8]}, invitee_mail_campaign = ${v[9]},
          milestones = ${tx.json(d.milestones)}, revision = revision + 1
        WHERE campaign_id = ${d.campaignId}`;
    else
      await tx`
        INSERT INTO game.referral_campaigns (campaign_id, title, rules_text, starts_at, ends_at, qualify_min_games,
          qualify_min_days, qualify_window_days, max_rewarded_invites, review_binds_per_day, invitee_mail_campaign,
          milestones, created_by)
        VALUES (${d.campaignId}, ${v[0]}, ${v[1]}, ${v[2]}, ${v[3]}, ${v[4]}, ${v[5]}, ${v[6]}, ${v[7]}, ${v[8]},
          ${v[9]}, ${tx.json(d.milestones)}, ${d.editedBy})`;
    const [r] = await tx<{ revision: number }[]>`
      SELECT revision FROM game.referral_campaigns WHERE campaign_id = ${d.campaignId}`;
    await tx`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id)
             VALUES (${d.editedBy}, ${role}, 'referral_draft', ${d.campaignId}, ${tx.json({ revision: r!.revision })}, ${newId()})`;
    return { campaignId: d.campaignId, status: 'DRAFT', revision: r!.revision };
  });
}

interface MailSummary {
  campaignId: string;
  title: string;
  coins: number;
  credits: number;
  gems: number;
  items: number;
  budgetCoins: number | null;
  budgetCredits: number | null;
  budgetGems: number | null;
}

const rewardLine = (m: MailSummary) =>
  `${m.coins} coins, ${m.credits} credits, ${m.gems} gems, ${m.items} items (budget coins ${m.budgetCoins ?? '-'}, credits ${m.budgetCredits ?? '-'}, gems ${m.budgetGems ?? '-'})`;

/** Check a reward mail for activation and describe it for the approver. */
async function rewardMailFacts(sql: AnySql, mailId: string, now: number): Promise<MailSummary> {
  const [m] = await sql<
    {
      title: string;
      kind: string;
      status: string;
      audience: string;
      coins: number;
      credits: number;
      gems: number;
      items: number;
      budget_coins: string | null;
      budget_credits: string | null;
      budget_gems: string | null;
      expires_at: Date | null;
    }[]
  >`
    SELECT title, kind, status, audience, coins, credits, gems,
           jsonb_array_length(items)::int AS items,
           budget_coins::text AS budget_coins, budget_credits::text AS budget_credits,
           budget_gems::text AS budget_gems, expires_at
    FROM game.mail_campaigns c WHERE campaign_id = ${mailId}::uuid`;
  const bad = (why: string) => {
    throw new ApiError('VALIDATION_FAILED', `reward mail ${mailId} ${why}`);
  };
  if (!m) bad('does not exist');
  if (m!.status !== 'PUBLISHED') bad('is not published');
  if (m!.audience !== 'USER_LIST') bad('must use the USER_LIST audience');
  if (m!.kind !== 'EVENT_REWARD') bad('must be an EVENT_REWARD mail');
  if (m!.coins === 0 && m!.credits === 0 && m!.gems === 0 && m!.items === 0) bad('has no reward');
  if (m!.coins > 0 && m!.budget_coins === null) bad('needs a coin budget');
  if (m!.credits > 0 && m!.budget_credits === null) bad('needs a credit budget');
  if (m!.gems > 0 && m!.budget_gems === null) bad('needs a 汪鑽 budget');
  if (m!.expires_at && m!.expires_at.getTime() <= now) bad('has expired');
  return {
    campaignId: mailId,
    title: m!.title,
    coins: m!.coins,
    credits: m!.credits,
    gems: m!.gems,
    items: m!.items,
    budgetCoins: m!.budget_coins === null ? null : Number(m!.budget_coins),
    budgetCredits: m!.budget_credits === null ? null : Number(m!.budget_credits),
    budgetGems: m!.budget_gems === null ? null : Number(m!.budget_gems),
  };
}

/** The facts an approver sees for referral_activate, read from the stored draft (never from the CMS form). */
export async function activationFacts(sql: AnySql, campaignId: string, now: number) {
  const [c] = await sql<Campaign[]>`SELECT * FROM game.referral_campaigns WHERE campaign_id = ${campaignId}::uuid`;
  if (!c) throw new ApiError('NOT_FOUND', 'referral campaign not found');
  if (c.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
  if (c.ends_at.getTime() <= now) throw new ApiError('EXPIRED', 'campaign has already ended');
  const milestones = ReferralMilestonesZ.parse(c.milestones);
  const facts: Record<string, string | number | boolean> = {
    revision: c.revision,
    title: c.title,
    startsAt: c.starts_at.toISOString(),
    endsAt: c.ends_at.toISOString(),
    qualifyMinGames: c.qualify_min_games,
    qualifyMinDays: c.qualify_min_days,
    qualifyWindowDays: c.qualify_window_days,
    maxRewardedInvites: c.max_rewarded_invites,
    reviewBindsPerDay: c.review_binds_per_day,
  };
  if (c.invitee_mail_campaign) {
    const m = await rewardMailFacts(sql, c.invitee_mail_campaign, now);
    facts.inviteeMail = m.campaignId;
    facts.inviteeReward = rewardLine(m);
  }
  for (const ms of milestones) {
    const m = await rewardMailFacts(sql, ms.mailCampaignId, now);
    facts[`milestone${ms.count}`] = rewardLine(m);
  }
  return facts;
}

export async function executeActivate(
  tx: TxSql,
  campaignId: string,
  approved: Record<string, unknown>,
  requestId: string,
  now: number,
) {
  const [c] = await tx<{ status: string; revision: number; ends_at: Date }[]>`
    SELECT status, revision, ends_at FROM game.referral_campaigns WHERE campaign_id = ${campaignId}::uuid FOR UPDATE`;
  if (!c) throw new ApiError('NOT_FOUND', 'referral campaign not found');
  if (c.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
  if (c.revision !== Number(approved.revision))
    throw new ApiError('CONFLICT', 'draft changed after the activation request; request again');
  if (c.ends_at.getTime() <= now) throw new ApiError('EXPIRED', 'campaign has already ended');
  // the reward mails are checked again: one may have been cancelled since the request
  await activationFacts(tx, campaignId, now);
  if (await liveCampaign(tx)) throw new ApiError('INVALID_STATE', 'another referral campaign is running; end it first');
  await tx`UPDATE game.referral_campaigns SET status = 'ACTIVE', activate_request = ${requestId}, activated_at = ${new Date(now)}
           WHERE campaign_id = ${campaignId}::uuid`;
  return { campaignId, status: 'ACTIVE', revision: c.revision };
}

/** Suspend (kill switch), resume or end. Ending is final. */
export async function executeStatus(tx: TxSql, campaignId: string, to: 'SUSPENDED' | 'ACTIVE' | 'ENDED', now: number) {
  const [c] = await tx<{ status: string }[]>`
    SELECT status FROM game.referral_campaigns WHERE campaign_id = ${campaignId}::uuid FOR UPDATE`;
  if (!c) throw new ApiError('NOT_FOUND', 'referral campaign not found');
  if (c.status === to) return { campaignId, status: to };
  const allowed =
    (to === 'SUSPENDED' && c.status === 'ACTIVE') ||
    (to === 'ACTIVE' && c.status === 'SUSPENDED') ||
    (to === 'ENDED' && (c.status === 'ACTIVE' || c.status === 'SUSPENDED'));
  if (!allowed) throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
  await tx`UPDATE game.referral_campaigns SET status = ${to}, ended_at = ${to === 'ENDED' ? new Date(now) : null}
           WHERE campaign_id = ${campaignId}::uuid`;
  return { campaignId, status: to };
}

export async function reviewFacts(sql: AnySql, caseId: string) {
  const [r] = await sql<{ status: string; reason: string; detail: unknown; inviter: string; invitee: string }[]>`
    SELECT v.status, v.reason, v.detail, pi.nickname AS inviter, pe.nickname AS invitee
    FROM game.referral_reviews v JOIN game.referral_bindings b USING (invitee_id)
    JOIN game.profiles pi ON pi.user_id = b.inviter_id JOIN game.profiles pe ON pe.user_id = b.invitee_id
    WHERE v.case_id = ${caseId}::uuid`;
  if (!r) throw new ApiError('NOT_FOUND', 'review case not found');
  if (r.status !== 'OPEN') throw new ApiError('INVALID_STATE', `case is ${r.status}`);
  return { reason: r.reason, inviter: r.inviter, invitee: r.invitee, detail: JSON.stringify(r.detail).slice(0, 200) };
}

/** Decide a review case: approve pays as a normal qualification, reject closes the binding without rewards. */
export async function executeReview(tx: TxSql, caseId: string, approve: boolean, staffId: string, now: number) {
  const [v] = await tx<{ invitee_id: string; status: string }[]>`
    SELECT invitee_id, status FROM game.referral_reviews WHERE case_id = ${caseId}::uuid FOR UPDATE`;
  if (!v) throw new ApiError('NOT_FOUND', 'review case not found');
  if (v.status !== 'OPEN') throw new ApiError('INVALID_STATE', `case is ${v.status}`);
  const [b] = await tx<Binding[]>`
    SELECT invitee_id, inviter_id, campaign_id, bound_at, status FROM game.referral_bindings
    WHERE invitee_id = ${v.invitee_id} FOR UPDATE`;
  const [c] = b?.campaign_id
    ? await tx<Campaign[]>`SELECT * FROM game.referral_campaigns WHERE campaign_id = ${b.campaign_id}`
    : [];
  // approving pays at once, so it needs the campaign running (resume it first); rejecting never pays
  if (approve && b?.status === 'REVIEW' && !running(c ?? null, now))
    throw new ApiError('INVALID_STATE', 'the referral campaign is not running; resume it before approving');
  await tx`UPDATE game.referral_reviews SET status = ${approve ? 'APPROVED' : 'REJECTED'}, decided_at = ${new Date(now)},
             decided_by = ${staffId} WHERE case_id = ${caseId}::uuid`;
  if (!b || b.status !== 'REVIEW') return { caseId, decided: approve ? 'APPROVED' : 'REJECTED', paid: false };
  if (!approve) {
    await tx`UPDATE game.referral_bindings SET status = 'REJECTED' WHERE invitee_id = ${b.invitee_id}`;
    return { caseId, decided: 'REJECTED', paid: false };
  }
  return { caseId, decided: 'APPROVED', paid: true, rewards: await qualify(tx, c!, b, now) };
}

/** CMS: campaign numbers (no player names). */
export async function campaignStats(sql: AnySql, campaignId: string, now: number) {
  const [c] = await sql<{ status: string; revision: number }[]>`
    SELECT status, revision FROM game.referral_campaigns WHERE campaign_id = ${campaignId}::uuid`;
  if (!c) throw new ApiError('NOT_FOUND', 'referral campaign not found');
  const byStatus = await sql<{ status: string; n: number }[]>`
    SELECT status, count(*)::int AS n FROM game.referral_bindings WHERE campaign_id = ${campaignId}::uuid GROUP BY status`;
  const rewards = await sql<{ reward_key: string; n: number }[]>`
    SELECT reward_key, count(*)::int AS n FROM game.referral_rewards WHERE campaign_id = ${campaignId}::uuid GROUP BY reward_key`;
  const [{ day, reviews } = { day: 0, reviews: 0 }] = await sql<{ day: number; reviews: number }[]>`
    SELECT (SELECT count(*)::int FROM game.referral_bindings WHERE campaign_id = ${campaignId}::uuid
              AND bound_at > ${new Date(now - DAY)}) AS day,
           (SELECT count(*)::int FROM game.referral_reviews v JOIN game.referral_bindings b USING (invitee_id)
              WHERE b.campaign_id = ${campaignId}::uuid AND v.status = 'OPEN') AS reviews`;
  return {
    status: c.status,
    revision: c.revision,
    bindings: Object.fromEntries(byStatus.map((r) => [r.status, r.n])),
    rewards: Object.fromEntries(rewards.map((r) => [r.reward_key, r.n])),
    bindsLast24h: day,
    openReviews: reviews,
  };
}

export async function openReviews(sql: AnySql, limit = 100) {
  const rows = await sql<
    { case_id: string; reason: string; detail: unknown; created_at: Date; inviter: string; invitee: string }[]
  >`
    SELECT v.case_id, v.reason, v.detail, v.created_at, pi.nickname AS inviter, pe.nickname AS invitee
    FROM game.referral_reviews v JOIN game.referral_bindings b USING (invitee_id)
    JOIN game.profiles pi ON pi.user_id = b.inviter_id JOIN game.profiles pe ON pe.user_id = b.invitee_id
    WHERE v.status = 'OPEN' ORDER BY v.created_at LIMIT ${limit}`;
  return {
    cases: rows.map((r) => ({
      caseId: r.case_id,
      reason: r.reason,
      detail: r.detail,
      createdAt: r.created_at.toISOString(),
      inviter: r.inviter,
      invitee: r.invitee,
    })),
  };
}

/** Scheduler: end campaigns past their end and evaluate a bounded batch of open bindings. */
export async function referralTick(sql: Sql, cfg: GameConfig, now: number, limit = 200) {
  const ended = await sql`
    UPDATE game.referral_campaigns SET status = 'ENDED', ended_at = ${new Date(now)}
    WHERE status IN ('ACTIVE', 'SUSPENDED') AND ends_at <= ${new Date(now)}`;
  if (!cfg.flags.referrals) return { ended: ended.count, evaluated: 0 };
  const open = await sql<{ invitee_id: string }[]>`
    SELECT b.invitee_id FROM game.referral_bindings b JOIN game.referral_campaigns c USING (campaign_id)
    WHERE b.status = 'PENDING' AND c.status = 'ACTIVE'
      AND b.bound_at > ${new Date(now)} - make_interval(days => c.qualify_window_days + 1)
    ORDER BY b.bound_at LIMIT ${limit}`;
  let qualified = 0;
  for (const o of open) if ((await evaluate(sql, cfg, o.invitee_id, now)).state === 'QUALIFIED') qualified++;
  return { ended: ended.count, evaluated: open.length, qualified };
}
