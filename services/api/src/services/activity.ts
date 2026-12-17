/**
 * Active players (takeover spec §7, migration 0051). A player is active on a Taipei day when they started a solo run
 * (any mode) or took part in a match (ranked, friend room, Category Survival) that day. Sign-ins and app opens are not
 * recorded, so a player who only opens the app is not counted: the figures measure play, and the dashboard says so.
 *
 * The job folds each recent day's players into analytics.player_activity_days (idempotent: one row per player and
 * day), then recomputes the aggregate rows of those days in analytics.activity_daily. It never reads more than the
 * days it refolds, so it stays bounded however large the game tables grow.
 */
import type { AnySql, Sql } from '@ka/db';
import { dayKey } from '@ka/shared';
import { activityAvailable } from './schema-caps';

const DAY = 86_400_000;
/**
 * On its first run the job also backfills this many earlier days. Runs and matches are never deleted before 7 days
 * after settlement (jobs/lifecycle.ts HISTORY_MIN_SETTLED_DAYS, cleanup_floor in 0032, SURVIVAL_HISTORY_MS), so these
 * days are still complete; older days are not, and are never counted as exact.
 */
export const ACTIVITY_BACKFILL_DAYS = 6;
/** Player rows are deleted after this many days; the 30-day window needs 30. */
export const ACTIVITY_PLAYER_RETENTION_DAYS = 35;
/** Aggregate rows (no player ids) are kept this long. */
export const ACTIVITY_AGGREGATE_RETENTION_DAYS = 730;
const PRUNE_BATCH = 5000;
const PRUNE_MAX_BATCHES = 10;

const addDays = (day: string, n: number) => dayKey(Date.parse(`${day}T12:00:00+08:00`) + n * DAY);

export interface ActivityDay {
  day: string;
  dau: number;
  dauGuests: number;
  wau: number;
  mau: number;
  mauGuests: number;
  dauExact: boolean;
  wauExact: boolean;
  mauExact: boolean;
  trackedFrom: string;
}

async function state(sql: AnySql) {
  const [row] = await sql<{ tracked_from: string | null; last_day: string | null }[]>`
    SELECT last_result->>'trackedFrom' AS tracked_from, last_result->>'lastDay' AS last_day
    FROM analytics.job_state WHERE name = 'player_activity'`;
  return row ?? { tracked_from: null, last_day: null };
}

/** Folds the players of `days` (Taipei calendar days) into player_activity_days. Returns the rows added. */
async function foldDays(sql: AnySql, days: string[]) {
  let added = 0;
  for (const day of days) {
    const from = new Date(`${day}T00:00:00+08:00`);
    const to = new Date(from.getTime() + DAY);
    const r = await sql`
      INSERT INTO analytics.player_activity_days (day, user_id, guest)
      SELECT ${day}::date, a.user_id, p.is_guest
      FROM (
        SELECT user_id FROM game.solo_runs WHERE started_at >= ${from} AND started_at < ${to}
        UNION
        SELECT mp.user_id FROM game.matches m JOIN game.match_players mp ON mp.match_id = m.match_id
        WHERE m.ended_at >= ${from} AND m.ended_at < ${to}
        UNION
        SELECT user_id FROM game.cs_match_history WHERE ended_at >= ${from} AND ended_at < ${to}
      ) a JOIN game.profiles p ON p.user_id = a.user_id
      ON CONFLICT (day, user_id) DO NOTHING`;
    added += r.count;
  }
  return added;
}

/** Recomputes the aggregate rows of `days` from player_activity_days. */
async function aggregate(sql: AnySql, days: string[], trackedFrom: string, now: number) {
  if (!days.length) return;
  await sql`
    INSERT INTO analytics.activity_daily AS a (day, dau, dau_guests, wau, mau, mau_guests, dau_exact, wau_exact,
                                               mau_exact, tracked_from, computed_at)
    SELECT d.day,
      (SELECT count(*) FROM analytics.player_activity_days x WHERE x.day = d.day)::int,
      (SELECT count(*) FROM analytics.player_activity_days x WHERE x.day = d.day AND x.guest)::int,
      (SELECT count(DISTINCT user_id) FROM analytics.player_activity_days x
        WHERE x.day BETWEEN d.day - 6 AND d.day)::int,
      m.mau, m.guests,
      d.day >= ${trackedFrom}::date, d.day - 6 >= ${trackedFrom}::date, d.day - 29 >= ${trackedFrom}::date,
      ${trackedFrom}::date, ${new Date(now)}
    FROM unnest(${days}::date[]) AS d(day)
    CROSS JOIN LATERAL (
      -- a player counts as a guest in the window when every one of their active days there was as a guest
      SELECT count(*)::int AS mau, count(*) FILTER (WHERE g)::int AS guests FROM (
        SELECT bool_and(x.guest) AS g FROM analytics.player_activity_days x
        WHERE x.day BETWEEN d.day - 29 AND d.day GROUP BY x.user_id) w) m
    ON CONFLICT (day) DO UPDATE SET dau = EXCLUDED.dau, dau_guests = EXCLUDED.dau_guests, wau = EXCLUDED.wau,
      mau = EXCLUDED.mau, mau_guests = EXCLUDED.mau_guests, dau_exact = EXCLUDED.dau_exact,
      wau_exact = EXCLUDED.wau_exact, mau_exact = EXCLUDED.mau_exact, tracked_from = EXCLUDED.tracked_from,
      computed_at = EXCLUDED.computed_at`;
}

async function prune(sql: AnySql, today: string) {
  const playerCut = addDays(today, -ACTIVITY_PLAYER_RETENTION_DAYS);
  let players = 0;
  for (let i = 0; i < PRUNE_MAX_BATCHES; i++) {
    const r = await sql`
      DELETE FROM analytics.player_activity_days WHERE ctid = ANY(ARRAY(
        SELECT ctid FROM analytics.player_activity_days WHERE day < ${playerCut}::date LIMIT ${PRUNE_BATCH}))`;
    players += r.count;
    if (r.count < PRUNE_BATCH) break;
  }
  const aggregates = (
    await sql`DELETE FROM analytics.activity_daily
              WHERE day < ${addDays(today, -ACTIVITY_AGGREGATE_RETENTION_DAYS)}::date`
  ).count;
  return { players, aggregates };
}

/**
 * The scheduled step. Refolds every day from the day before the last one it finished (a tick may have stopped part
 * way, and a match settles after it ends) up to today, never further back than the backfill horizon.
 */
export async function runActivityJob(sql: Sql, now: number) {
  if (!(await activityAvailable(sql))) return { applied: false as const };
  const today = dayKey(now);
  const horizon = addDays(today, -ACTIVITY_BACKFILL_DAYS);
  const st = await state(sql);
  let start = st.last_day ? addDays(st.last_day, -1) : horizon;
  let trackedFrom = st.tracked_from ?? horizon;
  if (start < horizon) {
    // the job did not run for longer than the sources are kept: the days in between are lost, so tracking restarts
    // and no window that contains the gap is ever called exact
    start = horizon;
    trackedFrom = horizon;
  }
  const days: string[] = [];
  for (let d = start; d <= today; d = addDays(d, 1)) days.push(d);
  const added = await foldDays(sql, days);
  // the windows of the next 29 days also contain the refolded days, but only days up to today exist yet
  await aggregate(sql, days, trackedFrom, now);
  const pruned = await prune(sql, today);
  const result = { trackedFrom, lastDay: today };
  await sql`
    INSERT INTO analytics.job_state (name, cursor_at, last_result) VALUES ('player_activity', ${new Date(now)},
      ${sql.json(result)})
    ON CONFLICT (name) DO UPDATE SET cursor_at = EXCLUDED.cursor_at, updated_at = now(),
      last_result = EXCLUDED.last_result`;
  return { applied: true as const, days: days.length, added, pruned, trackedFrom };
}

/** The newest `limit` aggregate rows, newest first, for the internal route and the Directus projection. */
export async function activitySeries(sql: AnySql, limit = 90): Promise<ActivityDay[]> {
  const rows = await sql<
    {
      day: string;
      dau: number;
      dau_guests: number;
      wau: number;
      mau: number;
      mau_guests: number;
      dau_exact: boolean;
      wau_exact: boolean;
      mau_exact: boolean;
      tracked_from: string;
    }[]
  >`SELECT day::text, dau, dau_guests, wau, mau, mau_guests, dau_exact, wau_exact, mau_exact, tracked_from::text
    FROM analytics.activity_daily ORDER BY day DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    day: r.day,
    dau: r.dau,
    dauGuests: r.dau_guests,
    wau: r.wau,
    mau: r.mau,
    mauGuests: r.mau_guests,
    dauExact: r.dau_exact,
    wauExact: r.wau_exact,
    mauExact: r.mau_exact,
    trackedFrom: r.tracked_from,
  }));
}

/** Account deletion: the player's activity days go at once (the aggregates hold no player id). */
export async function eraseActivity(sql: AnySql, userId: string) {
  if (!(await activityAvailable(sql))) return 0;
  return (await sql`DELETE FROM analytics.player_activity_days WHERE user_id = ${userId}`).count;
}
