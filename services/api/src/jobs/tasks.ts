/**
 * Scheduled maintenance (Worker cron, plan §06 jobs, T02B-07, T05-06, T10-05). Every task is idempotent and bounded,
 * so overlapping or repeated cron invocations are safe. Consumer of config.rating (season length, soft reset) and config.ops.
 */
import { writeSeasonRewards } from '../services/season-rewards';
import {
  historyDue,
  reconcileHeld,
  reconcileHeldDue,
  sweepNotificationHistory,
  sweepVoidedPurchases,
  type IapJobDeps,
} from './iap-reconcile';
import type { Sql, TxSql } from '@ka/db';
import { softReset } from '@ka/game-engine';
import { ApiError, dayKey, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { reapExpiredLocks } from '../services/activity-lock';
import { loadActiveConfig } from '../services/config-provider';
import { purgeTopicAnswers, reconcile, runAnalyticsJob } from '../services/analytics';
import { eraseActivity, runActivityJob } from '../services/activity';
import { runEconomyFoldJob } from '../services/dashboards';
import {
  RANK_SNAPSHOT_ACTIVE_MS,
  RANK_SNAPSHOT_REBUILD_AFTER_MS,
  rebuildRankSnapshots,
} from '../services/leaderboards';
import { runResyncs } from '../services/projection';
import { deliverRealtimeDeletions, MAX_ATTEMPTS } from '../services/deletion-realtime-outbox';
import type { RealtimeClient } from '../deps';
import { sweepRuns } from '../services/solo';
import { backfillFriendCodes, eraseSocial, pruneSocial } from '../services/social';
import { referralTick } from '../services/referral';
import { erasePush, prunePush, runPush } from '../services/push';
import type { PushSender } from '../services/expo-push';
import { lockActiveExposureUsers, recordFactExposuresTx, type FactExposureRow } from '../services/exposure-v2';
import { SURVIVAL_HISTORY_MS } from '../services/survival-history';
import { ACCOUNT_RESTORE_MS } from '../services/profiles';
import { seasonRewardsPresent, supportRequestsPresent } from '../services/schema-caps';
import {
  APPLE_REVOKE_MAX_ATTEMPTS,
  APPLE_REVOKE_RETRY_MS,
  revokeAppleTokensForDeletedAccounts,
} from '../services/apple-signin-tokens';
import type { AppleSignInClient } from '../services/apple/sign-in';
import {
  activeRetention,
  OPEN_REPORT_STATUSES,
  pruneLifecycle,
  purgeHistory,
  purgeLedgers,
  purgeMatchPlans,
  purgeSoloRuns,
} from './lifecycle';

const DAY = 86_400_000;
/**
 * Typed solo answers (game.solo_answers.private_text) are kept at most this long, then cleared (KI-SEC-04, Owner
 * decision 2026-12-12: 7 days). Judging happens when the answer arrives, so the text is only kept for support. The
 * whole answer row is deleted with the run's detail 7 days after settlement (jobs/lifecycle.ts); this clears text
 * that outlives that, such as a run still unsettled.
 */
export const TYPED_ANSWER_RETENTION_DAYS = 7;
const PURGE_BATCH = 5000;
const SEASON_INSERT_CHUNK = 5000;

export async function expireReservationsAndRooms(sql: Sql, now: number) {
  const reservations = await reapExpiredLocks(sql, now);
  const rooms =
    await sql`UPDATE game.rooms SET status = 'CLOSED' WHERE status <> 'CLOSED' AND expires_at <= ${new Date(now)}`;
  return { reservations, rooms: rooms.count };
}

/** Rows removed per statement, and statements per table per tick. Each statement is its own short transaction. */
export const PRUNE_BATCH = 5000;
export const PRUNE_MAX_BATCHES = 10;
/**
 * Exposure history (game.question_exposures), without changing question selection. Selection reads each player's
 * newest cfg.pool.recentGlobal rows and newest cfg.pool.recentPerTopic rows per topic, answer mode and difficulty
 * (services/plans.ts recentExposure). V2 (P0-08) replaces the 30-day rule of 2026-12-11 with a fixed count, below: rows
 * selection can never read are removed whatever their age, and every row older than 90 days is removed, as before. A
 * player who stops playing keeps no history past 90 days.
 */
/**
 * P0-08: fixed-count bound. Each player keeps their newest EXPOSURE_KEEP_GLOBAL rows, and in each topic, answer mode and
 * difficulty their newest EXPOSURE_KEEP_TOPIC rows; every other row is removed whatever its age (and every row is
 * removed at 90 days, as before). The config schema caps pool.recentGlobal and pool.recentPerTopic at these values
 * (packages/shared/src/config/schema.ts), so any valid config reads exactly the rows it would read with no pruning at
 * all, even after the config is raised: the bound never depends on the config in force when a row was pruned.
 */
export const EXPOSURE_KEEP_GLOBAL = 200;
export const EXPOSURE_KEEP_TOPIC = 100;
export const EXPOSURE_FALLBACK_RETENTION_DAYS = 90;
/** Players visited per page of the exposure walk, pages per tick at most, and the walk's share of a tick. */
export const EXPOSURE_PAGE_USERS = 2000;
const EXPOSURE_MAX_PAGES = 10;
const EXPOSURE_BUDGET_MS = 8000;
/** ops.rate_limits_ephemeral windows are at most 10 minutes; rows older than this are dead. */
const EPHEMERAL_LIMIT_KEEP_MS = 60 * 60_000;
const FIRST_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * Delete in bounded batches so a backlog never becomes one long transaction holding locks and bloating the table.
 * `batch` deletes at most `limit` rows and returns how many it removed. A backlog drains over several ticks.
 */
async function inBatches(batch: (limit: number) => Promise<number>, maxBatches = PRUNE_MAX_BATCHES) {
  let total = 0;
  for (let i = 0; i < maxBatches; i++) {
    const n = await batch(PRUNE_BATCH);
    total += n;
    if (n < PRUNE_BATCH) break;
  }
  return total;
}

type ExposurePruneTarget = { row_tid: string; user_id: string; context_id: string; question_index: number };

/** Delete bounded raw exposure batches only after their long-term history is persisted in the same transaction. */
async function pruneExposureBatch(
  sql: Sql,
  cfg: GameConfig | null,
  pick: (tx: TxSql) => Promise<ExposurePruneTarget[]>,
): Promise<number> {
  return sql.begin(async (tx) => {
    const candidates = await pick(tx);
    if (!candidates.length) return 0;
    // Lock profiles before raw rows, as reveal writers and account deletion do. The tuple identifier
    // also guards against deleting a candidate changed since the bounded, lock-free selection.
    const active = cfg?.flags.longTermExposure
      ? await lockActiveExposureUsers(tx, [...new Set(candidates.map((r) => r.user_id))])
      : null;
    const rows = await tx<FactExposureRow[]>`
      DELETE FROM game.question_exposures e USING unnest(
        ${candidates.map((r) => r.row_tid)}::tid[], ${candidates.map((r) => r.user_id)}::uuid[],
        ${candidates.map((r) => r.context_id)}::uuid[], ${candidates.map((r) => r.question_index)}::int[]
      ) AS candidate(tid, user_id, context_id, question_index)
      WHERE e.ctid = candidate.tid AND e.user_id = candidate.user_id AND e.context_id = candidate.context_id
        AND e.question_index = candidate.question_index
      RETURNING e.user_id, e.fact_family_id
    `;
    if (cfg && active)
      await recordFactExposuresTx(
        tx,
        cfg,
        rows.filter((r) => active.has(r.user_id)),
      );
    return rows.length;
  });
}

/**
 * Remove exposure rows that question selection can never read (P0-08 fixed-count bound). Walks players in user_id
 * order, EXPOSURE_PAGE_USERS at a time, from the cursor in ops.job_cursors, and wraps around at the end. A row is removed
 * only if it is older than the player's EXPOSURE_KEEP_GLOBAL-th newest row and (for a topic row) older than the
 * EXPOSURE_KEEP_TOPIC-th newest row of its topic, answer mode and difficulty. Ties are kept, so for every valid config
 * (recentGlobal <= EXPOSURE_KEEP_GLOBAL, recentPerTopic <= EXPOSURE_KEEP_TOPIC) the rows recentExposure returns are
 * exactly the same before and after.
 */
export async function pruneExposures(
  sql: Sql,
  now: number,
  opts: { pageUsers?: number; maxPages?: number; budgetMs?: number; clock?: () => number; config?: GameConfig } = {},
) {
  const keepGlobal = EXPOSURE_KEEP_GLOBAL;
  const keepTopic = EXPOSURE_KEEP_TOPIC;
  const pageUsers = opts.pageUsers ?? EXPOSURE_PAGE_USERS;
  const clock = opts.clock ?? Date.now;
  const t0 = clock();
  const [cur] = await sql<{ position: string }[]>`SELECT position FROM ops.job_cursors WHERE name = 'prune.exposures'`;
  let from = cur?.position ?? FIRST_UUID;
  let removed = 0;
  let pages = 0;
  let wrapped = false;
  while (pages < (opts.maxPages ?? EXPOSURE_MAX_PAGES) && clock() - t0 < (opts.budgetMs ?? EXPOSURE_BUDGET_MS)) {
    // next pageUsers distinct players after the cursor, by skipping through the (user_id, exposed_at) index
    const users = await sql<{ user_id: string }[]>`
      WITH RECURSIVE u(user_id, n) AS (
        (SELECT user_id, 1 FROM game.question_exposures WHERE user_id > ${from}::uuid ORDER BY user_id LIMIT 1)
        UNION ALL
        SELECT (SELECT x.user_id FROM game.question_exposures x WHERE x.user_id > u.user_id ORDER BY x.user_id LIMIT 1),
               n + 1
        FROM u WHERE u.user_id IS NOT NULL AND n < ${pageUsers})
      SELECT user_id::text FROM u WHERE user_id IS NOT NULL`;
    pages++;
    if (!users.length) {
      // end of the table: start again from the first player next time
      from = FIRST_UUID;
      if (wrapped) break;
      wrapped = true;
      continue;
    }
    const ids = users.map((u) => u.user_id);
    removed += await inBatches(
      (n) =>
        pruneExposureBatch(
          sql,
          opts.config ?? null,
          async (tx) =>
            tx<ExposurePruneTarget[]>`
            SELECT e.ctid::text AS row_tid, e.user_id, e.context_id, e.question_index
            FROM unnest(${ids}::uuid[]) AS u(user_id)
            CROSS JOIN LATERAL (
              SELECT x.exposed_at AS floor_at FROM game.question_exposures x WHERE x.user_id = u.user_id
              ORDER BY x.exposed_at DESC OFFSET ${keepGlobal - 1} LIMIT 1) f
            JOIN game.question_exposures e ON e.user_id = u.user_id AND e.exposed_at < f.floor_at
            WHERE e.topic_id IS NULL OR e.exposed_at < (
              SELECT y.exposed_at FROM game.question_exposures y
              WHERE y.user_id = e.user_id AND y.topic_id = e.topic_id AND y.answer_mode = e.answer_mode
                AND y.difficulty = e.difficulty
              ORDER BY y.exposed_at DESC OFFSET ${keepTopic - 1} LIMIT 1)
            LIMIT ${n}`,
        ),
      // a page whose backlog is larger than this finishes on a later visit
      PRUNE_MAX_BATCHES,
    );
    from = ids[ids.length - 1]!;
    if (ids.length < pageUsers) {
      from = FIRST_UUID;
      if (wrapped) break;
      wrapped = true;
    }
  }
  await sql`
    INSERT INTO ops.job_cursors (name, position, updated_at) VALUES ('prune.exposures', ${from}, ${new Date(now)})
    ON CONFLICT (name) DO UPDATE SET position = EXCLUDED.position, updated_at = EXCLUDED.updated_at`;
  return { removed, pages };
}

export async function pruneEphemeral(sql: Sql, now: number) {
  const at = new Date(now);
  const dayAgo = new Date(now - DAY);
  // ctid batches: the outer WHERE repeats the condition, so a row changed since the inner select is left alone
  const idempotency = await inBatches(
    async (n) =>
      (
        await sql`DELETE FROM ops.idempotency_keys WHERE expires_at <= ${at} AND ctid = ANY(ARRAY(
          SELECT ctid FROM ops.idempotency_keys WHERE expires_at <= ${at} LIMIT ${n}))`
      ).count,
  );
  const rateLimits = await inBatches(
    async (n) =>
      (
        await sql`DELETE FROM ops.rate_limits WHERE window_start < ${dayAgo} AND ctid = ANY(ARRAY(
          SELECT ctid FROM ops.rate_limits WHERE window_start < ${dayAgo} LIMIT ${n}))`
      ).count,
  );
  let ephemeralLimits = 0;
  {
    const hourAgo = new Date(now - EPHEMERAL_LIMIT_KEEP_MS);
    ephemeralLimits = await inBatches(
      async (n) =>
        (
          await sql`DELETE FROM ops.rate_limits_ephemeral WHERE window_start < ${hourAgo} AND ctid = ANY(ARRAY(
            SELECT ctid FROM ops.rate_limits_ephemeral WHERE window_start < ${hourAgo} LIMIT ${n}))`
        ).count,
    );
  }
  // the age rule always runs (90 days; Retention V3: a hard 30 days); with 0028 the selection-aware walk also removes
  // rows selection can never read. A player back after a long break may therefore see a question again.
  const policy = await activeRetention(sql, now);
  const active = await loadActiveConfig(sql, now).catch((error: unknown) => {
    if (error instanceof ApiError && error.code === 'TEMPORARY_UNAVAILABLE') return null;
    throw error;
  });
  const exposureCutoff = new Date(now - Math.min(policy.exposureMaxDays, EXPOSURE_FALLBACK_RETENTION_DAYS) * DAY);
  let exposures = await inBatches((n) =>
    pruneExposureBatch(
      sql,
      active?.config ?? null,
      async (tx) => tx<ExposurePruneTarget[]>`
        SELECT ctid::text AS row_tid, user_id, context_id, question_index FROM game.question_exposures
        WHERE exposed_at < ${exposureCutoff} LIMIT ${n}
      `,
    ),
  );
  exposures += (await pruneExposures(sql, now, { config: active?.config })).removed;
  // Typed text that a hold or an open report names is evidence and stays until the case closes (issue #15). The
  const [caps] = await sql<{ support: boolean }[]>`
    SELECT to_regclass('ops.support_requests') IS NOT NULL AS support`;
  const typed = await sql`
    UPDATE game.solo_answers SET private_text = NULL
    WHERE (run_id, question_index) IN (
      SELECT a.run_id, a.question_index FROM game.solo_answers a JOIN game.solo_runs r ON r.run_id = a.run_id
      WHERE a.private_text IS NOT NULL AND a.received_at < ${new Date(now - TYPED_ANSWER_RETENTION_DAYS * DAY)}
        AND NOT EXISTS (SELECT 1 FROM game.reports g WHERE g.context_id = a.run_id
                          AND g.status = ANY(${OPEN_REPORT_STATUSES}::text[]))
        AND NOT EXISTS (SELECT 1 FROM ops.data_holds h WHERE h.released_at IS NULL
                    AND ((h.subject_type = 'SOLO_RUN' AND h.subject_id = a.run_id)
                      OR (h.subject_type = 'USER' AND h.subject_id = r.user_id)))
        ${
          caps?.support
            ? sql`AND NOT EXISTS (SELECT 1 FROM ops.support_requests s WHERE s.context_ids @> ARRAY[a.run_id::text]
                    AND s.status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED'))`
            : sql``
        }
      LIMIT ${PURGE_BATCH})`;
  const survivalCutoff = new Date(now - SURVIVAL_HISTORY_MS);
  const survivalHistory = await inBatches(
    async (n) =>
      (
        await sql`
      DELETE FROM game.cs_match_history WHERE ended_at < ${survivalCutoff}
      AND ctid = ANY(ARRAY(SELECT ctid FROM game.cs_match_history WHERE ended_at < ${survivalCutoff} LIMIT ${n}))`
      ).count,
  );
  return { idempotency, rateLimits, ephemeralLimits, exposures, typedAnswers: typed.count, survivalHistory };
}

/** Close an ended season, soft-reset ratings into the next one. Creates the first season if none exists. */
export async function rolloverSeason(sql: Sql, now: number, canRetry = () => true) {
  try {
    return await rolloverOnce(sql, now);
  } catch (err) {
    // Retry one rolled-back transaction, never an individual grant or an
    // ambiguous disconnect. The next minute's scheduler rechecks any backlog.
    const code = (err as { code?: string })?.code;
    const timedOut = code === '57014' && (err as Error).message.includes('statement timeout');
    if (!(timedOut || code === '40001' || code === '40P01' || code === '55P03') || !canRetry()) throw err;
    return rolloverOnce(sql, now);
  }
}

async function rolloverOnce(sql: Sql, now: number) {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('season.rollover'))`;
    const [cur] = await tx<
      { season_id: string; ends_at: Date }[]
    >`SELECT season_id, ends_at FROM game.seasons WHERE status = 'ACTIVE' FOR UPDATE`;
    if (cur && cur.ends_at.getTime() > now) return { action: 'none' as const };
    const { config, configHash } = await loadActiveConfig(tx, now, { fresh: true });
    const start = cur ? cur.ends_at : new Date(now);
    // Keep the announced boundary. Align the next end to midnight in Taipei (UTC+8).
    const offset = 8 * 3600000;
    const end = new Date(Math.floor((start.getTime() + offset) / DAY) * DAY - offset + config.rating.seasonDays * DAY);
    if (cur && now < start.getTime() + 600000) {
      const [pending] = await tx`SELECT 1 FROM game.activity_reservations
        WHERE season_id=${cur.season_id} AND kind='MATCH' AND state NOT IN ('COMPLETED','CANCELLED','ABANDONED')
        AND match_id IS NOT NULL AND expires_at > ${new Date(now)} LIMIT 1`;
      if (pending) return { action: 'none' as const };
    }
    const seasonId = newId();
    if (cur) await tx`UPDATE game.seasons SET status = 'FINALIZED' WHERE season_id = ${cur.season_id}`;
    const rewarded = cur ? await writeSeasonRewards(tx, config, cur.season_id) : 0;
    const n = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM game.seasons`;
    await tx`INSERT INTO game.seasons (season_id, name, starts_at, ends_at, status, ruleset_hash)
             VALUES (${seasonId}, ${`S${(n[0]?.n ?? 0) + 1}`}, ${start}, ${end}, 'ACTIVE', ${configHash})`;
    let carried = 0;
    if (cur) {
      const rows = await tx<{ answer_mode: string; user_id: string; rating: number }[]>`
        SELECT answer_mode, user_id, rating FROM game.ratings WHERE season_id = ${cur.season_id} AND (games > 0 OR rating <> ${config.rating.initial})`;
      // The soft reset stays in game-engine (one formula for every caller); the rows go in as a few set-based
      // inserts inside the same transaction, instead of one statement per player.
      for (let i = 0; i < rows.length; i += SEASON_INSERT_CHUNK) {
        const chunk = rows.slice(i, i + SEASON_INSERT_CHUNK);
        const res = await tx`
          INSERT INTO game.ratings (season_id, answer_mode, user_id, rating)
          SELECT ${seasonId}, m, u, r
          FROM unnest(${chunk.map((r) => r.answer_mode)}::text[], ${chunk.map((r) => r.user_id)}::uuid[],
                      ${chunk.map((r) => softReset(config.rating, r.rating))}::int[]) AS t(m, u, r)
          ON CONFLICT DO NOTHING`;
        carried += res.count;
      }
    }
    return { action: cur ? ('rolled' as const) : ('created' as const), seasonId, carried, rewarded };
  });
}

/** SQL over job j and profile p: the time to restore the account is over (a guest has none). */
const deletionDue = (sql: Sql, now: number) =>
  sql`j.status = 'PENDING' AND (p.deleted_at <= ${new Date(now - ACCOUNT_RESTORE_MS)} OR p.is_guest)`;

/**
 * Account deletion, once the account can no longer be restored: anonymise the personal data; financial/ledger rows keep
 * only the pseudonymous id (legal retention).
 */
export async function processDeletions(sql: Sql, now: number, limit = 50) {
  const jobs = await sql<{ user_id: string }[]>`
    SELECT j.user_id FROM ops.account_deletion_jobs j JOIN game.profiles p USING (user_id)
    WHERE ${deletionDue(sql, now)} ORDER BY p.deleted_at LIMIT ${limit}`;
  let completed = 0;
  for (const j of jobs) {
    await sql.begin(async (tx) => {
      // the profile first, like restoreAccount
      await tx`SELECT 1 FROM game.profiles WHERE user_id = ${j.user_id} FOR UPDATE`;
      const [still] = await tx`
        SELECT 1 FROM ops.account_deletion_jobs WHERE user_id = ${j.user_id} AND status = 'PENDING' FOR UPDATE`;
      if (!still) return;
      await tx`UPDATE game.profiles SET nickname = '已刪除玩家', public_alias = 'deleted', settings = '{}'::jsonb, showcase = '{}' WHERE user_id = ${j.user_id}`;
      await tx`DELETE FROM game.question_exposures WHERE user_id = ${j.user_id}`;
      await tx`DELETE FROM game.player_long_term_exposures WHERE user_id = ${j.user_id}`;
      await tx`DELETE FROM game.blocks WHERE user_id = ${j.user_id} OR blocked_user_id = ${j.user_id}`;
      await eraseActivity(tx, j.user_id);
      await erasePush(tx, j.user_id); // phones and what was sent to them
      await eraseSocial(tx, j.user_id); // friends, requests, invitations, presence; open referral bindings voided
      await tx`DELETE FROM game.cs_match_history WHERE user_id = ${j.user_id}`;
      if (await seasonRewardsPresent(tx)) await tx`DELETE FROM game.season_rewards WHERE user_id = ${j.user_id}`;
      {
        // V7 §21: saved outfits and the rename history are personal and have no legal retention need
        await tx`DELETE FROM game.appearance_presets WHERE user_id = ${j.user_id}`;
        await tx`DELETE FROM game.nickname_changes WHERE user_id = ${j.user_id}`;
      }
      if (await supportRequestsPresent(tx))
        await tx`UPDATE ops.support_requests SET message = '[deleted]' WHERE user_id = ${j.user_id}`;
      await tx`UPDATE game.reports SET note = NULL WHERE reporter_id = ${j.user_id}`;
      await tx`UPDATE game.solo_answers SET private_text = NULL
               WHERE private_text IS NOT NULL AND run_id IN (SELECT run_id FROM game.solo_runs WHERE user_id = ${j.user_id})`;
      await tx`UPDATE ops.account_deletion_jobs SET status = 'COMPLETED', completed_at = ${new Date(now)} WHERE user_id = ${j.user_id}`;
      completed++;
    });
  }
  return { completed };
}

/** Accounts whose sign-in data one run may delete. */
const LOGIN_PURGE_BATCH = 500;

/**
 * The Supabase Auth users of accounts deleted 14 days ago (Owner 2026-12-31, ADR 0050), only through the cleanup function
 * of migration 0073, which finds them itself. Null while the database has not run 0073: the sign-in data then stays.
 */
export async function forgetDeletedLogins(sql: Sql): Promise<{ deleted: number | null }> {
  const [has] = await sql<
    { ok: boolean }[]
  >`SELECT to_regprocedure('cleanup.forget_deleted_logins(integer)') IS NOT NULL AS ok`;
  if (!has?.ok) return { deleted: null };
  const [r] = await sql<{ n: number }[]>`SELECT cleanup.forget_deleted_logins(${LOGIN_PURGE_BATCH}) AS n`;
  return { deleted: r!.n };
}

/** Once a day at 03:10 Asia/Taipei (19:10 UTC), after the day has settled. */
export const reconcileDue = (now: number) => {
  const d = new Date(now);
  return d.getUTCHours() === 19 && d.getUTCMinutes() === 10;
};

/** A tick holds the scheduler lease at most this long; a crashed tick frees it when it runs out. */
export const SCHEDULER_LEASE_MS = 5 * 60_000;
/** Wall-clock budget per tick. Steps not started by then are recorded as SKIPPED and run on the next tick. */
export const SCHEDULER_BUDGET_MS = 40_000;

const MINUTE = 60_000;
/**
 * How often the steps run that no player waits for. The cron still ticks every minute, but running all of them every
 * time was about 115,000 statements a day with nobody playing. They work in bounded batches (50,000 rows a table), so
 * once in ten minutes keeps up with a million rows a day, and what is deleted a few minutes later is only deleted later.
 */
const EVERY = {
  prune: 10 * MINUTE,
  runPurge: 10 * MINUTE,
  historyPurge: 10 * MINUTE,
  matchPlanPurge: 30 * MINUTE,
  lifecycle: 30 * MINUTE,
  social: 30 * MINUTE,
  referral: 5 * MINUTE,
  analytics: 5 * MINUTE,
  activity: 15 * MINUTE,
  economyFold: 15 * MINUTE,
  ledgerPurge: 60 * MINUTE,
  deletedLogins: 60 * MINUTE,
  analyticsDetailPurge: 60 * MINUTE,
} as const;

/** Steps that react to something: they run in the very minute there is work for them, and not at all otherwise. */
type Work =
  | 'sweepRuns'
  | 'expire'
  | 'season'
  | 'realtimeDeletions'
  | 'deletions'
  | 'appleRevocations'
  | 'rankSnapshots'
  | 'projectionResync';

/** What the tick has to do, in one statement: which steps ran when, and which of the others have work waiting. */
async function plan(sql: Sql, now: number): Promise<(name: string) => boolean> {
  const at = new Date(now);
  const [r] = await sql<
    ({ runs: Record<string, { ok: boolean; at: number | null }> | null } & Record<Work, boolean>)[]
  >`
    SELECT
      (SELECT json_object_agg(name, json_build_object('ok', last_status = 'OK',
         'at', (extract(epoch FROM last_finished_at) * 1000)::float8)) FROM ops.job_runs) AS runs,
      EXISTS (SELECT 1 FROM game.solo_runs
              WHERE state NOT IN ('FINISHED', 'CANCELLED') AND last_activity_at < ${new Date(now - MINUTE)}) AS "sweepRuns",
      EXISTS (SELECT 1 FROM game.activity_reservations
              WHERE state NOT IN ('COMPLETED', 'CANCELLED', 'ABANDONED') AND expires_at <= ${at})
        OR EXISTS (SELECT 1 FROM game.rooms WHERE status <> 'CLOSED' AND expires_at <= ${at}) AS "expire",
      NOT EXISTS (SELECT 1 FROM game.seasons WHERE status = 'ACTIVE' AND ends_at > ${at}) AS "season",
      EXISTS (SELECT 1 FROM ops.account_deletion_realtime_outbox WHERE retry_at <= ${at} AND attempts < ${MAX_ATTEMPTS}) AS "realtimeDeletions",
      EXISTS (SELECT 1 FROM ops.account_deletion_jobs j JOIN game.profiles p USING (user_id)
              WHERE ${deletionDue(sql, now)}) AS "deletions",
      EXISTS (SELECT 1 FROM ops.apple_signin_tokens t JOIN ops.account_deletion_jobs j ON j.user_id = t.user_id
              WHERE j.status = 'COMPLETED' AND t.token_sealed IS NOT NULL AND t.revoke_attempts < ${APPLE_REVOKE_MAX_ATTEMPTS}
                AND (t.last_attempt_at IS NULL OR t.last_attempt_at < ${new Date(now - APPLE_REVOKE_RETRY_MS)})) AS "appleRevocations",
      EXISTS (SELECT 1 FROM game.leaderboard_rank_snapshots
              WHERE requested_at >= ${new Date(now - RANK_SNAPSHOT_ACTIVE_MS)}
                AND (as_of IS NULL OR as_of < ${new Date(now - RANK_SNAPSHOT_REBUILD_AFTER_MS)})) AS "rankSnapshots",
      EXISTS (SELECT 1 FROM ops.projection_resyncs WHERE finished_at IS NULL) AS "projectionResync"`;
  return (name) => {
    const last = r?.runs?.[name];
    // a step that failed or was cut off by the budget comes back in the next minute
    if (last && !last.ok) return true;
    if (name in EVERY)
      // ten seconds of slack, so a tick that starts a little early does not wait for another minute
      return !last?.at || now - last.at >= EVERY[name as keyof typeof EVERY] - 10_000;
    return r?.[name as Work] ?? true;
  };
}

type StepRecord = { status: 'OK' | 'ERROR' | 'SKIPPED'; ms: number; result?: unknown; error?: string };
type LeaseState = 'acquired' | 'busy';

const jsonSafe = (_k: string, v: unknown) => (typeof v === 'bigint' ? Number(v) : v);

async function acquireLease(sql: Sql, holder: string, now: number): Promise<LeaseState> {
  const rows = await sql`
      INSERT INTO ops.job_runs (name, lease_until, lease_holder, last_started_at)
      VALUES ('scheduler', ${new Date(now + SCHEDULER_LEASE_MS)}, ${holder}, ${new Date(now)})
      ON CONFLICT (name) DO UPDATE SET lease_until = EXCLUDED.lease_until, lease_holder = EXCLUDED.lease_holder,
        last_started_at = EXCLUDED.last_started_at
      WHERE ops.job_runs.lease_until IS NULL OR ops.job_runs.lease_until <= EXCLUDED.last_started_at
      RETURNING name`;
  return rows.length ? 'acquired' : 'busy';
}

async function socialTick(sql: Sql, now: number) {
  const { config } = await loadActiveConfig(sql, now);
  const prune = await pruneSocial(sql, config, now);
  const codes = config.flags.friends || config.flags.referrals ? await backfillFriendCodes(sql) : { created: 0 };
  return { prune, codes, push: await prunePush(sql, now) };
}

/** Record every step's outcome and free the lease, in one statement. Returns steps that keep failing. */
async function recordTick(sql: Sql, holder: string, now: number, steps: Record<string, StepRecord>, tickMs: number) {
  const names = ['scheduler', ...Object.keys(steps)];
  const recs: StepRecord[] = [
    { status: Object.values(steps).some((r) => r.status === 'ERROR') ? 'ERROR' : 'OK', ms: tickMs },
    ...Object.values(steps),
  ];
  const finished = new Date(now + tickMs);
  const rows = await sql<{ name: string; consecutive_failures: number }[]>`
    INSERT INTO ops.job_runs AS j (name, last_finished_at, last_status, last_duration_ms, last_result, last_error,
                                   consecutive_failures)
    SELECT n, ${finished}, s, d, r, e, CASE WHEN s = 'ERROR' THEN 1 ELSE 0 END
    FROM unnest(${names}::text[], ${recs.map((r) => r.status)}::text[], ${recs.map((r) => Math.round(r.ms))}::int[],
                ${recs.map((r) => (r.result === undefined ? null : JSON.stringify(r.result, jsonSafe)))}::jsonb[],
                ${recs.map((r) => r.error ?? null)}::text[]) AS t(n, s, d, r, e)
    ON CONFLICT (name) DO UPDATE SET last_finished_at = EXCLUDED.last_finished_at, last_status = EXCLUDED.last_status,
      last_duration_ms = EXCLUDED.last_duration_ms, last_result = EXCLUDED.last_result, last_error = EXCLUDED.last_error,
      consecutive_failures = CASE WHEN EXCLUDED.last_status = 'ERROR' THEN j.consecutive_failures + 1
                                  WHEN EXCLUDED.last_status = 'SKIPPED' THEN j.consecutive_failures ELSE 0 END,
      lease_until = CASE WHEN j.name = 'scheduler' AND j.lease_holder = ${holder} THEN NULL ELSE j.lease_until END
    RETURNING name, consecutive_failures`;
  return rows.filter((r) => r.consecutive_failures >= 3);
}

export async function runScheduled(
  sql: Sql,
  now: number,
  log: (l: 'info' | 'warn' | 'error', m: string, f?: Record<string, unknown>) => void,
  opts: {
    budgetMs?: number;
    clock?: () => number;
    revokeRealtimeAccount?: RealtimeClient['revokeAccount'];
    /** native purchase reconciliation (IAP-06); absent: the steps do not run */
    iap?: IapJobDeps;
    /** Sign in with Apple revocation for deleted accounts (ADR 0035); absent: the step does not run */
    appleSignIn?: AppleSignInClient | null;
    /** push notifications (ADR 0049); absent: the step does not run */
    push?: PushSender | null;
  } = {},
) {
  const budget = opts.budgetMs ?? SCHEDULER_BUDGET_MS;
  const clock = opts.clock ?? Date.now;
  const holder = newId();
  const lease = await acquireLease(sql, holder, now);
  if (lease === 'busy') {
    // the previous tick is still running: never stack ticks (each holds DB connections)
    log('warn', 'scheduled tick skipped: previous tick still holds the lease');
    return { skipped: 'lease_busy' as const };
  }

  const results: Record<string, unknown> = {};
  const records: Record<string, StepRecord> = {};
  const revoke = opts.revokeRealtimeAccount;
  // these decide by the clock themselves whether they are in the list at all
  const timed = new Set(['push', 'iapReconcile', 'iapHistory', 'iapVoided', 'analyticsReconcile']);
  // most important first, so a slow tick only ever postpones the cleanup and the analytics
  const steps: [string, () => Promise<unknown>][] = [
    ['sweepRuns', () => sweepRuns(sql, now)],
    ['expire', () => expireReservationsAndRooms(sql, now)],
    // every minute, early in the tick: an invitation to a room is worth little ten minutes later
    ...(opts.push
      ? ([['push', () => runPush(sql, opts.push!, now, () => clock() - t0 < budget / 3)]] as [
          string,
          () => Promise<unknown>,
        ][])
      : []),
    ['season', () => rolloverSeason(sql, now, () => clock() - t0 + 15_000 < budget)],
    ...(revoke
      ? ([['realtimeDeletions', () => deliverRealtimeDeletions(sql, now, revoke)]] as [
          string,
          () => Promise<unknown>,
        ][])
      : []),
    ['deletions', () => processDeletions(sql, now)],
    // after the deletion step: Apple tokens of deleted accounts are revoked at Apple, best effort (migration 0061)
    ...(opts.appleSignIn
      ? ([['appleRevocations', () => revokeAppleTokensForDeletedAccounts(sql, opts.appleSignIn!, now)]] as [
          string,
          () => Promise<unknown>,
        ][])
      : []),
    ['rankSnapshots', () => rebuildRankSnapshots(sql, now)],
    ['prune', () => pruneEphemeral(sql, now)],
    ['runPurge', () => purgeSoloRuns(sql, now)],
    ['matchPlanPurge', () => purgeMatchPlans(sql, now)],
    ['lifecycle', () => pruneLifecycle(sql, now)],
    ['historyPurge', () => purgeHistory(sql, now)],
    ['projectionResync', () => runResyncs(sql, now)],
    // friends (migration 0059): retention, and codes for players who have none yet
    ['social', () => socialTick(sql, now)],
    // ended campaigns and the bounded qualification pass
    ['referral', async () => referralTick(sql, (await loadActiveConfig(sql, now)).config, now)],
    // IAP-06: held native purchases every 5 minutes, Apple's notification history and Google's voided purchases hourly (iap-reconcile.ts)
    ...(opts.iap && reconcileHeldDue(now)
      ? ([['iapReconcile', () => reconcileHeld(sql, opts.iap!, now, log)]] as [string, () => Promise<unknown>][])
      : []),
    ...(opts.iap && historyDue(now)
      ? ([
          ['iapHistory', () => sweepNotificationHistory(sql, opts.iap!, now, log)],
          ['iapVoided', () => sweepVoidedPurchases(sql, opts.iap!, now, log)],
        ] as [string, () => Promise<unknown>][])
      : []),
    // analytics is not real time (docs/ANALYTICS_METRICS.md): facts every few minutes, a nightly check of 3 days
    ['analytics', () => runAnalyticsJob(sql, now)],
    // daily and monthly active players (migration 0051)
    ['activity', () => runActivityJob(sql, now)],
    // per-day currency totals by source for the economy dashboard (migration 0054)
    ['economyFold', () => runEconomyFoldJob(sql, now)],
    // after the fold: a row leaves the ledgers only once the daily totals have counted it (migration 0069)
    ['ledgerPurge', () => purgeLedgers(sql)],
    // sign-in data of accounts deleted 14 days ago (migration 0073)
    ['deletedLogins', () => forgetDeletedLogins(sql)],
    // per-question detail is aggregated by day and deleted after 30 days (DBL-09)
    ['analyticsDetailPurge', () => purgeTopicAnswers(sql, now)],
    ...(reconcileDue(now)
      ? ([['analyticsReconcile', () => reconcile(sql, dayKey(now - 3 * DAY), dayKey(now - DAY))]] as [
          string,
          () => Promise<unknown>,
        ][])
      : []),
  ];
  const t0 = clock();
  // if the plan itself cannot be read, everything runs as if it were due
  const due = await plan(sql, now).catch((e: unknown) => {
    log('error', 'scheduled plan failed', { message: (e as Error).message });
    return () => true;
  });
  for (const [name, fn] of steps) {
    if (!timed.has(name) && !due(name)) continue;
    const started = clock();
    if (started - t0 > budget) {
      records[name] = { status: 'SKIPPED', ms: 0 };
      results[name] = { skipped: 'budget' };
      continue;
    }
    try {
      results[name] = await fn();
      records[name] = { status: 'OK', ms: clock() - started, result: results[name] };
    } catch (e) {
      // one failing task never blocks the others; next tick retries
      const message = (e as Error).message;
      log('error', `scheduled task ${name} failed`, { message });
      results[name] = { error: true };
      records[name] = { status: 'ERROR', ms: clock() - started, error: message.slice(0, 500) };
    }
  }
  const skipped = Object.keys(records).filter((k) => records[k]!.status === 'SKIPPED');
  if (skipped.length) log('warn', 'scheduled tick over budget', { skipped, budgetMs: budget });
  {
    try {
      const failing = await recordTick(sql, holder, now, records, clock() - t0);
      for (const f of failing)
        log('error', `scheduled task ${f.name} keeps failing`, { consecutiveFailures: f.consecutive_failures });
    } catch (e) {
      log('error', 'scheduled tick record failed', { message: (e as Error).message });
      await sql`UPDATE ops.job_runs SET lease_until = NULL WHERE name = 'scheduler' AND lease_holder = ${holder}`.catch(
        () => undefined,
      );
    }
  }
  return results;
}
