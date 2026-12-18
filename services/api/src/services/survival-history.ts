import type { AnySql, Sql } from '@ka/db';
import { dayKey, type GameConfig } from '@ka/shared';
import { z } from 'zod';
import { recordMissionEvent } from './missions';
import { bumpCounter, touchActiveDay } from './player-counters';
import { operationsReadyAvailable } from './schema-caps';
import { evaluateAwards } from './stats';

export const SURVIVAL_HISTORY_MS = 7 * 86_400_000;

export const SurvivalHistoryResultZ = z
  .strictObject({
    matchId: z.uuid(),
    endedAtMs: z.number().int().min(0).max(8_640_000_000_000_000),
    players: z
      .array(
        z.strictObject({
          userId: z.uuid(),
          rank: z.number().int().min(1).max(12),
          won: z.boolean(),
          abandoned: z.boolean(),
          accepted: z.number().int().min(0).max(1000),
        }),
      )
      .min(2)
      .max(12),
  })
  .refine((r) => new Set(r.players.map((p) => p.userId)).size === r.players.length)
  .refine((r) => r.players.every((p) => p.rank <= r.players.length));

export async function survivalHistoryAvailable(sql: AnySql) {
  const [row] = await sql<{ available: boolean }[]>`
    SELECT to_regclass('game.cs_match_history') IS NOT NULL AS available`;
  return !!row?.available;
}

export async function storeSurvivalHistory(sql: AnySql, result: z.infer<typeof SurvivalHistoryResultZ>, now: number) {
  if (result.endedAtMs < now - SURVIVAL_HISTORY_MS || result.endedAtMs > now + 60_000)
    return { status: 'OUTSIDE_WINDOW' as const };
  if (!(await survivalHistoryAvailable(sql))) return { status: 'SCHEMA_PENDING' as const };
  // Use one atomic insert, including duplicate replays. Deleted accounts are not given a new history row.
  const rows = await sql<{ user_id: string; abandoned: boolean }[]>`
    WITH eligible AS (
      SELECT p.user_id
      FROM game.profiles p
      WHERE p.user_id = ANY(${result.players.map((p) => p.userId)}::uuid[]) AND p.deleted_at IS NULL
      ORDER BY p.user_id FOR SHARE
    )
    INSERT INTO game.cs_match_history (user_id, match_id, ended_at, rank, player_count, accepted, won, abandoned)
    SELECT x."userId", ${result.matchId}, ${new Date(result.endedAtMs)}, x.rank, ${result.players.length}, x.accepted, x.won, x.abandoned
    FROM jsonb_to_recordset(${sql.json(result.players)}::jsonb)
      AS x("userId" uuid, rank smallint, accepted smallint, won boolean, abandoned boolean)
    JOIN eligible e ON e.user_id = x."userId"
    ON CONFLICT (user_id, match_id) DO NOTHING
    RETURNING user_id, abandoned`;
  return { status: 'RECORDED' as const, recorded: rows.filter((r) => !r.abandoned).map((r) => r.user_id) };
}

/**
 * Operations-ready (migration 0060): a finished 逛三園 game counts toward the survivalGames counter, the active day,
 * missions and the achievements. Runs only for history rows this call inserted (a replay inserts none), so a game
 * counts once; leavers do not count.
 */
export async function countSurvivalGames(sql: Sql, cfg: GameConfig, matchId: string, userIds: string[], now: number) {
  if (!userIds.length || !(await operationsReadyAvailable(sql))) return;
  for (const userId of userIds)
    await sql.begin(async (tx) => {
      await bumpCounter(tx, userId, 'survivalGames');
      await touchActiveDay(tx, userId, dayKey(now, cfg.global.rewardTimezone));
      await recordMissionEvent(
        tx,
        cfg,
        userId,
        `survival:${matchId}:${userId}`,
        { mode: null, increments: { games: 1, survivalGames: 1 } },
        now,
      );
      await evaluateAwards(tx, userId, now, `survival:${matchId}`);
    });
}

export async function survivalHistoryPage(
  sql: AnySql,
  userId: string,
  now: number,
  limit: number,
  before: { at: Date; id: string } | null,
) {
  if (!(await survivalHistoryAvailable(sql))) return [];
  return sql<
    {
      ended_at: Date;
      match_id: string;
      rank: number;
      accepted: number;
      abandoned: boolean;
      won: boolean;
      players: number;
    }[]
  >`
    SELECT match_id, ended_at, rank, accepted, abandoned, won, player_count AS players
    FROM game.cs_match_history
    WHERE user_id = ${userId} AND ended_at >= ${new Date(now - SURVIVAL_HISTORY_MS)}
      ${before ? sql`AND (ended_at, match_id) < (${before.at}, ${before.id})` : sql``}
    ORDER BY ended_at DESC, match_id DESC LIMIT ${limit}`;
}
