/**
 * Sandbox testers (IAP-03, migration 0058). In a Production deployment Apple's Sandbox purchases come from TestFlight,
 * App Review and the Owner's Sandbox accounts; only players on this list are granted for them, everyone else's Sandbox
 * purchase is held for review (iap-apple.ts). The list is changed only by the OWNER through the admin actions
 * iap_tester_add / iap_tester_remove, so every change has a request id, a reason and an audit row; rows are never
 * deleted (removal stamps revoked_at), and adding a removed tester again opens a new period.
 */
import type { TxSql } from '@ka/db';
import { ApiError } from '@ka/shared';
import { iapOperationsAvailable } from './schema-caps';

export type TesterChange = {
  userId: string;
  tester: boolean;
  changed: boolean;
};

export async function setSandboxTester(
  tx: TxSql,
  input: { userId: string; tester: boolean; note: string; requestId: string },
): Promise<TesterChange> {
  if (!(await iapOperationsAvailable(tx)))
    throw new ApiError('FEATURE_UNAVAILABLE', 'Sandbox testers need migration 0058');
  const [row] = await tx<{ revoked_at: Date | null }[]>`
    SELECT revoked_at FROM economy.iap_sandbox_testers WHERE user_id = ${input.userId}::uuid FOR UPDATE`;
  const active = !!row && row.revoked_at === null;
  if (active === input.tester) return { userId: input.userId, tester: input.tester, changed: false };
  const note = input.note.slice(0, 200);
  if (input.tester) {
    if (row)
      await tx`UPDATE economy.iap_sandbox_testers
               SET note = ${note}, added_at = now(), added_request_id = ${input.requestId}::uuid,
                   revoked_at = NULL, revoked_request_id = NULL
               WHERE user_id = ${input.userId}::uuid`;
    else
      await tx`INSERT INTO economy.iap_sandbox_testers (user_id, note, added_request_id)
               VALUES (${input.userId}::uuid, ${note}, ${input.requestId}::uuid)`;
  } else
    await tx`UPDATE economy.iap_sandbox_testers
             SET revoked_at = now(), revoked_request_id = ${input.requestId}::uuid
             WHERE user_id = ${input.userId}::uuid`;
  return { userId: input.userId, tester: input.tester, changed: true };
}
