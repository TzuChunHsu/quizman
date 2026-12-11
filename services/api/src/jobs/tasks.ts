/**
 * Scheduled maintenance (Worker cron, plan §06 jobs, T02B-07, T05-06, T10-05). Every task is idempotent and bounded,
 * so overlapping or repeated cron invocations are safe. Consumer of config.rating (season length, soft reset) and config.ops.
 */
import type { Sql } from '@ka/db';
import { softReset } from '@ka/game-engine';
import { dayKey } from '@ka/shared';
import { newId } from '../lib/ids';
import { reapExpiredLocks } from '../services/activity-lock';
import { loadActiveConfig } from '../services/config-provider';
import { reconcile, runAnalyticsJob } from '../services/analytics';
import { sweepRuns } from '../services/solo';

const DAY = 86_400_000;
/**
 * Typed solo answers (game.solo_answers.private_text) are kept this long, then cleared (KI-SEC-04). The match result
 * (matched / is_correct) stays. 30 days is the engineering default; the privacy policy must state the same figure and
 * the Owner may change it (docs/OWNER_DECISIONS.md).
 */
export const TYPED_ANSWER_RETENTION_DAYS = 30;
const PURGE_BATCH = 5000;

export async function expireReservationsAndRooms(sql: Sql, now: number) {
  const reservations = await reapExpiredLocks(sql, now);
  const rooms =
    await sql`UPDATE game.rooms SET status = 'CLOSED' WHERE status <> 'CLOSED' AND expires_at <= ${new Date(now)}`;
  return { reservations, rooms: rooms.count };
}

export async function pruneEphemeral(sql: Sql, now: number) {
  const idem = await sql`DELETE FROM ops.idempotency_keys WHERE expires_at <= ${new Date(now)}`;
  const rl = await sql`DELETE FROM ops.rate_limits WHERE window_start < ${new Date(now - DAY)}`;
  // exposure history only needs the recent window used by selection; 90 days is far beyond recentGlobal
  const exp = await sql`DELETE FROM game.question_exposures WHERE exposed_at < ${new Date(now - 90 * DAY)}`;
  const typed = await sql`
    UPDATE game.solo_answers SET private_text = NULL
    WHERE (run_id, question_index) IN (
      SELECT run_id, question_index FROM game.solo_answers
      WHERE private_text IS NOT NULL AND received_at < ${new Date(now - TYPED_ANSWER_RETENTION_DAYS * DAY)}
      LIMIT ${PURGE_BATCH})`;
  return { idempotency: idem.count, rateLimits: rl.count, exposures: exp.count, typedAnswers: typed.count };
}

/** Close an ended season, soft-reset ratings into the next one. Creates the first season if none exists. */
export async function rolloverSeason(sql: Sql, now: number) {
  const { config, configHash } = await loadActiveConfig(sql, now);
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('season.rollover'))`;
    const [cur] = await tx<
      { season_id: string; ends_at: Date }[]
    >`SELECT season_id, ends_at FROM game.seasons WHERE status = 'ACTIVE' FOR UPDATE`;
    if (cur && cur.ends_at.getTime() > now) return { action: 'none' as const };
    const start = cur ? cur.ends_at : new Date(now);
    const end = new Date(start.getTime() + config.rating.seasonDays * DAY);
    const seasonId = newId();
    if (cur) await tx`UPDATE game.seasons SET status = 'FINALIZED' WHERE season_id = ${cur.season_id}`;
    const n = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM game.seasons`;
    await tx`INSERT INTO game.seasons (season_id, name, starts_at, ends_at, status, ruleset_hash)
             VALUES (${seasonId}, ${`S${(n[0]?.n ?? 0) + 1}`}, ${start}, ${end}, 'ACTIVE', ${configHash})`;
    let carried = 0;
    if (cur) {
      const rows = await tx<{ answer_mode: string; user_id: string; rating: number }[]>`
        SELECT answer_mode, user_id, rating FROM game.ratings WHERE season_id = ${cur.season_id} AND games > 0`;
      for (const r of rows) {
        await tx`INSERT INTO game.ratings (season_id, answer_mode, user_id, rating) VALUES (${seasonId}, ${r.answer_mode}, ${r.user_id}, ${softReset(config.rating, r.rating)}) ON CONFLICT DO NOTHING`;
        carried++;
      }
    }
    return { action: cur ? ('rolled' as const) : ('created' as const), seasonId, carried };
  });
}

/** Account deletion: anonymise remaining PII; financial/ledger rows keep only the pseudonymous id (legal retention). */
export async function processDeletions(sql: Sql, now: number, limit = 50) {
  const jobs = await sql<
    { user_id: string }[]
  >`SELECT user_id FROM ops.account_deletion_jobs WHERE status = 'PENDING' ORDER BY requested_at LIMIT ${limit}`;
  for (const j of jobs) {
    await sql.begin(async (tx) => {
      await tx`UPDATE game.profiles SET nickname = '已刪除玩家', public_alias = 'deleted', settings = '{}'::jsonb, showcase = '{}' WHERE user_id = ${j.user_id}`;
      await tx`DELETE FROM game.blocks WHERE user_id = ${j.user_id} OR blocked_user_id = ${j.user_id}`;
      await tx`UPDATE ops.support_requests SET message = '[deleted]' WHERE user_id = ${j.user_id}`;
      await tx`UPDATE game.reports SET note = NULL WHERE reporter_id = ${j.user_id}`;
      await tx`UPDATE game.solo_answers SET private_text = NULL
               WHERE private_text IS NOT NULL AND run_id IN (SELECT run_id FROM game.solo_runs WHERE user_id = ${j.user_id})`;
      await tx`UPDATE ops.account_deletion_jobs SET status = 'COMPLETED', completed_at = ${new Date(now)} WHERE user_id = ${j.user_id}`;
    });
  }
  return { completed: jobs.length };
}

/** Every 5th minute. */
export const analyticsDue = (now: number) => new Date(now).getUTCMinutes() % 5 === 0;
/** Once a day at 03:10 Asia/Taipei (19:10 UTC), after the day has settled. */
export const reconcileDue = (now: number) => {
  const d = new Date(now);
  return d.getUTCHours() === 19 && d.getUTCMinutes() === 10;
};

export async function runScheduled(
  sql: Sql,
  now: number,
  log: (l: 'info' | 'warn' | 'error', m: string, f?: Record<string, unknown>) => void,
) {
  const results: Record<string, unknown> = {};
  const steps: [string, () => Promise<unknown>][] = [
    ['sweepRuns', () => sweepRuns(sql, now)],
    ['expire', () => expireReservationsAndRooms(sql, now)],
    ['prune', () => pruneEphemeral(sql, now)],
    ['season', () => rolloverSeason(sql, now)],
    ['deletions', () => processDeletions(sql, now)],
    // analytics is not real time (docs/ANALYTICS_METRICS.md): facts every 5 minutes, a nightly check of 3 days
    ...(analyticsDue(now)
      ? ([['analytics', () => runAnalyticsJob(sql, now)]] as [string, () => Promise<unknown>][])
      : []),
    ...(reconcileDue(now)
      ? ([['analyticsReconcile', () => reconcile(sql, dayKey(now - 3 * DAY), dayKey(now - DAY))]] as [
          string,
          () => Promise<unknown>,
        ][])
      : []),
  ];
  for (const [name, fn] of steps) {
    try {
      results[name] = await fn();
    } catch (e) {
      // one failing task never blocks the others; next tick retries
      log('error', `scheduled task ${name} failed`, { message: (e as Error).message });
      results[name] = { error: true };
    }
  }
  return results;
}
