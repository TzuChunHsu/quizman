import type { AnySql, Sql, TxSql } from '@ka/db';
import { canonicalJson, dayKey, sha256, type GameConfig } from '@ka/shared';
import { z } from 'zod';
import { countPlay } from './club';
import { recordMissionEvent } from './missions';
import { bumpCounter, touchActiveDay } from './player-counters';

import { payRoomPlayers } from './room-rewards';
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

type SurvivalResult = z.infer<typeof SurvivalHistoryResultZ>;

/**
 * Record a finished 逛三園 game and pay for it, in one transaction: the room retries until it is acknowledged, and a
 * failure half way must leave nothing behind. A replay inserts no history row, so it counts and pays nothing.
 */
export async function settleSurvivalGame(sql: Sql, cfg: GameConfig, result: SurvivalResult, now: number) {
  if (result.endedAtMs < now - SURVIVAL_HISTORY_MS || result.endedAtMs > now + 60_000)
    return { status: 'OUTSIDE_WINDOW' as const };
  await sql.begin(async (tx) => {
    const recorded = await insertHistory(tx, result);
    if (!recorded.length) return;
    await countSurvivalGames(tx, cfg, result.matchId, recorded, now);
    await paySurvivalGame(tx, cfg, result, recorded);
  });
  return { status: 'RECORDED' as const };
}

/**
 * 逛三園 is a friend-room game, so it pays what a friend room pays, under the same daily and per-pair limits. A player
 * takes part once one of their answers was accepted.
 */
async function paySurvivalGame(tx: TxSql, cfg: GameConfig, result: SurvivalResult, recorded: string[]) {
  const paid = await payRoomPlayers(tx, cfg, {
    matchId: result.matchId,
    endedAt: result.endedAtMs,
    players: result.players.map((p) => ({
      userId: p.userId,
      rank: p.rank,
      tookPart: !p.abandoned && p.accepted > 0 && recorded.includes(p.userId),
    })),
  });
  for (const p of paid) if (p.validForReward) await countPlay(tx, cfg, p.userId, result.endedAtMs);
  // the receipt the result page reads (GET /v1/me/matches/:matchId/rewards)
  const receipt = { matchId: result.matchId, status: 'COMPLETED', mode: 'CATEGORY_SURVIVAL', players: paid };
  await tx`INSERT INTO ops.settlement_inbox (match_id, payload_hash, status, result)
           VALUES (${result.matchId}, ${await sha256(canonicalJson(result))}, 'PROCESSED', ${tx.json(receipt as never)})
           ON CONFLICT (match_id) DO NOTHING`;
}

async function insertHistory(tx: TxSql, result: SurvivalResult) {
  // Use one atomic insert, including duplicate replays. Deleted accounts are not given a new history row.
  const rows = await tx<{ user_id: string; abandoned: boolean }[]>`
    WITH eligible AS (
      SELECT p.user_id
      FROM game.profiles p
      WHERE p.user_id = ANY(${result.players.map((p) => p.userId)}::uuid[]) AND p.deleted_at IS NULL
      ORDER BY p.user_id FOR SHARE
    )
    INSERT INTO game.cs_match_history (user_id, match_id, ended_at, rank, player_count, accepted, won, abandoned)
    SELECT x."userId", ${result.matchId}, ${new Date(result.endedAtMs)}, x.rank, ${result.players.length}, x.accepted, x.won, x.abandoned
    FROM jsonb_to_recordset(${tx.json(result.players)}::jsonb)
      AS x("userId" uuid, rank smallint, accepted smallint, won boolean, abandoned boolean)
    JOIN eligible e ON e.user_id = x."userId"
    ON CONFLICT (user_id, match_id) DO NOTHING
    RETURNING user_id, abandoned`;
  return rows
    .filter((r) => !r.abandoned)
    .map((r) => r.user_id)
    .sort();
}

/**
 * Operations-ready (migration 0060): a finished 逛三園 game counts toward the survivalGames counter, the active day,
 * missions and the achievements. Runs only for history rows this call inserted (a replay inserts none), so a game
 * counts once; leavers do not count.
 */
async function countSurvivalGames(tx: TxSql, cfg: GameConfig, matchId: string, userIds: string[], now: number) {
  for (const userId of userIds) {
    const [result] = await tx<
      { won: boolean; accepted: number }[]
    >`SELECT won, accepted FROM game.cs_match_history WHERE user_id=${userId} AND match_id=${matchId} AND NOT abandoned`;
    if (!result) continue;
    if (result.won) await bumpCounter(tx, userId, 'survivalWins');
    await bumpCounter(tx, userId, 'survivalAnswers', result.accepted);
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
  }
}

export async function survivalHistoryPage(
  sql: AnySql,
  userId: string,
  now: number,
  limit: number,
  before: { at: Date; id: string } | null,
) {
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
