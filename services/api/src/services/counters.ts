/**
 * Atomic daily counters (plan §04 日上限, §08.1 時間語意, T02B-05).
 * day_key comes from the ruleset timezone at the source event time; retries reuse the original day.
 */
import type { TxSql } from '@ka/db';

/** Lock and read a counter (creating it at 0). */
export async function readCounter(tx: TxSql, userId: string, dayKey: string, counter: string): Promise<number> {
  await tx`INSERT INTO economy.daily_counters (user_id, day_key, counter, value) VALUES (${userId}, ${dayKey}, ${counter}, 0) ON CONFLICT DO NOTHING`;
  const [row] = await tx<{ value: number }[]>`
    SELECT value FROM economy.daily_counters WHERE user_id = ${userId} AND day_key = ${dayKey} AND counter = ${counter} FOR UPDATE`;
  return row!.value;
}

export async function addCounter(
  tx: TxSql,
  userId: string,
  dayKey: string,
  counter: string,
  delta: number,
): Promise<number> {
  const [row] = await tx<{ value: number }[]>`
    INSERT INTO economy.daily_counters (user_id, day_key, counter, value) VALUES (${userId}, ${dayKey}, ${counter}, ${delta})
    ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = economy.daily_counters.value + ${delta}
    RETURNING value`;
  return row!.value;
}

/** Grant up to `requested` within `cap`; returns the amount actually granted (0..requested). */
export async function takeWithinCap(
  tx: TxSql,
  userId: string,
  dayKey: string,
  counter: string,
  requested: number,
  cap: number,
): Promise<number> {
  const used = await readCounter(tx, userId, dayKey, counter);
  const grant = Math.max(0, Math.min(requested, cap - used));
  if (grant > 0) await addCounter(tx, userId, dayKey, counter, grant);
  return grant;
}
