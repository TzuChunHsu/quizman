/**
 * Checks for migrations the API may run before or after (code is deployed before its migration, docs/
 * DB_MINIMIZATION_MIGRATION_PLAN.md). Each is one catalog lookup.
 */
import type { AnySql } from '@ka/db';

/**
 * Migration 0031 applied (P0 database minimization V2): ratings carry their summary (peak, streaks), match rows carry
 * their rating change, profiles carry first_finished_run_at, and history rows may be deleted after retention.
 */
export async function minimizationV2Available(sql: AnySql): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'game.match_players'::regclass
                     AND attname = 'rating_delta' AND NOT attisdropped) AS ok`;
  return !!row?.ok;
}

/** Migration 0032 applied: result rows past retention are deleted only through the cleanup functions (DBL-10). */
export async function cleanupRoleAvailable(sql: AnySql): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`
    SELECT to_regprocedure('cleanup.purge_solo_runs(uuid[])') IS NOT NULL
       AND to_regprocedure('cleanup.purge_matches(uuid[])') IS NOT NULL AS ok`;
  return !!row?.ok;
}
