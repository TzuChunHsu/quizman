/**
 * Atomic daily counters (plan §04 日上限, §08.1 時間語意, T02B-05).
 * day_key comes from the ruleset timezone at the source event time; retries reuse the original day.
 */
import type { TxSql } from '@ka/db';

/**
 * Lock and read a counter (creating it at 0), in one round trip. ON CONFLICT DO UPDATE takes the same row lock that
 * SELECT ... FOR UPDATE took after the old ensure-row INSERT, and it is safe against a concurrent first insert (it waits
 * for that transaction and then locks the committed row), so callers see exactly what they saw before.
 */
export async function readCounter(tx: TxSql, userId: string, dayKey: string, counter: string): Promise<number> {
  const [row] = await tx<{ value: number }[]>`
    INSERT INTO economy.daily_counters (user_id, day_key, counter, value) VALUES (${userId}, ${dayKey}, ${counter}, 0)
    ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = economy.daily_counters.value
    RETURNING value`;
  return row!.value;
}

/**
 * Claim a one-time marker (a counter that goes from absent or 0 to 1), in one round trip. Returns true for the first
 * claim; false when the marker is already set. Same rows and lock as readCounter() > 0 followed by addCounter(+1).
 */
export async function claimOnce(tx: TxSql, userId: string, dayKey: string, counter: string): Promise<boolean> {
  const rows = await tx`
    INSERT INTO economy.daily_counters (user_id, day_key, counter, value) VALUES (${userId}, ${dayKey}, ${counter}, 1)
    ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = 1 WHERE economy.daily_counters.value = 0
    RETURNING value`;
  return rows.length === 1;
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
