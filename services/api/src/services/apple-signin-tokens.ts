/**
 * Sign in with Apple refresh tokens kept for revocation on account deletion (ADR 0035, migration 0061). The Apple
 * calls and the sealing live in services/apple/sign-in.ts; this file owns the rows.
 */
import { ApiError } from '@ka/shared';
import type { Sql, TxSql } from '@ka/db';
import { AppleSignInError, type AppleSignInClient } from './apple/sign-in';
import { appleSignInTokensAvailable } from './schema-caps';

/** A token that failed this many revocations stays FAILED for an operator to look at (docs/ACCOUNT_DELETION_BOUNDARY.md). */
export const APPLE_REVOKE_MAX_ATTEMPTS = 5;
/** Wait between attempts for the same token. */
export const APPLE_REVOKE_RETRY_MS = 60 * 60_000;

/**
 * Exchanges the app's one-time authorization code and keeps the sealed refresh token for this player, replacing an
 * earlier one. Apple refusing the code is a validation error for the app (it does not retry); Apple being down is
 * TEMPORARY_UNAVAILABLE.
 */
export async function storeAppleAuthorizationCode(
  tx: TxSql,
  client: AppleSignInClient,
  userId: string,
  code: string,
): Promise<{ stored: true }> {
  if (!(await appleSignInTokensAvailable(tx)))
    throw new ApiError('FEATURE_UNAVAILABLE', 'Apple token storage is not installed (migration 0061)');
  let got: { refreshToken: string; appleSub: string };
  try {
    got = await client.exchange(code);
  } catch (e) {
    if (e instanceof AppleSignInError && !e.retryable)
      throw new ApiError('VALIDATION_FAILED', 'Apple did not accept this authorization code');
    throw new ApiError('TEMPORARY_UNAVAILABLE', 'Apple could not be reached');
  }
  const sealed = await client.seal(got.refreshToken);
  await tx`
    INSERT INTO ops.apple_signin_tokens (user_id, apple_sub, client_id, token_sealed)
    VALUES (${userId}, ${got.appleSub}, ${client.clientId}, ${sealed})
    ON CONFLICT (user_id) DO UPDATE SET
      apple_sub = EXCLUDED.apple_sub, client_id = EXCLUDED.client_id, token_sealed = EXCLUDED.token_sealed,
      status = 'ACTIVE', revoke_attempts = 0, last_attempt_at = NULL, revoked_at = NULL`;
  return { stored: true };
}

/**
 * Scheduler step: revokes at Apple the tokens of accounts whose deletion was requested. One network call per row,
 * outside any transaction; a failure is counted and retried after APPLE_REVOKE_RETRY_MS, up to
 * APPLE_REVOKE_MAX_ATTEMPTS. Never touches the deletion job itself.
 */
export async function revokeAppleTokensForDeletedAccounts(
  sql: Sql,
  client: AppleSignInClient,
  now: number,
  limit = 20,
): Promise<{ revoked: number; failed: number; skipped?: 'NO_SCHEMA' }> {
  if (!(await appleSignInTokensAvailable(sql))) return { revoked: 0, failed: 0, skipped: 'NO_SCHEMA' };
  const rows = await sql<{ user_id: string; token_sealed: string; client_id: string }[]>`
    SELECT t.user_id, t.token_sealed, t.client_id
    FROM ops.apple_signin_tokens t
    JOIN ops.account_deletion_jobs j ON j.user_id = t.user_id
    WHERE t.token_sealed IS NOT NULL
      AND t.revoke_attempts < ${APPLE_REVOKE_MAX_ATTEMPTS}
      AND (t.last_attempt_at IS NULL OR t.last_attempt_at < ${new Date(now - APPLE_REVOKE_RETRY_MS)})
    ORDER BY t.last_attempt_at NULLS FIRST
    LIMIT ${limit}`;
  let revoked = 0;
  let failed = 0;
  for (const r of rows) {
    let ok = false;
    try {
      // a token issued to another client id (bundle id changed) cannot be revoked with this client's secret
      if (r.client_id !== client.clientId) throw new Error('client id changed');
      await client.revoke(await client.open(r.token_sealed));
      ok = true;
    } catch {
      ok = false;
    }
    if (ok) {
      revoked++;
      await sql`
        UPDATE ops.apple_signin_tokens
        SET token_sealed = NULL, status = 'REVOKED', revoked_at = ${new Date(now)}, last_attempt_at = ${new Date(now)},
            revoke_attempts = revoke_attempts + 1
        WHERE user_id = ${r.user_id}`;
    } else {
      failed++;
      await sql`
        UPDATE ops.apple_signin_tokens
        SET status = 'FAILED', last_attempt_at = ${new Date(now)}, revoke_attempts = revoke_attempts + 1
        WHERE user_id = ${r.user_id}`;
    }
  }
  return { revoked, failed };
}
