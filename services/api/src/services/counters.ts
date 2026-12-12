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

/**
 * Lock and read several counters of one user and day (creating each at 0) in one round trip, in the order given (the
 * same lock order as calling readCounter() for each in turn).
 */
export async function readCounters(
  tx: TxSql,
  userId: string,
  dayKey: string,
  counters: string[],
): Promise<Map<string, number>> {
  const rows = await tx<{ counter: string; value: number }[]>`
    INSERT INTO economy.daily_counters AS t (user_id, day_key, counter, value)
    SELECT ${userId}::uuid, ${dayKey}::text, c.counter, 0
    FROM unnest(${counters}::text[]) WITH ORDINALITY AS c(counter, ord) ORDER BY c.ord
    ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = t.value
    RETURNING counter, value`;
  return new Map(rows.map((r) => [r.counter, Number(r.value)]));
}

/** Add to several counters of one user and day in one round trip, in the order given. */
export async function addCounters(
  tx: TxSql,
  userId: string,
  dayKey: string,
  adds: { counter: string; delta: number }[],
): Promise<void> {
  if (adds.length === 0) return;
  await tx`
    INSERT INTO economy.daily_counters AS t (user_id, day_key, counter, value)
    SELECT ${userId}::uuid, ${dayKey}::text, a.counter, a.delta
    FROM unnest(${adds.map((a) => a.counter)}::text[], ${adds.map((a) => a.delta)}::int[]) WITH ORDINALITY AS a(counter, delta, ord)
    ORDER BY a.ord
    ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = t.value + EXCLUDED.value`;
}

/**
 * Grant up to `requested` within `cap`; returns the amount actually granted (0..requested).
 *
 * One round trip in the usual case: the row is locked and read, and the new value is written only if the row still
 * holds what was read (a row another transaction inserted after this statement's snapshot is not overwritten). When
 * that guard does not hold the statement writes nothing and the two-step read-then-add path runs instead, so the
 * result is always what readCounter() followed by addCounter() would give.
 */
export async function takeWithinCap(
  tx: TxSql,
  userId: string,
  dayKey: string,
  counter: string,
  requested: number,
  cap: number,
): Promise<number> {
  const [r] = await tx<{ used: number; value: number | null }[]>`
    WITH cur AS (
      SELECT value FROM economy.daily_counters
      WHERE user_id = ${userId} AND day_key = ${dayKey} AND counter = ${counter} FOR UPDATE
    ), g AS (
      SELECT coalesce((SELECT value FROM cur), 0) AS used
    ), up AS (
      INSERT INTO economy.daily_counters AS t (user_id, day_key, counter, value)
      SELECT ${userId}::uuid, ${dayKey}::text, ${counter}::text,
             g.used + greatest(0, least(${requested}::int, ${cap}::int - g.used)) FROM g
      ON CONFLICT (user_id, day_key, counter) DO UPDATE SET value = EXCLUDED.value
        WHERE t.value = (SELECT used FROM g)
      RETURNING value
    )
    SELECT (SELECT used FROM g) AS used, (SELECT value FROM up) AS value`;
  if (r && r.value !== null) return Number(r.value) - Number(r.used);
  const used = await readCounter(tx, userId, dayKey, counter);
  const grant = Math.max(0, Math.min(requested, cap - used));
  if (grant > 0) await addCounter(tx, userId, dayKey, counter, grant);
  return grant;
}
