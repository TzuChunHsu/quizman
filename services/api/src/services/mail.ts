/**
 * Official mailbox (NEW-MAIL-01..06, migration 0020). Campaigns are written as drafts by the CMS, published only
 * through the admin action mail_publish (request → approval → execute → audit), and shown to players lazily.
 *
 * Money rules:
 * - Attachments are 柯基幣 (coins) and, from migration 0053 (V8), 汪鑽 (gems) through wallet.credit, and 靈感 (play
 *   credits) through grantCredits.
 * - One claim per player per campaign: the mail_state row is locked, and both ledgers dedupe on
 *   (MAIL_REWARD, per-player source id), so even a lost response or a second device cannot pay twice.
 * - Credits over the caps wait in economy.pending_entitlements (the same rule as every other credit grant).
 * - Guests can read NOTICE_ALL mail but never receive attachments (guest policy C keeps admin-sent value for
 *   registered players until the Owner decides otherwise, docs/GUEST_POLICY.md).
 * - V2 (migration 0050): a campaign may carry a total budget. Claims of a budgeted campaign are serialised on its
 *   game.mail_campaign_spend row, so the budget holds however many players claim at once.
 * - A code redeemed on the website (migration 0076) is a mail of one player, kept in game.redemption_mail. It has no
 *   campaign and no end date, and its claim pays through the redemption service under the redemption's own id.
 */
import type { Sql, TxSql } from '@ka/db';
import {
  ApiError,
  MAIL_LIMITS,
  type GameConfig,
  type MailDraft,
  type MailHistoryItemDto,
  type MailItemDto,
} from '@ka/shared';
import { newId } from '../lib/ids';
import { ensureCreditState, grantCredits, policyFrom } from './credits';
import type { ProfileRow } from './profiles';
import { activeReleaseId, assertGrantableItems, describeItems, grantItems, type ItemGrant } from './reward-grant';

import { payRedemption } from './redemption';
import { redemptionMailPresent } from './schema-caps';
import { credit, ensureWallets } from './wallet';

export const MAIL_SOURCE = 'MAIL_REWARD';
export const MAIL_PAGE = 100;
export const MAIL_HISTORY_PAGE = 30;
const REDEMPTION_MAIL_BODY = '你在官網領的活動獎勵。';

type Kind = MailItemDto['kind'];
interface Row {
  campaign_id: string;
  kind: Kind;
  title: string;
  body: string;
  coins: number;
  credits: number;
  /** V8 汪鑽 per player (migration 0053; 0 before it) */
  gems: number;
  /** V7 cosmetic item ids (migration 0052; [] before it) */
  items: string[];
  starts_at: Date | null;
  published_at: Date;
  expires_at: Date | null;
  read_at: Date | null;
  claimed_at: Date | null;
  claim_result: unknown;
}

/** Per-player source id: economy.pending_entitlements is unique on (source_type, source_id) across all players. */
const sourceId = (campaignId: string, userId: string) => `${campaignId}:${userId}`;

// ---------------------------------------------------------------- CMS drafts

export async function upsertDraft(sql: Sql, d: MailDraft) {
  const [staff] = await sql`SELECT 1 FROM ops.staff WHERE user_id = ${d.editedBy}::uuid AND active`;
  if (!staff) throw new ApiError('FORBIDDEN', 'not an active staff member');

  const cohort = d.audience === 'COHORT' ? d.cohort : null;

  if (d.items.length) {
    const releaseId = await activeReleaseId(sql);
    if (!releaseId) throw new ApiError('FEATURE_UNAVAILABLE', 'no published release');
    await assertGrantableItems(sql, releaseId, d.items);
  }
  return sql.begin(async (tx) => {
    const [cur] = await tx<{ status: string; revision: number }[]>`
      SELECT status, revision FROM game.mail_campaigns WHERE campaign_id = ${d.campaignId} FOR UPDATE`;
    if (cur && cur.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${cur.status}; make a new one`);
    const ts = (v: string | null) => (v ? new Date(v) : null);
    // V2 columns are written in the same statement as the audience, so the COHORT check sees them together
    const extra = {
      cohort_joined_from: ts(cohort?.joinedFrom ?? null),
      cohort_joined_to: ts(cohort?.joinedTo ?? null),
      cohort_min_level: cohort?.minLevel ?? null,
      budget_coins: d.budgetCoins,
      budget_credits: d.budgetCredits,
    };
    if (cur) {
      await tx`
        UPDATE game.mail_campaigns SET kind = ${d.kind}, title = ${d.title}, body = ${d.body}, coins = ${d.coins},
          credits = ${d.credits}, audience = ${d.audience}, audience_cutoff = ${ts(d.audienceCutoff)},
          starts_at = ${ts(d.startsAt)}, expires_at = ${ts(d.expiresAt)}, revision = revision + 1
          , items = ${tx.json(d.items)}
          , gems = ${d.gems}, budget_gems = ${d.budgetGems}
          ${
            extra
              ? tx`, cohort_joined_from = ${extra.cohort_joined_from}, cohort_joined_to = ${extra.cohort_joined_to},
                  cohort_min_level = ${extra.cohort_min_level}, budget_coins = ${extra.budget_coins},
                  budget_credits = ${extra.budget_credits}`
              : tx``
          }
        WHERE campaign_id = ${d.campaignId}`;
      await tx`DELETE FROM game.mail_recipients WHERE campaign_id = ${d.campaignId}`;
    } else {
      await tx`
        INSERT INTO game.mail_campaigns ${tx({
          campaign_id: d.campaignId,
          kind: d.kind,
          title: d.title,
          body: d.body,
          coins: d.coins,
          credits: d.credits,
          audience: d.audience,
          audience_cutoff: ts(d.audienceCutoff),
          starts_at: ts(d.startsAt),
          expires_at: ts(d.expiresAt),
          created_by: d.editedBy,
          ...extra,
          ...{ items: tx.json(d.items) },
          ...{ gems: d.gems, budget_gems: d.budgetGems },
        })}`;
    }
    const ids = [...new Set(d.recipients)];
    if (ids.length) {
      const found = await tx<{ user_id: string; is_guest: boolean }[]>`
        SELECT user_id, is_guest FROM game.profiles WHERE user_id = ANY(${ids}::uuid[]) AND deleted_at IS NULL`;
      if (found.length !== ids.length) throw new ApiError('VALIDATION_FAILED', 'some recipients are not players');
      await tx`INSERT INTO game.mail_recipients (campaign_id, user_id) SELECT ${d.campaignId}::uuid, unnest(${ids}::uuid[])`;
    }
    const [row] = await tx<{ revision: number }[]>`
      SELECT revision FROM game.mail_campaigns WHERE campaign_id = ${d.campaignId}`;
    return { campaignId: d.campaignId, status: 'DRAFT', revision: row!.revision, recipients: ids.length };
  });
}

// ---------------------------------------------------------------- admin actions (called from admin.ts)

export interface MailPublishParams extends Record<string, string | number | boolean> {
  revision: number;
  coins: number;
  credits: number;
  audience: string;
  recipients: number;
}

/** The V2 facts of a campaign (migration 0050), read through to_jsonb so they read as null before it. */
interface V2Facts {
  cohort_joined_from: string | null;
  cohort_joined_to: string | null;
  cohort_min_level: number | null;
  budget_coins: number | null;
  budget_credits: number | null;
  gems: number;
  budget_gems: number | null;
}
const v2Facts = (sql: Sql | TxSql) => sql`
  (to_jsonb(c)->>'cohort_joined_from') AS cohort_joined_from, (to_jsonb(c)->>'cohort_joined_to') AS cohort_joined_to,
  (to_jsonb(c)->>'cohort_min_level')::int AS cohort_min_level, (to_jsonb(c)->>'budget_coins')::bigint AS budget_coins,
  (to_jsonb(c)->>'budget_credits')::bigint AS budget_credits, coalesce((to_jsonb(c)->>'gems')::int, 0) AS gems,
  (to_jsonb(c)->>'budget_gems')::bigint AS budget_gems`;
const isoOrNull = (v: string | null) => (v ? new Date(v).toISOString() : null);

/**
 * The facts approvers sign off on, read from the draft by the server — never taken from the request form. The
 * targeting and budget are only added when used, so a V1 request looks exactly as before.
 */
export async function publishFacts(sql: Sql | TxSql, campaignId: string): Promise<MailPublishParams> {
  const [c] = await sql<
    ({
      status: string;
      revision: number;
      coins: number;
      credits: number;
      audience: string;
      item_count: number;
    } & V2Facts)[]
  >`
    SELECT c.status, c.revision, c.coins, c.credits, c.audience, ${v2Facts(sql)},
      coalesce(jsonb_array_length(to_jsonb(c)->'items'), 0)::int AS item_count
    FROM game.mail_campaigns c WHERE c.campaign_id = ${campaignId}::uuid`;
  if (!c) throw new ApiError('NOT_FOUND', 'mail campaign not found');
  if (c.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
  const [{ n } = { n: 0 }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.mail_recipients WHERE campaign_id = ${campaignId}::uuid`;
  const facts: MailPublishParams = {
    revision: c.revision,
    coins: c.coins,
    credits: c.credits,
    audience: c.audience,
    recipients: n,
  };
  // V7: the approver sees how many cosmetics go with the mail; absent when there are none, as before 0052
  if (c.item_count > 0) facts.items = c.item_count;
  if (c.budget_coins !== null) facts.budgetCoins = Number(c.budget_coins);
  if (c.budget_credits !== null) facts.budgetCredits = Number(c.budget_credits);
  // V8: gems only appear when attached, so a request without gems looks exactly as before 0053
  if (c.gems > 0) facts.gems = c.gems;
  if (c.budget_gems !== null) facts.budgetGems = Number(c.budget_gems);
  if (c.audience === 'COHORT') {
    const from = isoOrNull(c.cohort_joined_from);
    const to = isoOrNull(c.cohort_joined_to);
    if (from) facts.joinedFrom = from;
    if (to) facts.joinedTo = to;
    if (c.cohort_min_level !== null) facts.minLevel = c.cohort_min_level;
  }
  return facts;
}

/**
 * Approvals for mail_publish, from the server-read facts. Any mail goes out to real players, so even a notice needs a
 * second person; small targeted compensation needs one approver, anything sent to every player with value needs two.
 */
export function mailApprovals(p: Record<string, unknown>): number {
  const coins = Number(p.coins ?? 0);
  const credits = Number(p.credits ?? 0);
  const gems = Number(p.gems ?? 0);
  if (coins > MAIL_LIMITS.coins || credits > MAIL_LIMITS.credits || gems > MAIL_LIMITS.gems)
    throw new ApiError('VALIDATION_FAILED', 'attachment over the hard limit');
  const reward = coins > 0 || credits > 0 || gems > 0 || Number(p.items ?? 0) > 0;
  if (!reward) return 1;
  if (p.audience === 'USER_LIST' && Number(p.recipients ?? 0) <= 50 && coins <= 500 && credits <= 3 && gems <= 30)
    return 1;
  return 2;
}

export async function executePublish(
  tx: TxSql,
  campaignId: string,
  approved: Record<string, unknown>,
  requestId: string,
  now: number,
) {
  const [c] = await tx<{ status: string; revision: number; expires_at: Date | null }[]>`
    SELECT status, revision, expires_at FROM game.mail_campaigns WHERE campaign_id = ${campaignId}::uuid FOR UPDATE`;
  if (!c) throw new ApiError('NOT_FOUND', 'mail campaign not found');
  if (c.status !== 'DRAFT') throw new ApiError('INVALID_STATE', `campaign is ${c.status}`);
  // an edit between request and approval would send something nobody approved
  if (c.revision !== Number(approved.revision))
    throw new ApiError('CONFLICT', 'draft changed after the publish request; request again');
  if (c.expires_at && c.expires_at.getTime() <= now) throw new ApiError('EXPIRED', 'campaign has already expired');
  // a large payout (TIMELOCK) fixed its audience when it was proposed, so the count the Owner saw is the count paid
  const cutoff = typeof approved.cutoff === 'string' ? new Date(approved.cutoff) : new Date(now);
  await tx`UPDATE game.mail_campaigns SET status = 'PUBLISHED', publish_request = ${requestId}, published_at = ${new Date(now)},
             audience_cutoff = coalesce(audience_cutoff, ${cutoff})
           WHERE campaign_id = ${campaignId}::uuid`;
  return { campaignId, status: 'PUBLISHED', revision: c.revision };
}

/**
 * COHORT membership of profile `p` for campaign `c` (migration 0050): registered, joined inside the window, level at
 * least the minimum. Read through to_jsonb so the query still parses before the migration (no COHORT rows exist then).
 */
const cohortMatch = (sql: Sql | TxSql) => sql`
  NOT p.is_guest
  AND p.created_at >= coalesce((to_jsonb(c)->>'cohort_joined_from')::timestamptz, '-infinity'::timestamptz)
  AND p.created_at < coalesce((to_jsonb(c)->>'cohort_joined_to')::timestamptz, 'infinity'::timestamptz)
  AND p.level >= coalesce((to_jsonb(c)->>'cohort_min_level')::int, 1)`;

/**
 * The players a draft would reach if published with this cutoff: the same rule as visible() below, counted. Used by
 * the large-payout preview, whose count becomes the payout's hard cap (params.maxClaims).
 */
export async function eligibleAt(
  sql: Sql | TxSql,
  campaignId: string,
  cutoff: Date,
): Promise<{ players: number; sample: string[] }> {
  const rows = await sql<{ nickname: string; n: number }[]>`
    SELECT p.nickname, count(*) OVER ()::int AS n
    FROM game.mail_campaigns c JOIN game.profiles p ON p.deleted_at IS NULL
    WHERE c.campaign_id = ${campaignId}::uuid
      AND ((c.audience = 'ALL_REGISTERED' AND NOT p.is_guest AND p.created_at <= ${cutoff})
           OR (c.audience = 'ALL_PLAYERS' AND p.created_at <= ${cutoff}
               AND (NOT p.is_guest
                    -- first finished run, kept on the profile because runs are deleted after retention (0031,
                    -- read through to_jsonb so this also works before the column exists)
                    OR (to_jsonb(p)->>'first_finished_run_at')::timestamptz <= ${cutoff}
                    OR EXISTS (
                 SELECT 1 FROM game.solo_runs sr
                 WHERE sr.user_id = p.user_id AND sr.state = 'FINISHED' AND sr.started_at <= ${cutoff})))
           OR (c.audience = 'USER_LIST' AND EXISTS (
                 SELECT 1 FROM game.mail_recipients r WHERE r.campaign_id = c.campaign_id AND r.user_id = p.user_id))
           OR c.audience = 'NOTICE_ALL'
           OR (c.audience = 'COHORT' AND p.created_at <= ${cutoff} AND ${cohortMatch(sql)}))
    ORDER BY p.created_at, p.user_id
    LIMIT 5`;
  return { players: rows[0]?.n ?? 0, sample: rows.map((r) => r.nickname) };
}

/** Cancelling hides the mail and stops new claims; rewards already claimed stay (they are in the ledgers). */
export async function executeCancel(tx: TxSql, campaignId: string, now: number) {
  const [c] = await tx<{ status: string }[]>`
    SELECT status FROM game.mail_campaigns WHERE campaign_id = ${campaignId}::uuid FOR UPDATE`;
  if (!c) throw new ApiError('NOT_FOUND', 'mail campaign not found');
  if (c.status === 'CANCELLED') return { campaignId, status: 'CANCELLED', claimed: await claimedCount(tx, campaignId) };
  if (c.status === 'DRAFT') {
    // a draft never reached anyone; it still needs publish_request to leave DRAFT, so record the cancel there
    throw new ApiError('INVALID_STATE', 'campaign is still a draft; delete it in the CMS instead');
  }
  await tx`UPDATE game.mail_campaigns SET status = 'CANCELLED', cancelled_at = ${new Date(now)} WHERE campaign_id = ${campaignId}::uuid`;
  return { campaignId, status: 'CANCELLED', claimed: await claimedCount(tx, campaignId) };
}

async function claimedCount(tx: TxSql, campaignId: string) {
  const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.mail_state WHERE campaign_id = ${campaignId}::uuid AND claimed_at IS NOT NULL`;
  return n;
}

/**
 * CMS status view and report of one campaign (counts and totals only, no player ids). For a draft, `eligible` is the
 * preview: how many players it would reach if published now and the most it could pay out.
 */
export async function campaignStats(sql: Sql, campaignId: string, now = Date.now()) {
  const [c] = await sql<
    ({
      status: string;
      revision: number;
      published_at: Date | null;
      audience_cutoff: Date | null;
      coins: number;
      credits: number;
    } & V2Facts)[]
  >`
    SELECT c.status, c.revision, c.published_at, c.audience_cutoff, c.coins, c.credits, ${v2Facts(sql)}
    FROM game.mail_campaigns c WHERE c.campaign_id = ${campaignId}::uuid`;
  if (!c) throw new ApiError('NOT_FOUND', 'mail campaign not found');
  const [s] = await sql<
    { read: number; claimed: number; archived: number; coins: number; credits: number; gems: number }[]
  >`
    SELECT count(read_at)::int AS read, count(claimed_at)::int AS claimed, count(archived_at)::int AS archived,
           coalesce(sum((claim_result ->> 'coins')::int), 0)::int AS coins,
           coalesce(sum((claim_result ->> 'gems')::int), 0)::int AS gems,
           coalesce(sum((claim_result #>> '{credits,toFree}')::int + (claim_result #>> '{credits,toReserve}')::int
                        + (claim_result #>> '{credits,pending}')::int), 0)::int AS credits
    FROM game.mail_state WHERE campaign_id = ${campaignId}::uuid`;
  const stats = s ?? { read: 0, claimed: 0, archived: 0, coins: 0, credits: 0, gems: 0 };
  const cutoff = c.audience_cutoff ?? new Date(now);
  const { players } = await eligibleAt(sql, campaignId, cutoff);
  const budget = (cap: number | null, paid: number) =>
    cap === null ? null : { total: Number(cap), paid, remaining: Math.max(0, Number(cap) - paid) };
  return {
    campaignId,
    status: c.status,
    revision: c.revision,
    publishedAt: c.published_at?.toISOString() ?? null,
    read: stats.read,
    claimed: stats.claimed,
    archived: stats.archived,
    /** what players actually received, from their own claim records */
    paid: { coins: stats.coins, credits: stats.credits, gems: stats.gems },
    /** players the audience reaches at the cutoff (publish time, or now for a draft) */
    eligible: players,
    /** the most the campaign could pay: every eligible player, capped by the budget */
    projected: {
      coins: Math.min(players * c.coins, c.budget_coins === null ? Infinity : Number(c.budget_coins)),
      credits: Math.min(players * c.credits, c.budget_credits === null ? Infinity : Number(c.budget_credits)),
      gems: Math.min(players * c.gems, c.budget_gems === null ? Infinity : Number(c.budget_gems)),
    },
    claimRate:
      players > 0 && (c.coins > 0 || c.credits > 0 || c.gems > 0)
        ? Math.round((stats.claimed / players) * 1000) / 1000
        : null,
    budget: {
      coins: budget(c.budget_coins, stats.coins),
      credits: budget(c.budget_credits, stats.credits),
      gems: budget(c.budget_gems, stats.gems),
    },
  };
}

// ---------------------------------------------------------------- player side

/**
 * The mail one player can see now. Audience rules live here only, so list, detail, read and claim agree:
 * a mail the player cannot see does not exist for them (NOT_FOUND, never FORBIDDEN, so ids cannot be probed).
 */
function visibleMailPage(sql: Sql | TxSql, userId: string, now: number, campaignId?: string) {
  const at = new Date(now);
  return sql`
    FROM game.mail_campaigns c
    JOIN game.profiles p ON p.user_id = ${userId}::uuid AND p.deleted_at IS NULL
    LEFT JOIN game.mail_state s ON s.campaign_id = c.campaign_id AND s.user_id = p.user_id
    WHERE c.status = 'PUBLISHED'
      AND (c.starts_at IS NULL OR c.starts_at <= ${at})
      AND (c.expires_at IS NULL OR c.expires_at > ${at} OR s.claimed_at IS NOT NULL)
      AND s.archived_at IS NULL
      AND (c.audience = 'NOTICE_ALL'
           OR (c.audience = 'ALL_REGISTERED' AND NOT p.is_guest AND p.created_at <= c.audience_cutoff)
           -- guest policy rule 5: guests too, if they existed and finished a formal run by the cutoff (anti-farming)
           OR (c.audience = 'ALL_PLAYERS' AND p.created_at <= c.audience_cutoff
               AND (NOT p.is_guest
                    -- first finished run, kept on the profile because runs are deleted after retention (0031,
                    -- read through to_jsonb so this also works before the column exists)
                    OR (to_jsonb(p)->>'first_finished_run_at')::timestamptz <= c.audience_cutoff
                    OR EXISTS (
                 SELECT 1 FROM game.solo_runs sr
                 WHERE sr.user_id = p.user_id AND sr.state = 'FINISHED' AND sr.started_at <= c.audience_cutoff)))
           OR (c.audience = 'USER_LIST' AND EXISTS (
                 SELECT 1 FROM game.mail_recipients r WHERE r.campaign_id = c.campaign_id AND r.user_id = p.user_id))
           -- targeted (0050): the cutoff keeps accounts made after publishing out, as for every broadcast
           OR (c.audience = 'COHORT' AND p.created_at <= c.audience_cutoff AND ${cohortMatch(sql)}))
      ${campaignId ? sql`AND c.campaign_id = ${campaignId}::uuid` : sql``}
    ORDER BY coalesce(c.starts_at, c.published_at) DESC, c.campaign_id
    LIMIT ${MAIL_PAGE}`;
}

async function visible(sql: Sql | TxSql, userId: string, now: number, campaignId?: string): Promise<Row[]> {
  return sql<Row[]>`
    SELECT c.campaign_id, c.kind, c.title, c.body, c.coins, c.credits, c.starts_at, c.published_at, c.expires_at,
           coalesce(to_jsonb(c)->'items', '[]'::jsonb) AS items, coalesce((to_jsonb(c)->>'gems')::int, 0) AS gems,
           s.read_at, s.claimed_at, s.claim_result
    ${visibleMailPage(sql, userId, now, campaignId)}`;
}

/** Every website redemption of one player that is still in the mailbox, in the shape of a campaign mail. */
function redemptionMail(sql: Sql | TxSql, userId: string, redemptionId?: string) {
  return sql`
    SELECT m.redemption_id AS campaign_id,
           CASE c.purpose WHEN 'COMPENSATION' THEN 'MAINTENANCE_COMPENSATION' ELSE 'EVENT_REWARD' END AS kind,
           c.title, ${REDEMPTION_MAIL_BODY}::text AS body, r.coins, r.credits, coalesce(r.gems, 0) AS gems, c.items,
           NULL::timestamptz AS starts_at, m.sent_at AS published_at, NULL::timestamptz AS expires_at,
           m.read_at, m.claimed_at, m.claim_result
    FROM game.redemption_mail m
    JOIN economy.redemptions r USING (redemption_id)
    JOIN economy.redeem_campaigns c ON c.campaign_id = r.campaign_id
    WHERE m.user_id = ${userId}::uuid AND m.archived_at IS NULL
      ${redemptionId ? sql`AND m.redemption_id = ${redemptionId}::uuid` : sql``}
    ORDER BY m.sent_at DESC, m.redemption_id
    LIMIT ${MAIL_PAGE}`;
}

const sentAt = (r: Row) => (r.starts_at ?? r.published_at).getTime();
async function inbox(sql: Sql | TxSql, userId: string, now: number): Promise<Row[]> {
  const rows = await visible(sql, userId, now);
  if (!(await redemptionMailPresent(sql))) return rows;
  const own = await sql<Row[]>`${redemptionMail(sql, userId)}`;
  return own.length ? [...rows, ...own].sort((a, b) => sentAt(b) - sentAt(a)) : rows;
}

/** Locks the caller's own website redemption; null when the id is an ordinary mail. */
async function lockRedemption(tx: TxSql, p: ProfileRow, id: string): Promise<Row | null> {
  if (!(await redemptionMailPresent(tx))) return null;
  const [own] = await tx`
    SELECT 1 FROM game.redemption_mail WHERE redemption_id = ${id}::uuid AND user_id = ${p.user_id}::uuid FOR UPDATE`;
  if (!own) return null;
  const [r] = await tx<Row[]>`${redemptionMail(tx, p.user_id, id)}`;
  if (!r) throw new ApiError('NOT_FOUND', 'mail not found');
  return r;
}

const hasReward = (r: Pick<Row, 'coins' | 'credits' | 'gems' | 'items'>) =>
  r.coins > 0 || r.credits > 0 || r.gems > 0 || r.items.length > 0;

function dto(r: Row): MailItemDto {
  return {
    mailId: r.campaign_id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    attachments: {
      coins: r.coins,
      credits: r.credits,
      ...(r.gems > 0 && { gems: r.gems }),
      ...(r.items.length && { items: r.items.map((itemId) => ({ itemId, name: itemId, type: 'unknown' })) }),
    },
    sentAt: (r.starts_at ?? r.published_at).toISOString(),
    expiresAt: r.expires_at?.toISOString() ?? null,
    read: r.read_at !== null,
    claimed: r.claimed_at !== null,
    claimable: hasReward(r) && r.claimed_at === null,
  };
}

/** Replace attached item ids with their catalog names (one read for the whole page). */
async function named(sql: Sql, rows: Row[]) {
  const ids = [...new Set(rows.flatMap((r) => r.items))];
  if (!ids.length) return rows.map((r) => dto(r));
  const releaseId = await activeReleaseId(sql);
  const names = new Map((releaseId ? await describeItems(sql, releaseId, ids) : []).map((i) => [i.itemId, i]));
  return rows.map((r) => {
    const d = dto(r);
    if (d.attachments.items) d.attachments.items = d.attachments.items.map((i) => names.get(i.itemId) ?? i);
    return d;
  });
}

export async function listMail(sql: Sql, p: ProfileRow, now: number) {
  const rows = await inbox(sql, p.user_id, now);
  const items = await named(sql, rows);
  return { items, unread: items.filter((i) => !i.read).length, claimable: items.filter((i) => i.claimable).length };
}

export async function mailCounts(sql: Sql, p: ProfileRow, now: number) {
  // The badge is polled often: one statement over the same rows as the inbox, and only two integers come back.
  const own = (await redemptionMailPresent(sql))
    ? sql`
      UNION ALL
      (SELECT read_at, claimed_at, true FROM game.redemption_mail
       WHERE user_id = ${p.user_id}::uuid AND archived_at IS NULL ORDER BY sent_at DESC LIMIT ${MAIL_PAGE})`
    : sql``;
  const [count] = await sql<{ unread: number; claimable: number }[]>`
    SELECT count(*) FILTER (WHERE read_at IS NULL)::int AS unread,
           count(*) FILTER (WHERE claimed_at IS NULL AND reward)::int AS claimable
    FROM (
      (SELECT s.read_at, s.claimed_at,
              (c.coins > 0 OR c.credits > 0 OR coalesce((to_jsonb(c)->>'gems')::int, 0) > 0
               OR jsonb_array_length(coalesce(to_jsonb(c)->'items', '[]'::jsonb)) > 0) AS reward
       ${visibleMailPage(sql, p.user_id, now)})
      ${own}
    ) page`;
  return count ?? { unread: 0, claimable: 0 };
}

export async function getMail(sql: Sql, p: ProfileRow, campaignId: string, now: number) {
  let [r] = await visible(sql, p.user_id, now, campaignId);
  if (!r && (await redemptionMailPresent(sql))) [r] = await sql<Row[]>`${redemptionMail(sql, p.user_id, campaignId)}`;
  if (!r) throw new ApiError('NOT_FOUND', 'mail not found');
  return (await named(sql, [r]))[0]!;
}

/** Lock (creating if needed) the caller's state row for a mail they can see. */
async function lockState(tx: TxSql, p: ProfileRow, campaignId: string, now: number): Promise<Row> {
  // FOR SHARE on the campaign: a concurrent cancel waits for this claim to commit, or this claim sees CANCELLED
  const [live] = await tx`SELECT 1 FROM game.mail_campaigns WHERE campaign_id = ${campaignId}::uuid FOR SHARE`;
  const [r] = live ? await visible(tx, p.user_id, now, campaignId) : [];
  if (!r) throw new ApiError('NOT_FOUND', 'mail not found');
  await tx`INSERT INTO game.mail_state (campaign_id, user_id) VALUES (${campaignId}::uuid, ${p.user_id}::uuid) ON CONFLICT DO NOTHING`;
  const [s] = await tx<{ read_at: Date | null; claimed_at: Date | null; claim_result: unknown }[]>`
    SELECT read_at, claimed_at, claim_result FROM game.mail_state
    WHERE campaign_id = ${campaignId}::uuid AND user_id = ${p.user_id}::uuid FOR UPDATE`;
  return { ...r, ...s! };
}

export async function markRead(tx: TxSql, p: ProfileRow, campaignId: string, now: number) {
  if (await lockRedemption(tx, p, campaignId)) {
    await tx`UPDATE game.redemption_mail SET read_at = coalesce(read_at, ${new Date(now)}) WHERE redemption_id = ${campaignId}::uuid`;
    return { mailId: campaignId, read: true };
  }
  const r = await lockState(tx, p, campaignId, now);
  if (!r.read_at)
    await tx`UPDATE game.mail_state SET read_at = ${new Date(now)} WHERE campaign_id = ${campaignId}::uuid AND user_id = ${p.user_id}::uuid`;
  return { mailId: campaignId, read: true };
}

export async function markAllRead(tx: TxSql, p: ProfileRow, now: number) {
  const rows = (await inbox(tx, p.user_id, now)).filter((r) => !r.read_at);
  for (const r of rows) await markRead(tx, p, r.campaign_id, now);
  return { marked: rows.length };
}

export interface ClaimResult {
  mailId: string;
  coins: number;
  credits: { toFree: number; toReserve: number; pending: number };
  /** V8: 汪鑽 granted (absent when the mail had none) */
  gems?: number;
  /** V7 cosmetics: granted now, already owned (not granted again), or no longer in the catalog */
  items?: ItemGrant;
}

export async function claimMail(
  tx: TxSql,
  cfg: GameConfig,
  p: ProfileRow,
  campaignId: string,
  now: number,
): Promise<ClaimResult & { alreadyClaimed: boolean }> {
  const own = await lockRedemption(tx, p, campaignId);
  if (own) return claimRedemption(tx, cfg, p, own, now);
  const r = await lockState(tx, p, campaignId, now);
  if (!hasReward(r)) throw new ApiError('INVALID_STATE', 'this mail has nothing to claim');
  if (r.claimed_at) return { ...(r.claim_result as ClaimResult), alreadyClaimed: true };
  if (r.expires_at && r.expires_at.getTime() <= now) throw new ApiError('EXPIRED', 'this mail has expired');
  await claimCap(tx, campaignId);
  await spendBudget(tx, campaignId, r.coins, r.credits, r.gems);
  const src = sourceId(campaignId, p.user_id);
  let coins = 0;
  if (r.coins > 0) {
    await ensureWallets(tx, p.user_id);
    await credit(tx, p.user_id, 'coins', r.coins, {
      sourceType: MAIL_SOURCE,
      sourceId: src,
      transactionGroup: newId(),
    });
    coins = r.coins;
  }
  let gems = 0;
  if (r.gems > 0) {
    await ensureWallets(tx, p.user_id);
    // same per-player source key as the coins, separated by currency in the ledger's unique key
    await credit(tx, p.user_id, 'gems', r.gems, { sourceType: MAIL_SOURCE, sourceId: src, transactionGroup: newId() });
    gems = r.gems;
  }
  // guests made before policy C have no credit state yet; creating it is idempotent and grants the start only once
  if (r.credits > 0 && p.is_guest) await ensureCreditState(tx, p.user_id, policyFrom(cfg), now);
  const credits =
    r.credits > 0
      ? await grantCredits(
          tx,
          p.user_id,
          policyFrom(cfg),
          r.credits,
          {
            sourceType: MAIL_SOURCE,
            sourceId: src,
            lotSource: r.kind === 'MAINTENANCE_COMPENSATION' ? 'COMPENSATION' : 'FREE_GRANT',
          },
          now,
        )
      : { toFree: 0, toReserve: 0, pending: 0 };
  let items: ItemGrant | undefined;
  if (r.items.length) {
    const releaseId = await activeReleaseId(tx);
    items = releaseId
      ? await grantItems(
          tx,
          releaseId,
          p.user_id,
          r.items,
          r.kind === 'MAINTENANCE_COMPENSATION' ? 'COMPENSATION' : 'REWARD',
        )
      : { granted: [], duplicates: [], skipped: [...r.items] };
  }
  const result: ClaimResult = {
    mailId: campaignId,
    coins,
    credits,
    ...(gems > 0 && { gems }),
    ...(items && { items }),
  };
  await tx`UPDATE game.mail_state SET claimed_at = ${new Date(now)}, read_at = coalesce(read_at, ${new Date(now)}),
             claim_result = ${tx.json(result as never)}
           WHERE campaign_id = ${campaignId}::uuid AND user_id = ${p.user_id}::uuid`;
  return { ...result, alreadyClaimed: false };
}

/** The reward of a website redemption. Limits and budget were settled when the code was used. */
async function claimRedemption(tx: TxSql, cfg: GameConfig, p: ProfileRow, r: Row, now: number) {
  if (r.claimed_at) return { ...(r.claim_result as ClaimResult), alreadyClaimed: true };
  const compensation = r.kind === 'MAINTENANCE_COMPENSATION';
  const { credits, items } = await payRedemption(
    tx,
    cfg,
    p.user_id,
    { redemptionId: r.campaign_id, coins: r.coins, credits: r.credits, gems: r.gems, items: r.items, compensation },
    now,
  );
  const result: ClaimResult = {
    mailId: r.campaign_id,
    coins: r.coins,
    credits,
    ...(r.gems > 0 && { gems: r.gems }),
    ...(items && { items }),
  };
  await tx`UPDATE game.redemption_mail SET claimed_at = ${new Date(now)}, read_at = coalesce(read_at, ${new Date(now)}),
             claim_result = ${tx.json(result as never)} WHERE redemption_id = ${r.campaign_id}::uuid`;
  return { ...result, alreadyClaimed: false };
}

/**
 * A large payout (TIMELOCK) is paid to at most the number of players its preview showed (params.maxClaims of the
 * publish request): the whole-payout cap holds even if more players qualify later. Claims of such a mail are
 * serialised on the campaign row. Other mail has no cap and keeps the shared lock.
 */
async function claimCap(tx: TxSql, campaignId: string) {
  const [cap] = await tx<{ max: number | null }[]>`
    SELECT (r.params ->> 'maxClaims')::int AS max
    FROM game.mail_campaigns c JOIN ops.admin_action_requests r ON r.request_id::text = c.publish_request
    WHERE c.campaign_id = ${campaignId}::uuid`;
  if (cap?.max == null) return;
  await tx`SELECT 1 FROM game.mail_campaigns WHERE campaign_id = ${campaignId}::uuid FOR UPDATE`;
  const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.mail_state WHERE campaign_id = ${campaignId}::uuid AND claimed_at IS NOT NULL`;
  if (n >= cap.max) throw new ApiError('INVALID_STATE', 'every reward of this mail has been claimed');
}

/**
 * A budgeted campaign (migration 0050) pays at most its budget in total. The spend row is locked for the claim, so
 * concurrent claims queue on it; the claim that would pass the budget is refused before anything is paid, and its
 * transaction (the whole claim) rolls back with the counter. Campaigns without a budget skip this entirely.
 */
async function spendBudget(tx: TxSql, campaignId: string, coins: number, credits: number, gems: number) {
  const [b] = await tx<{ budget_coins: number | null; budget_credits: number | null; budget_gems: number | null }[]>`
    SELECT (to_jsonb(c)->>'budget_coins')::bigint AS budget_coins, (to_jsonb(c)->>'budget_credits')::bigint AS budget_credits,
           (to_jsonb(c)->>'budget_gems')::bigint AS budget_gems
    FROM game.mail_campaigns c WHERE c.campaign_id = ${campaignId}::uuid`;
  if (!b || (b.budget_coins === null && b.budget_credits === null && b.budget_gems === null)) return;
  await tx`INSERT INTO game.mail_campaign_spend (campaign_id) VALUES (${campaignId}::uuid) ON CONFLICT DO NOTHING`;
  const [s] = await tx<{ coins_paid: string; credits_paid: string; gems_paid: string | null }[]>`
    SELECT coins_paid, credits_paid, (to_jsonb(s)->>'gems_paid') AS gems_paid
    FROM game.mail_campaign_spend s WHERE campaign_id = ${campaignId}::uuid FOR UPDATE`;
  const over =
    (b.budget_coins !== null && Number(s!.coins_paid) + coins > Number(b.budget_coins)) ||
    (b.budget_credits !== null && Number(s!.credits_paid) + credits > Number(b.budget_credits)) ||
    (b.budget_gems !== null && Number(s!.gems_paid ?? 0) + gems > Number(b.budget_gems));
  if (over) throw new ApiError('INVALID_STATE', 'the budget of this mail has been used up');
  await tx`UPDATE game.mail_campaign_spend
           SET coins_paid = coins_paid + ${coins}, credits_paid = credits_paid + ${credits}, claims = claims + 1,
               ${b.budget_gems !== null ? tx`gems_paid = gems_paid + ${gems},` : tx``} updated_at = now()
           WHERE campaign_id = ${campaignId}::uuid`;
}

/** Claim every claimable mail. One failing mail (e.g. it just expired) does not stop the rest. */
export async function claimAll(tx: TxSql, cfg: GameConfig, p: ProfileRow, now: number) {
  const rows = (await inbox(tx, p.user_id, now)).filter((r) => hasReward(r) && !r.claimed_at);
  const claimed: ClaimResult[] = [];
  const failed: { mailId: string; code: string }[] = [];
  for (const r of rows) {
    try {
      const res = await tx.savepoint((sp) => claimMail(sp as unknown as TxSql, cfg, p, r.campaign_id, now));
      if (!res.alreadyClaimed)
        claimed.push({
          mailId: res.mailId,
          coins: res.coins,
          credits: res.credits,
          ...(res.gems && { gems: res.gems }),
          ...(res.items && { items: res.items }),
        });
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      failed.push({ mailId: r.campaign_id, code: e.code });
    }
  }
  return {
    claimed,
    failed,
    totals: {
      coins: claimed.reduce((a, c) => a + c.coins, 0),
      credits: claimed.reduce((a, c) => a + c.credits.toFree + c.credits.toReserve + c.credits.pending, 0),
      gems: claimed.reduce((a, c) => a + (c.gems ?? 0), 0),
    },
  };
}

/** Hide a mail. A reward that can still be claimed cannot be archived, so nobody throws away compensation by mistake. */
export async function archiveMail(tx: TxSql, p: ProfileRow, campaignId: string, now: number) {
  const own = await lockRedemption(tx, p, campaignId);
  if (own) {
    if (!own.claimed_at) throw new ApiError('INVALID_STATE', 'claim the reward before archiving this mail');
    await tx`UPDATE game.redemption_mail SET archived_at = ${new Date(now)} WHERE redemption_id = ${campaignId}::uuid`;
    return { mailId: campaignId, archived: true };
  }
  const r = await lockState(tx, p, campaignId, now);
  const open = hasReward(r) && !r.claimed_at && !(r.expires_at && r.expires_at.getTime() <= now);
  if (open) throw new ApiError('INVALID_STATE', 'claim the reward before archiving this mail');
  await tx`UPDATE game.mail_state SET archived_at = ${new Date(now)}, read_at = coalesce(read_at, ${new Date(now)})
           WHERE campaign_id = ${campaignId}::uuid AND user_id = ${p.user_id}::uuid`;
  return { mailId: campaignId, archived: true };
}

/**
 * The player's reward history: every mail they claimed, newest first, including archived mail and mail cancelled
 * after the claim (the reward stayed with them). Keyset paging on (claimed_at, campaign_id).
 */
export async function mailHistory(sql: Sql, p: ProfileRow, cursor: string | null) {
  let after: { at: Date; id: string } | null = null;
  if (cursor) {
    const m = /^(\d{13})_([0-9a-f-]{36})$/.exec(cursor);
    if (!m) throw new ApiError('VALIDATION_FAILED', 'invalid cursor');
    after = { at: new Date(Number(m[1])), id: m[2]! };
  }
  const rows = await sql<
    { campaign_id: string; kind: MailHistoryItemDto['kind']; title: string; claimed_at: Date; claim_result: unknown }[]
  >`
    SELECT s.campaign_id, s.kind, s.title, s.claimed_at, s.claim_result
    FROM (
      SELECT ms.campaign_id, c.kind, c.title, ms.claimed_at, ms.claim_result
      FROM game.mail_state ms JOIN game.mail_campaigns c ON c.campaign_id = ms.campaign_id
      WHERE ms.user_id = ${p.user_id}::uuid
      ${
        (await redemptionMailPresent(sql))
          ? sql`
      UNION ALL
      SELECT m.redemption_id, CASE c.purpose WHEN 'COMPENSATION' THEN 'MAINTENANCE_COMPENSATION' ELSE 'EVENT_REWARD' END,
             c.title, m.claimed_at, m.claim_result
      FROM game.redemption_mail m JOIN economy.redemptions r USING (redemption_id)
      JOIN economy.redeem_campaigns c ON c.campaign_id = r.campaign_id
      WHERE m.user_id = ${p.user_id}::uuid`
          : sql``
      }
    ) s
    WHERE s.claimed_at IS NOT NULL
      ${after ? sql`AND (s.claimed_at, s.campaign_id) < (${after.at}, ${after.id}::uuid)` : sql``}
    ORDER BY s.claimed_at DESC, s.campaign_id DESC
    LIMIT ${MAIL_HISTORY_PAGE + 1}`;
  const page = rows.slice(0, MAIL_HISTORY_PAGE);
  const items: MailHistoryItemDto[] = page.map((r) => {
    const res = (r.claim_result ?? {}) as Partial<ClaimResult>;
    const cr = res.credits ?? { toFree: 0, toReserve: 0, pending: 0 };
    return {
      mailId: r.campaign_id,
      kind: r.kind,
      title: r.title,
      claimedAt: r.claimed_at.toISOString(),
      coins: res.coins ?? 0,
      credits: cr.toFree + cr.toReserve + cr.pending,
      ...(res.gems && { gems: res.gems }),
    };
  });
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > MAIL_HISTORY_PAGE && last ? `${last.claimed_at.getTime()}_${last.campaign_id}` : null;
  return { items, nextCursor };
}
