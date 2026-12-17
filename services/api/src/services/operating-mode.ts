/**
 * Which operating mode the back office runs in (V8 §7, Single Operator Mode).
 *
 * - SINGLE_OWNER is the default: the Owner runs the back office alone, with TOTP, previews, budgets and time locks
 *   in place of a second approver (owner-mode.ts).
 * - From migration 0053 the Owner can switch the mode in the CMS. The choice is one row in ops.operating_mode; the
 *   deploy's OPERATING_MODE (default SINGLE_OWNER) applies until a row exists, and before 0053.
 * - Fail closed: a stored or deployed value that is not a known mode refuses every admin action; it never falls back
 *   to a more permissive mode. Only an active OWNER, with a fresh TOTP re-authentication and a reason, can switch,
 *   and every switch is audited.
 */
import type { Sql } from '@ka/db';
import { ApiError } from '@ka/shared';
import { OPERATING_MODES, reauthProblem, type ConfirmInput, type OperatingMode } from './owner-mode';
import { v8OperationsAvailable } from './schema-caps';

export interface ModeState {
  mode: OperatingMode;
  /** where the mode came from: the Owner's stored choice, or the deploy's default */
  source: 'STORED' | 'DEPLOY';
  changedAt: string | null;
  changedBy: string | null;
}

const known = (v: unknown): v is OperatingMode =>
  typeof v === 'string' && (OPERATING_MODES as readonly string[]).includes(v);

/** The mode in force now. Throws (and so refuses the caller's action) when the stored value is not a known mode. */
export async function modeState(sql: Sql, deployMode: OperatingMode): Promise<ModeState> {
  if (!known(deployMode))
    throw new ApiError('INVALID_STATE', 'the operating mode is not recognised; admin actions are refused');
  if (!(await v8OperationsAvailable(sql)))
    return { mode: deployMode, source: 'DEPLOY', changedAt: null, changedBy: null };
  const [row] = await sql<{ mode: string; changed_at: Date; changed_by: string }[]>`
    SELECT mode, changed_at, changed_by FROM ops.operating_mode WHERE singleton`;
  if (!row) return { mode: deployMode, source: 'DEPLOY', changedAt: null, changedBy: null };
  if (!known(row.mode))
    throw new ApiError('INVALID_STATE', 'the stored operating mode is not recognised; admin actions are refused');
  return { mode: row.mode, source: 'STORED', changedAt: row.changed_at.toISOString(), changedBy: row.changed_by };
}

export const effectiveMode = async (sql: Sql, deployMode: OperatingMode) => (await modeState(sql, deployMode)).mode;

export interface SetModeInput {
  owner: string;
  mode: string;
  reason: string;
  reauth?: ConfirmInput['reauth'];
}

/** The Owner switches the mode. Needs migration 0053, an active OWNER, a fresh TOTP and a reason. */
export async function setMode(
  sql: Sql,
  input: SetModeInput,
  deployMode: OperatingMode,
  now: number,
): Promise<ModeState> {
  if (!known(input.mode)) throw new ApiError('VALIDATION_FAILED', `mode must be one of ${OPERATING_MODES.join(', ')}`);
  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 500)
    throw new ApiError('VALIDATION_FAILED', 'reason must be 5–500 characters');
  if (!(await v8OperationsAvailable(sql)))
    throw new ApiError('FEATURE_UNAVAILABLE', 'switching the operating mode needs migration 0053');
  reauthProblem(input.reauth, now, 'switching the operating mode');
  return sql.begin(async (tx) => {
    const [s] = await tx<{ role: string; active: boolean }[]>`
      SELECT role, active FROM ops.staff WHERE user_id = ${input.owner}::uuid`;
    if (!s?.active || s.role !== 'OWNER')
      throw new ApiError('FORBIDDEN', 'only an active Owner can switch the operating mode');
    // no other request may be waiting for the Owner's own confirmation under the mode it was made in
    const [open] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ops.admin_action_requests WHERE status = 'AWAITING_CONFIRMATION'`;
    if (open!.n > 0 && input.mode === 'MULTI_APPROVER')
      throw new ApiError('INVALID_STATE', 'confirm or cancel the requests waiting for your confirmation first');
    const [prev] = await tx<{ mode: string }[]>`SELECT mode FROM ops.operating_mode WHERE singleton FOR UPDATE`;
    const from = prev?.mode ?? deployMode;
    await tx`
      INSERT INTO ops.operating_mode (singleton, mode, changed_by, reason, changed_at)
      VALUES (true, ${input.mode}, ${input.owner}, ${reason}, ${new Date(now)})
      ON CONFLICT (singleton) DO UPDATE SET mode = EXCLUDED.mode, changed_by = EXCLUDED.changed_by,
        reason = EXCLUDED.reason, changed_at = EXCLUDED.changed_at`;
    await tx`
      INSERT INTO ops.audit_log (actor, actor_role, action, target, detail)
      VALUES (${input.owner}, 'OWNER', 'operating_mode.set', 'ops.operating_mode',
        ${tx.json({ from, to: input.mode, reason, reauth: input.reauth?.method ?? null, reauthAt: input.reauth?.at ?? null })})`;
    return {
      mode: input.mode as OperatingMode,
      source: 'STORED' as const,
      changedAt: new Date(now).toISOString(),
      changedBy: input.owner,
    };
  });
}
