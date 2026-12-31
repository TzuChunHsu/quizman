import type { AnySql } from '@ka/db';
/**
 * The old ticket table ops.support_requests (support moved to e-mail, P0-06) is still there. A prepared migration
 * (supabase/prepared/0036_retire_rating_history_and_support_requests.sql) drops it once the Owner has handled the open
 * tickets; until then the cleanup rules keep honouring open tickets. Once gone it stays gone for this isolate.
 */
let supportRequestsGone = false;
export async function supportRequestsPresent(sql: AnySql): Promise<boolean> {
  if (supportRequestsGone) return false;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('ops.support_requests') IS NOT NULL AS ok`;
  supportRequestsGone = !row?.ok;
  return !supportRequestsGone;
}
/** The last answer of supportRequestsPresent, for SQL builders that cannot wait; true until a check saw it gone. */
export function supportRequestsKnownPresent(): boolean {
  return !supportRequestsGone;
}

/** game.season_rewards arrives with migration 0064. Until then seasons roll over as before and pay nothing extra. */
let seasonRewardsHere = false;
export async function seasonRewardsPresent(sql: AnySql): Promise<boolean> {
  if (seasonRewardsHere) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('game.season_rewards') IS NOT NULL AS ok`;
  return (seasonRewardsHere = !!row?.ok);
}

/** Push notifications arrive with migration 0073. Until then the app is told they are off and nothing is sent. */
let pushHere = false;
export async function pushPresent(sql: AnySql): Promise<boolean> {
  if (pushHere) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('game.push_rules') IS NOT NULL AS ok`;
  return (pushHere = !!row?.ok);
}

/** Tests that drop and recreate the schema reset the cached answer. */
export function resetSchemaCapsCache(): void {
  supportRequestsGone = false;
  seasonRewardsHere = false;
  pushHere = false;
}

/** The latest earned Legend crest survives claims and later demotions. Restrict each
 * lookup to the player's season keys; it needs no inventory entry or artwork URL. */
export function legendCrest(sql: AnySql, userId: string, enabled: boolean) {
  if (!enabled) return sql`NULL::text`;
  return sql`(SELECT sn.name FROM game.seasons sn
 WHERE sn.status='FINALIZED' AND (SELECT rw.tier FROM game.season_rewards rw
 WHERE rw.season_id=sn.season_id AND rw.user_id=${userId})='LEGEND'
 ORDER BY sn.ends_at DESC LIMIT 1)`;
}
