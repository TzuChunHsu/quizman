import type { AnySql } from '@ka/db';

/** game.season_rewards arrives with migration 0064. Until then seasons roll over as before and pay nothing extra. */
let seasonRewardsHere = false;
export async function seasonRewardsPresent(sql: AnySql): Promise<boolean> {
  if (seasonRewardsHere) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('game.season_rewards') IS NOT NULL AS ok`;
  return (seasonRewardsHere = !!row?.ok);
}

/** Push notifications arrive with migration 0074. Until then the app is told they are off and nothing is sent. */
let pushHere = false;
export async function pushPresent(sql: AnySql): Promise<boolean> {
  if (pushHere) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('game.push_rules') IS NOT NULL AS ok`;
  return (pushHere = !!row?.ok);
}

/** Website redemptions wait in game.redemption_mail (migration 0076). Until then the website route is closed. */
let redemptionMailHere = false;
export async function redemptionMailPresent(sql: AnySql): Promise<boolean> {
  if (redemptionMailHere) return true;
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass('game.redemption_mail') IS NOT NULL AS ok`;
  return (redemptionMailHere = !!row?.ok);
}

/** Tests that drop and recreate the schema reset the cached answer. */
export function resetSchemaCapsCache(): void {
  seasonRewardsHere = false;
  pushHere = false;
  redemptionMailHere = false;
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
