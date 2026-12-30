/**
 * What GET /v1/liveops needs to know about a player's day, in one statement. The page asks for it at every launch, and it
 * used to take twelve reads, six of them one counter each.
 */
import type { AnySql } from '@ka/db';
import { levelPlaySchemaCheck } from './levelplay';

export interface LiveOpsDay {
  day: string;
  levelPlayReady?: boolean;
  counters: ReadonlyMap<string, number>;
  pass: { passId: string; endsAt: number; claimedToday: boolean } | null;
  supply: { claimedDays: number; lastDay: string | null } | null;
  /** when the last free-coins ad was claimed */
  freeCoinsAt: number | null;
  /** source ids of today's daily-play rewards already paid */
  playsPaid: ReadonlySet<string>;
}

export async function readLiveOpsDay(
  sql: AnySql,
  userId: string,
  day: string,
  now: number,
  checkLevelPlay = false,
): Promise<LiveOpsDay> {
  const at = new Date(now);
  const [r] = await sql<
    {
      levelplay_ready: boolean;
      counters: Record<string, number> | null;
      pass_id: string | null;
      pass_ends: Date | null;
      pass_claimed: boolean;
      claimed_days: number | null;
      last_day_key: string | null;
      free_coins_at: Date | null;
      paid: string[] | null;
    }[]
  >`
    WITH pass AS (
      SELECT pass_id, ends_at FROM economy.club_passes
      WHERE user_id = ${userId} AND status = 'ACTIVE' AND starts_at <= ${at} AND ends_at > ${at}
      ORDER BY ends_at DESC LIMIT 1)
    SELECT
      ${checkLevelPlay ? levelPlaySchemaCheck(sql) : sql`false`} AS levelplay_ready,
      (SELECT json_object_agg(counter, value) FROM economy.daily_counters
       WHERE user_id = ${userId} AND day_key = ${day}) AS counters,
      (SELECT pass_id FROM pass) AS pass_id, (SELECT ends_at FROM pass) AS pass_ends,
      EXISTS (SELECT 1 FROM pass) AND EXISTS (SELECT 1 FROM economy.ledger l
              WHERE l.source_type = 'PASS_DAILY' AND l.user_id = ${userId} AND l.day_key = ${day}) AS pass_claimed,
      s.claimed_days, s.last_day_key,
      (SELECT max(claimed_at) FROM economy.ad_sessions
       WHERE user_id = ${userId} AND placement = 'shopFreeCoins' AND status = 'CLAIMED') AS free_coins_at,
      ARRAY(SELECT source_id FROM economy.ledger
            WHERE user_id = ${userId} AND source_type = 'DAILY_PLAYS' AND day_key = ${day}
            UNION SELECT source_id FROM economy.play_credit_ledger
            WHERE user_id = ${userId} AND source_type = 'DAILY_PLAYS' AND source_id LIKE ${`${userId}:${day}:%`}) AS paid
    FROM (SELECT 1) one LEFT JOIN economy.supply_progress s ON s.user_id = ${userId}`;
  return {
    day,
    levelPlayReady: r?.levelplay_ready === true,
    counters: new Map(Object.entries(r?.counters ?? {}).map(([k, v]) => [k, Number(v)])),
    pass:
      r?.pass_id && r.pass_ends
        ? { passId: r.pass_id, endsAt: r.pass_ends.getTime(), claimedToday: r.pass_claimed }
        : null,
    supply: r?.claimed_days == null ? null : { claimedDays: r.claimed_days, lastDay: r.last_day_key },
    freeCoinsAt: r?.free_coins_at?.getTime() ?? null,
    playsPaid: new Set(r?.paid ?? []),
  };
}
