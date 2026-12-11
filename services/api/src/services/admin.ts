/**
 * Back-office actions (plan §06 後台, §10, T08-03/04). The CMS never writes game tables: it calls this API with a
 * service-signed request. Every action is: request (reason ≥5 chars, idempotency key) → approvals (approver ≠ requester,
 * role checked against ops.staff) → single execution → audit row. Amount limits are enforced server-side.
 * Paid currency (gems) can never be granted by an admin action.
 */
import type { Sql, TxSql } from '@ka/db';
import { randomCode, type Rng } from '@ka/game-engine';
import { ApiError, uuid, type AdminActionReq } from '@ka/shared';
import { newId } from '../lib/ids';
import { setExclusion, type ExclusionReason } from './analytics';
import { forceEndLock } from './activity-lock';
import { clearConfigCache, loadActiveConfig } from './config-provider';
import { grantCredits, policyFrom, refundEntry } from './credits';
import { executeCancel, executePublish, mailApprovals, publishFacts } from './mail';
import { clearTopicCache } from './topics';
import { credit, ensureWallets } from './wallet';

export type StaffRole = 'OWNER' | 'OPS' | 'SUPPORT' | 'CONTENT';
const RANK: Record<StaffRole, number> = { CONTENT: 1, SUPPORT: 1, OPS: 2, OWNER: 3 };

interface Policy {
  roles: StaffRole[];
  approvals: (params: AdminActionReq['params']) => number; // throws if over the hard limit
  /** When set, the request's params are replaced by facts the server reads itself (what approvers approve). */
  facts?: (sql: Sql | TxSql, targetId: string) => Promise<AdminActionReq['params']>;
}

const mailTarget = (t: string) => {
  if (!uuid.safeParse(t).success) throw new ApiError('VALIDATION_FAILED', 'targetId must be a mail campaign id');
  return t;
};

const num = (p: AdminActionReq['params'], k: string, min: number, max: number): number => {
  const v = p[k];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
    throw new ApiError('VALIDATION_FAILED', `${k} must be an integer in [${min}, ${max}]`);
  return v;
};

export const ADMIN_POLICIES: Record<AdminActionReq['action'], Policy> = {
  nickname_reset: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 },
  entry_refund: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 },
  credit_compensation: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: (p) => (num(p, 'amount', 1, 20) <= 3 ? 0 : 1) },
  coin_compensation: {
    roles: ['SUPPORT', 'OPS', 'OWNER'],
    approvals: (p) => (num(p, 'amount', 1, 5000) <= 500 ? 1 : 2),
  },
  ban: { roles: ['OPS', 'OWNER'], approvals: (p) => (num(p, 'days', 1, 3650), 1) },
  unban: { roles: ['OPS', 'OWNER'], approvals: () => 1 },
  disable_topic_tier: { roles: ['CONTENT', 'OPS', 'OWNER'], approvals: () => 0 }, // closing is always safe
  set_flag: { roles: ['OPS', 'OWNER'], approvals: (p) => (num(p, 'ttlMinutes', 1, 1440), p.enabled === true ? 1 : 0) }, // disabling is a safe kill switch
  // official mailbox: amounts, audience and draft revision come from the stored draft, never from the CMS form
  mail_publish: {
    roles: ['SUPPORT', 'OPS', 'OWNER'],
    approvals: mailApprovals,
    facts: (sql, t) => publishFacts(sql, mailTarget(t)),
  },
  mail_cancel: { roles: ['SUPPORT', 'OPS', 'OWNER'], approvals: () => 0 }, // withdrawing mail is a safe kill switch
  // analytics: leave a test account, a cheater or a voided run out of every metric (or take it back); a second
  // person confirms because it changes reported numbers. Nothing in the game or the economy changes.
  analytics_exclude: { roles: ['OPS', 'OWNER'], approvals: () => 1 },
  analytics_include: { roles: ['OPS', 'OWNER'], approvals: () => 1 },
};

async function staffRole(sql: Sql | TxSql, userId: string): Promise<StaffRole> {
  const [s] = await sql<
    { role: StaffRole; active: boolean }[]
  >`SELECT role, active FROM ops.staff WHERE user_id = ${userId}`;
  if (!s || !s.active) throw new ApiError('FORBIDDEN', 'not an active staff member');
  return s.role;
}

async function audit(
  tx: TxSql,
  actor: string,
  role: string,
  action: string,
  target: string,
  detail: Record<string, unknown>,
  requestId: string,
) {
  await tx`INSERT INTO ops.audit_log (actor, actor_role, action, target, detail, request_id) VALUES (${actor}, ${role}, ${action}, ${target}, ${tx.json(detail as never)}, ${requestId})`;
}

export async function requestAction(sql: Sql, req: AdminActionReq, ctx: { now: number; rng: Rng }) {
  const role = await staffRole(sql, req.requestedBy);
  const policy = ADMIN_POLICIES[req.action];
  if (!policy.roles.includes(role)) throw new ApiError('FORBIDDEN', `${role} cannot request ${req.action}`);
  return sql.begin(async (tx) => {
    const [prior] = await tx<
      { request_id: string; action: string; target_id: string; status: string; result: unknown }[]
    >`
      SELECT request_id, action, target_id, status, result FROM ops.admin_action_requests WHERE idempotency_key = ${req.idempotencyKey}`;
    if (prior) {
      if (prior.action !== req.action || prior.target_id !== req.targetId)
        throw new ApiError('IDEMPOTENCY_CONFLICT', 'idempotency key reused for a different action');
      return { requestId: prior.request_id, status: prior.status, result: prior.result, replayed: true };
    }
    // after the replay check: a replayed publish must not fail because its campaign is no longer a draft
    const params = policy.facts ? await policy.facts(tx, req.targetId) : req.params;
    const required = policy.approvals(params);
    const requestId = newId();
    await tx`
      INSERT INTO ops.admin_action_requests (request_id, action, target_id, params, reason, requested_by, requested_role, idempotency_key, required_approvals, status)
      VALUES (${requestId}, ${req.action}, ${req.targetId}, ${tx.json(params)}, ${req.reason}, ${req.requestedBy}, ${role}, ${req.idempotencyKey}, ${required}, 'PENDING')`;
    await audit(
      tx,
      req.requestedBy,
      role,
      `request:${req.action}`,
      req.targetId,
      { reason: req.reason, params, required },
      requestId,
    );
    if (required === 0) {
      const result = await execute(tx, requestId, ctx);
      return { requestId, status: 'EXECUTED', result, replayed: false };
    }
    return { requestId, status: 'PENDING', result: null, replayed: false };
  });
}

export async function approveAction(
  sql: Sql,
  requestId: string,
  approver: string,
  decision: 'APPROVE' | 'REJECT',
  note: string | undefined,
  ctx: { now: number; rng: Rng },
) {
  const role = await staffRole(sql, approver);
  if (RANK[role] < RANK.OPS) throw new ApiError('FORBIDDEN', 'only OPS/OWNER may approve');
  return sql.begin(async (tx) => {
    const [r] = await tx<
      { requested_by: string; status: string; required_approvals: number; action: string; target_id: string }[]
    >`
      SELECT requested_by, status, required_approvals, action, target_id FROM ops.admin_action_requests WHERE request_id = ${requestId} FOR UPDATE`;
    if (!r) throw new ApiError('NOT_FOUND', 'request not found');
    if (r.status !== 'PENDING') throw new ApiError('INVALID_STATE', `request is ${r.status}`);
    if (r.requested_by === approver) throw new ApiError('FORBIDDEN', 'requester cannot approve their own action');
    const ins = await tx`INSERT INTO ops.action_approvals (request_id, approver, approver_role, decision, note)
                         VALUES (${requestId}, ${approver}, ${role}, ${decision}, ${note ?? null}) ON CONFLICT DO NOTHING RETURNING approver`;
    if (ins.length === 0) throw new ApiError('CONFLICT', 'already decided by this approver');
    await audit(
      tx,
      approver,
      role,
      `${decision.toLowerCase()}:${r.action}`,
      r.target_id,
      { note: note ?? null },
      requestId,
    );
    if (decision === 'REJECT') {
      await tx`UPDATE ops.admin_action_requests SET status = 'REJECTED' WHERE request_id = ${requestId}`;
      return { requestId, status: 'REJECTED', result: null };
    }
    const [{ n } = { n: 0 }] = await tx<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM ops.action_approvals WHERE request_id = ${requestId} AND decision = 'APPROVE'`;
    if (n < r.required_approvals) return { requestId, status: 'PENDING', result: null, approvals: n };
    const result = await execute(tx, requestId, ctx);
    return { requestId, status: 'EXECUTED', result };
  });
}

async function execute(tx: TxSql, requestId: string, ctx: { now: number; rng: Rng }): Promise<Record<string, unknown>> {
  const [r] = await tx<
    {
      action: AdminActionReq['action'];
      target_id: string;
      params: AdminActionReq['params'];
      reason: string;
      requested_by: string;
      requested_role: string;
    }[]
  >`
    SELECT action, target_id, params, reason, requested_by, requested_role FROM ops.admin_action_requests WHERE request_id = ${requestId} FOR UPDATE`;
  if (!r) throw new ApiError('NOT_FOUND', 'request not found');
  const { now } = ctx;
  const t = r.target_id;
  const p = r.params;
  let result: Record<string, unknown>;
  const needUser = async () => {
    const [u] = await tx<
      { is_guest: boolean }[]
    >`SELECT is_guest FROM game.profiles WHERE user_id = ${t}::uuid AND deleted_at IS NULL`;
    if (!u) throw new ApiError('NOT_FOUND', 'player not found');
    return u;
  };
  switch (r.action) {
    case 'ban': {
      await needUser();
      const until = new Date(now + num(p, 'days', 1, 3650) * 86_400_000);
      await tx`UPDATE game.profiles SET banned_until = ${until}, ban_reason = ${r.reason} WHERE user_id = ${t}::uuid`;
      await forceEndLock(tx, t, 'account banned', 'admin', now);
      result = { bannedUntil: until.toISOString() };
      break;
    }
    case 'unban':
      await needUser();
      await tx`UPDATE game.profiles SET banned_until = NULL, ban_reason = NULL WHERE user_id = ${t}::uuid`;
      result = { unbanned: true };
      break;
    case 'nickname_reset': {
      await needUser();
      const nick = '玩家' + randomCode(ctx.rng, 5);
      await tx`UPDATE game.profiles SET nickname = ${nick}, nickname_free_change = true WHERE user_id = ${t}::uuid`;
      result = { nickname: nick };
      break;
    }
    case 'credit_compensation': {
      const u = await needUser();
      if (u.is_guest)
        throw new ApiError('GUEST_NOT_ALLOWED', 'guest compensation needs an Owner policy (GUEST_POLICY.md)');
      const cfg = (await loadActiveConfig(tx, now, { fresh: true })).config;
      result = await grantCredits(
        tx,
        t,
        policyFrom(cfg),
        num(p, 'amount', 1, 20),
        { sourceType: 'COMPENSATION', sourceId: requestId, lotSource: 'COMPENSATION' },
        now,
      );
      break;
    }
    case 'coin_compensation': {
      const u = await needUser();
      if (u.is_guest)
        throw new ApiError('GUEST_NOT_ALLOWED', 'guest compensation needs an Owner policy (GUEST_POLICY.md)');
      await ensureWallets(tx, t);
      const e = await credit(tx, t, 'coins', num(p, 'amount', 1, 5000), {
        sourceType: 'COMPENSATION',
        sourceId: requestId,
        transactionGroup: newId(),
      });
      result = { coinsAfter: e.balanceAfter };
      break;
    }
    case 'entry_refund': {
      await needUser();
      const runId = String(p.runId ?? '');
      const [run] = await tx<{ user_id: string }[]>`SELECT user_id FROM game.solo_runs WHERE run_id = ${runId}::uuid`;
      if (!run || run.user_id !== t) throw new ApiError('NOT_FOUND', 'run not found for this player');
      const cfg = (await loadActiveConfig(tx, now, { fresh: true })).config;
      const s = await refundEntry(tx, t, policyFrom(cfg), runId, `ADMIN:${requestId}`, now);
      result = { refunded: s !== null };
      break;
    }
    case 'disable_topic_tier': {
      const am = String(p.answerMode ?? '');
      const d = String(p.difficulty ?? '');
      if (!['MULTIPLE_CHOICE', 'TEXT_ENTRY'].includes(am) || !['EASY', 'NORMAL', 'HARD'].includes(d))
        throw new ApiError('VALIDATION_FAILED', 'answerMode/difficulty required');
      await tx`INSERT INTO content.disabled_topic_tiers (topic_id, answer_mode, difficulty, reason, disabled_by)
               VALUES (${t}::uuid, ${am}, ${d}, ${r.reason}, ${r.requested_by}) ON CONFLICT DO NOTHING`;
      clearTopicCache(); // the closed tier disappears from /v1/topics at once, not after the catalogue cache
      result = { disabled: { topicId: t, answerMode: am, difficulty: d } };
      break;
    }
    case 'set_flag': {
      const enabled = p.enabled === true;
      const expires = new Date(now + num(p, 'ttlMinutes', 1, 1440) * 60_000);
      await tx`INSERT INTO ops.runtime_flags (flag, enabled, reason, set_by, expires_at) VALUES (${t}, ${enabled}, ${r.reason}, ${r.requested_by}, ${expires})
               ON CONFLICT (flag) DO UPDATE SET enabled = EXCLUDED.enabled, reason = EXCLUDED.reason, set_by = EXCLUDED.set_by, expires_at = EXCLUDED.expires_at, updated_at = now()`;
      clearConfigCache();
      result = { flag: t, enabled, expiresAt: expires.toISOString() };
      break;
    }
    case 'mail_publish':
      result = await executePublish(tx, mailTarget(t), p, requestId, now);
      break;
    case 'mail_cancel':
      result = await executeCancel(tx, mailTarget(t), now);
      break;
    case 'analytics_exclude':
    case 'analytics_include': {
      const kind = p.kind === 'RUN' ? 'RUN' : p.kind === 'USER' ? 'USER' : null;
      if (!kind || !uuid.safeParse(t).success)
        throw new ApiError('VALIDATION_FAILED', 'params.kind USER|RUN and a uuid target');
      const reason = String(p.reason ?? 'OTHER');
      if (!['TEST_ACCOUNT', 'CHEATING', 'VOIDED', 'OTHER'].includes(reason))
        throw new ApiError('VALIDATION_FAILED', 'params.reason TEST_ACCOUNT|CHEATING|VOIDED|OTHER');
      result = await setExclusion(tx, {
        kind,
        target: t,
        exclude: r.action === 'analytics_exclude',
        reason: reason as ExclusionReason,
        note: r.reason,
        requestId,
      });
      break;
    }
  }
  await tx`UPDATE ops.admin_action_requests SET status = 'EXECUTED', result = ${tx.json(result as never)}, executed_at = ${new Date(now)} WHERE request_id = ${requestId}`;
  await audit(tx, r.requested_by, r.requested_role, `execute:${r.action}`, t, result, requestId);
  return result;
}
