/**
 * Lifetime counters for the achievement metrics that game.player_stats does not hold (migration 0060). Written only
 * inside server transactions that settle a game, complete a mission or open the day's mission board; the app never
 * sends a counter value.
 *
 * Active days and the play streak: a Taipei day counts once, when the player settles a game or opens the mission
 * board that day. The streak continues when the previous active day was yesterday and restarts at 1 otherwise; the
 * best streak is kept. lastActiveDay holds the day as YYYYMMDD.
 */
import type { AnySql, TxSql } from '@ka/db';
import { type COUNTER_METRICS, previousDayKey } from '@ka/shared';
import { operationsReadyAvailable } from './schema-caps';

export type CounterName = (typeof COUNTER_METRICS)[number] | 'loginStreak' | 'lastActiveDay' | 'dailyChests';

export async function bumpCounter(tx: TxSql, userId: string, counter: CounterName, by = 1): Promise<void> {
  if (by <= 0) return;
  await tx`
    INSERT INTO game.player_counters (user_id, counter, value)
    SELECT ${userId}::uuid, ${counter}, ${by} WHERE EXISTS (SELECT 1 FROM game.profiles WHERE user_id = ${userId})
    ON CONFLICT (user_id, counter) DO UPDATE SET value = game.player_counters.value + EXCLUDED.value, updated_at = now()`;
}

const dayNumber = (day: string) => Number(day.replaceAll('-', ''));

/** Count `day` (YYYY-MM-DD, Taipei) as an active day once. Returns true when it was new. */
export async function touchActiveDay(tx: TxSql, userId: string, day: string): Promise<boolean> {
  const today = dayNumber(day);
  // lock the three rows (created at 0 when missing) so two settlements of the same player cannot both count the day
  const rows = await tx<{ counter: string; value: string }[]>`
    INSERT INTO game.player_counters AS t (user_id, counter, value)
    SELECT ${userId}::uuid, c, 0 FROM unnest(${['lastActiveDay', 'loginStreak', 'loginStreakBest']}::text[]) AS c
    WHERE EXISTS (SELECT 1 FROM game.profiles WHERE user_id = ${userId})
    ON CONFLICT (user_id, counter) DO UPDATE SET value = t.value
    RETURNING counter, value::text`;
  // counters belong to a profile (foreign key); statistics written for a user without one count nothing here
  if (!rows.length) return false;
  const get = (c: string) => Number(rows.find((r) => r.counter === c)?.value ?? 0);
  const last = get('lastActiveDay');
  if (last >= today) return false;
  const streak = last === dayNumber(previousDayKey(day)) ? get('loginStreak') + 1 : 1;
  const best = Math.max(get('loginStreakBest'), streak);
  await tx`
    UPDATE game.player_counters AS t SET value = x.value, updated_at = now()
    FROM unnest(${['lastActiveDay', 'loginStreak', 'loginStreakBest']}::text[], ${[today, streak, best]}::bigint[]) AS x(counter, value)
    WHERE t.user_id = ${userId} AND t.counter = x.counter`;
  await bumpCounter(tx, userId, 'activeDays');
  return true;
}

/** Every counter of a player plus the cosmetics they own (defaults left out), for the achievement reader. */
export async function counterValues(sql: AnySql, userId: string): Promise<Record<string, number>> {
  if (!(await operationsReadyAvailable(sql))) return {};
  const rows = await sql<{ counter: string; value: string }[]>`
    SELECT counter, value::text FROM game.player_counters WHERE user_id = ${userId}
    UNION ALL
    SELECT 'ownedCosmetics', count(*)::text FROM economy.inventory WHERE user_id = ${userId} AND source <> 'DEFAULT'`;
  return Object.fromEntries(rows.map((r) => [r.counter, Number(r.value)]));
}
