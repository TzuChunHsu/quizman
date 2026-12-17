/**
 * Clawback of one mistaken grant (Owner decision 2026-12-11, migration 0026, docs/SINGLE_OPERATOR_APPROVALS.md
 * §錯誤獎勵回收). The admin action grant_clawback names the grant by its own admin request: a published reward mail
 * (mail_publish), or coin_compensation / credit_compensation / gem_compensation (V8) to one player.
 *
 * What it does, and nothing else:
 * - a reward mail that is still live is cancelled, so its unclaimed attachments can no longer be claimed;
 * - for every player who claimed (or the one compensated player), the free value of THIS grant that is still unspent
 *   is taken back with a compensating ledger entry (source CLAWBACK, unique per grant and player). Spending since the
 *   grant counts against the grant first, so coins and credits the player earned or bought are never touched;
 * - a play-credit entitlement of this grant still waiting is withdrawn;
 * - what was already spent stays with the player: no negative balance, no debt (economy.clawback_items keeps it);
 * - every affected player gets a notice in the official mailbox;
 * - one clawback per grant, ever (ops.grant_clawbacks).
 * Gems are never involved: grants can never contain them.
 */
import type { Sql, TxSql } from '@ka/db';
import { ApiError, uuid } from '@ka/shared';
import { newId } from '../lib/ids';
import { loadActiveConfig } from './config-provider';
import { clawbackCredits, policyFrom } from './credits';
import { executeCancel, MAIL_SOURCE } from './mail';
import { clawbackCoins } from './wallet';

const GRANTS = ['mail_publish', 'coin_compensation', 'credit_compensation', 'gem_compensation'] as const;
type GrantAction = (typeof GRANTS)[number];

/** Postgres errors that mean migration 0026 has not been applied yet. */
export function migrationMissing(e: unknown): never {
  const err = e as { code?: string; constraint_name?: string };
  if (
    err?.code === '42P01' ||
    err?.code === '42703' ||
    (err?.code === '23514' && err.constraint_name === 'admin_action_requests_solo_tier_check')
  )
    throw new ApiError('INVALID_STATE', 'apply database migration 0026 first (docs/OWNER_SETUP_REQUIRED.md A8)');
  throw e;
}

interface Grant {
  requestId: string;
  action: GrantAction;
  target: string;
  title: string;
  perPlayer: { coins: number; credits: number; gems: number };
}

async function readGrant(sql: Sql | TxSql, grantRequestId: string): Promise<Grant> {
  if (!uuid.safeParse(grantRequestId).success)
    throw new ApiError('VALIDATION_FAILED', 'targetId must be the admin request id of the mistaken grant');
  const [r] = await sql<{ action: string; target_id: string; status: string; params: Record<string, unknown> }[]>`
    SELECT action, target_id, status, params FROM ops.admin_action_requests WHERE request_id = ${grantRequestId}::uuid`;
  if (!r) throw new ApiError('NOT_FOUND', 'grant request not found');
  if (!(GRANTS as readonly string[]).includes(r.action))
    throw new ApiError('VALIDATION_FAILED', `only ${GRANTS.join(', ')} can be clawed back`);
  if (r.status !== 'EXECUTED') throw new ApiError('INVALID_STATE', `that grant is ${r.status}, nothing was handed out`);
  const action = r.action as GrantAction;
  if (action === 'mail_publish') {
    // gems exist from migration 0053 on; read through to_jsonb so the query works before it
    const [m] = await sql<{ title: string; coins: number; credits: number; gems: number }[]>`
      SELECT c.title, c.coins, c.credits, coalesce((to_jsonb(c)->>'gems')::int, 0) AS gems
      FROM game.mail_campaigns c WHERE c.campaign_id = ${r.target_id}::uuid`;
    if (!m) throw new ApiError('NOT_FOUND', 'mail campaign not found');
    if (m.coins === 0 && m.credits === 0 && m.gems === 0)
      throw new ApiError('INVALID_STATE', 'that mail had no attachments');
    return {
      requestId: grantRequestId,
      action,
      target: r.target_id,
      title: m.title,
      perPlayer: { coins: m.coins, credits: m.credits, gems: m.gems },
    };
  }
  const amount = Number(r.params.amount ?? 0);
  const titles = { coin_compensation: '金幣補償', credit_compensation: '遊玩次數補償', gem_compensation: '汪鑽補償' };
  return {
    requestId: grantRequestId,
    action,
    target: r.target_id,
    title: titles[action],
    perPlayer: {
      coins: action === 'coin_compensation' ? amount : 0,
      credits: action === 'credit_compensation' ? amount : 0,
      gems: action === 'gem_compensation' ? amount : 0,
    },
  };
}

/** Refuses a second clawback of the same grant: done already, or another request still open. */
async function notYetClawedBack(tx: Sql | TxSql, grantRequestId: string, except?: string) {
  let done: readonly unknown[] = [];
  try {
    done = await tx`SELECT 1 FROM ops.grant_clawbacks WHERE grant_request_id = ${grantRequestId}::uuid`;
  } catch (e) {
    migrationMissing(e);
  }
  if (done.length) throw new ApiError('CONFLICT', 'this grant was already clawed back');
  const [open] = await tx<{ request_id: string }[]>`
    SELECT request_id FROM ops.admin_action_requests
    WHERE action = 'grant_clawback' AND target_id = ${grantRequestId}
      AND status IN ('PENDING', 'AWAITING_CONFIRMATION') AND request_id::text <> ${except ?? ''}
    LIMIT 1`;
  if (open) throw new ApiError('CONFLICT', `a clawback of this grant is already open (${open.request_id})`);
}

interface PlayerResult {
  userId: string;
  coinsGranted: number;
  coinsRecovered: number;
  creditsGranted: number;
  creditsWithdrawn: number;
  creditsRecovered: number;
  gemsGranted: number;
  gemsRecovered: number;
}

/** Takes back what can be taken for every affected player. Shared by the preview (rolled back) and the execution. */
async function apply(tx: TxSql, g: Grant, now: number): Promise<{ players: PlayerResult[]; unclaimedClosed: boolean }> {
  let unclaimedClosed = false;
  let targets: { userId: string; sourceType: string; sourceId: string }[];
  if (g.action === 'mail_publish') {
    const [c] = await tx<{ status: string }[]>`
      SELECT status FROM game.mail_campaigns WHERE campaign_id = ${g.target}::uuid`;
    if (c?.status === 'PUBLISHED') {
      await executeCancel(tx, g.target, now);
      unclaimedClosed = true;
    }
    const rows = await tx<{ user_id: string }[]>`
      SELECT user_id FROM game.mail_state WHERE campaign_id = ${g.target}::uuid AND claimed_at IS NOT NULL ORDER BY user_id`;
    targets = rows.map((r) => ({ userId: r.user_id, sourceType: MAIL_SOURCE, sourceId: `${g.target}:${r.user_id}` }));
  } else {
    targets = [{ userId: g.target, sourceType: 'COMPENSATION', sourceId: g.requestId }];
  }
  const policy = g.perPlayer.credits > 0 ? policyFrom((await loadActiveConfig(tx, now, { fresh: true })).config) : null;
  const players: PlayerResult[] = [];
  for (const t of targets) {
    const coins = g.perPlayer.coins > 0 ? await clawbackCoins(tx, t.userId, t, newId()) : { granted: 0, recovered: 0 };
    const credits = policy
      ? await clawbackCredits(tx, t.userId, policy, t, now)
      : { granted: 0, withdrawn: 0, recovered: 0 };
    const gems =
      g.perPlayer.gems > 0 ? await clawbackCoins(tx, t.userId, t, newId(), 'gems') : { granted: 0, recovered: 0 };
    players.push({
      userId: t.userId,
      coinsGranted: coins.granted,
      coinsRecovered: coins.recovered,
      creditsGranted: credits.granted,
      creditsWithdrawn: credits.withdrawn,
      creditsRecovered: credits.recovered,
      gemsGranted: gems.granted,
      gemsRecovered: gems.recovered,
    });
  }
  return { players, unclaimedClosed };
}

const totals = (players: PlayerResult[]) => {
  const sum = (k: keyof Omit<PlayerResult, 'userId'>) => players.reduce((a, p) => a + p[k], 0);
  const coinsGranted = sum('coinsGranted');
  const coinsRecovered = sum('coinsRecovered');
  const creditsGranted = sum('creditsGranted');
  const creditsBack = sum('creditsWithdrawn') + sum('creditsRecovered');
  return {
    players: players.length,
    coinsGranted,
    coinsRecovered,
    coinsKept: coinsGranted - coinsRecovered,
    creditsGranted,
    creditsWithdrawn: sum('creditsWithdrawn'),
    creditsRecovered: sum('creditsRecovered'),
    creditsKept: creditsGranted - creditsBack,
    gemsGranted: sum('gemsGranted'),
    gemsRecovered: sum('gemsRecovered'),
    gemsKept: sum('gemsGranted') - sum('gemsRecovered'),
  };
};

class Preview extends Error {
  constructor(public readonly value: Awaited<ReturnType<typeof apply>>) {
    super('preview');
  }
}

/**
 * The facts approvers (or the Owner) confirm, read by the server: which grant, and what a clawback would take back if
 * it ran now. Computed by running the clawback and rolling it back, so the preview and the execution share one rule.
 * The execution recomputes: a player who spends meanwhile keeps what they spent.
 */
export async function clawbackFacts(tx: TxSql, grantRequestId: string, now: number) {
  const g = await readGrant(tx, grantRequestId);
  await notYetClawedBack(tx, grantRequestId);
  let preview: Awaited<ReturnType<typeof apply>> | null = null;
  try {
    await tx.savepoint(async (sp) => {
      throw new Preview(await apply(sp as unknown as TxSql, g, now));
    });
  } catch (e) {
    if (!(e instanceof Preview)) migrationMissing(e);
    preview = e.value;
  }
  const t = totals(preview!.players);
  return {
    grantRequest: g.requestId,
    grantAction: g.action,
    grantTarget: g.target,
    grantTitle: g.title,
    perPlayerCoins: g.perPlayer.coins,
    perPlayerCredits: g.perPlayer.credits,
    perPlayerGems: g.perPlayer.gems,
    unclaimedClosed: preview!.unclaimedClosed,
    ...t,
  };
}

export async function executeClawback(
  tx: TxSql,
  grantRequestId: string,
  clawbackRequestId: string,
  requestedBy: string,
  now: number,
) {
  const g = await readGrant(tx, grantRequestId);
  await notYetClawedBack(tx, grantRequestId, clawbackRequestId);
  try {
    await tx`INSERT INTO ops.grant_clawbacks (grant_request_id, clawback_request_id) VALUES (${grantRequestId}::uuid, ${clawbackRequestId}::uuid)`;
  } catch (e) {
    migrationMissing(e);
  }
  const { players, unclaimedClosed } = await apply(tx, g, now);
  // the gem columns exist from migration 0053 on; a gem grant can only exist after it
  const withGems = g.perPlayer.gems > 0;
  for (const p of players)
    await tx`
      INSERT INTO economy.clawback_items (clawback_request_id, user_id, coins_granted, coins_recovered, credits_granted, credits_withdrawn, credits_recovered ${withGems ? tx`, gems_granted, gems_recovered` : tx``})
      VALUES (${clawbackRequestId}::uuid, ${p.userId}::uuid, ${p.coinsGranted}, ${p.coinsRecovered}, ${p.creditsGranted}, ${p.creditsWithdrawn}, ${p.creditsRecovered} ${withGems ? tx`, ${p.gemsGranted}, ${p.gemsRecovered}` : tx``})`;
  const notified = await notify(tx, g, players, clawbackRequestId, requestedBy, now);
  return { grantRequest: grantRequestId, unclaimedClosed, notice: notified, ...totals(players) };
}

/** A notice in the official mailbox of every affected player; published at once, recorded under this request. */
async function notify(
  tx: TxSql,
  g: Grant,
  players: PlayerResult[],
  requestId: string,
  requestedBy: string,
  now: number,
): Promise<string | null> {
  if (!players.length) return null;
  const what = g.action === 'mail_publish' ? `官方信件「${g.title}」` : g.title;
  const parts = [
    g.perPlayer.coins ? `${g.perPlayer.coins} 個柯基幣` : '',
    g.perPlayer.credits ? `${g.perPlayer.credits} 個靈感` : '',
    g.perPlayer.gems ? `${g.perPlayer.gems} 個汪鑽` : '',
  ].filter(Boolean);
  const body =
    `我們在${what}中誤發了獎勵（每人 ${parts.join('、')}），已依規則收回你還沒使用的部分。` +
    '你已經使用的部分不會扣回，也不會變成欠款；你自己購買或在遊戲中獲得的資源都不受影響。' +
    '造成困擾很抱歉，有疑問請透過客服與我們聯絡。';
  const id = newId();
  const at = new Date(now);
  await tx`
    INSERT INTO game.mail_campaigns (campaign_id, kind, title, body, audience, audience_cutoff, status, created_by, publish_request, published_at)
    VALUES (${id}::uuid, 'NOTICE', '獎勵回收通知', ${body}, 'USER_LIST', ${at}, 'PUBLISHED', ${requestedBy}, ${requestId}, ${at})`;
  await tx`INSERT INTO game.mail_recipients (campaign_id, user_id) SELECT ${id}::uuid, unnest(${players.map((p) => p.userId)}::uuid[])`;
  return id;
}
