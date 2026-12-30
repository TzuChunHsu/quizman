/**
 * Public player card: what one player may see of another in a room, on the VS screen and from the friend list. Only
 * public fields travel. A block in either direction answers NOT_FOUND, and the statistics follow the owner's
 * statsVisibility setting.
 */
import { legendCrest, seasonRewardsPresent } from './schema-caps';
import { legendModes } from './leaderboards';
import type { AnySql } from '@ka/db';
import { divisionFor, tierFor } from '@ka/game-engine';
import { ApiError, type GameConfig } from '@ka/shared';
import type { ProfileRow } from './profiles';
import { currentSeason } from './settlement';
import { relationBetween, settingsOf } from './social';
import { ticketLooks } from './ticket-looks';

interface Badge {
  id: string;
  title: string;
  category: string;
  rarity: string;
}

export async function publicPlayer(
  sql: AnySql,
  active: { config: GameConfig; releaseId: string },
  viewer: ProfileRow,
  userId: string,
  now: number,
) {
  const cfg = active.config;
  const crest = legendCrest(sql, userId, await seasonRewardsPresent(sql));
  const [p] = await sql<
    {
      user_id: string;
      nickname: string;
      level: number;
      is_guest: boolean;
      crest: string | null;
      visibility: string | null;
      badges: Badge[];
      blocked: boolean;
    }[]
  >`
    SELECT ${crest} AS crest, p.user_id, p.nickname, p.level, p.is_guest, p.settings ->> 'statsVisibility' AS visibility,
      EXISTS (SELECT 1 FROM game.blocks b WHERE (b.user_id = ${viewer.user_id} AND b.blocked_user_id = p.user_id)
                                            OR (b.user_id = p.user_id AND b.blocked_user_id = ${viewer.user_id})) AS blocked,
      COALESCE((SELECT json_agg(json_build_object('id', a.award_id, 'title', a.definition_snapshot ->> 'title',
                  'category', a.definition_snapshot ->> 'category', 'rarity', a.definition_snapshot ->> 'rarity')
                  ORDER BY array_position(p.showcase, a.award_id))
                FROM game.player_awards a
                WHERE a.user_id = p.user_id AND a.award_id = ANY(p.showcase) AND a.kind = 'ACHIEVEMENT'
                  AND a.definition_snapshot IS NOT NULL), '[]'::json) AS badges
    FROM game.profiles p WHERE p.user_id = ${userId} AND p.deleted_at IS NULL`;
  if (!p || p.blocked) throw new ApiError('NOT_FOUND', 'player not found');

  const relation = await relationBetween(sql, cfg, viewer.user_id, userId, now);
  const visible =
    relation === 'SELF' ||
    (p.visibility ?? 'public') === 'public' ||
    (p.visibility === 'friends' && relation === 'FRIEND');
  const season = await currentSeason(sql, now);
  const ratings = season
    ? await sql<{ answer_mode: string; rating: number; wins: number; losses: number; games: number }[]>`
        SELECT answer_mode, rating, wins, losses, games FROM game.ratings
        WHERE season_id = ${season.season_id} AND user_id = ${userId}`
    : [];
  const legends = await legendModes(sql, cfg.tiers, season?.season_id, userId, ratings);
  const [all] = visible
    ? await sql<{ games: number; questions: number; correct: number; best_streak: number | null }[]>`
        SELECT games::int, questions::int, correct::int, best_streak FROM game.player_stats
        WHERE user_id = ${userId} AND scope = 'ALL'`
    : [];
  const { looks } = await ticketLooks(sql, active, userId);
  const canRequest =
    cfg.flags.friends &&
    !viewer.is_guest &&
    !p.is_guest &&
    relation === 'NONE' &&
    (await settingsOf(sql, userId)).allowRequests;
  return {
    userId,
    nickname: p.nickname,
    level: p.level,
    ranks: ratings.map((r) => ({
      answerMode: r.answer_mode,
      rating: r.rating,
      tier: legends.has(r.answer_mode) ? ('LEGEND' as const) : tierFor(cfg.tiers, r.rating),
      division: divisionFor(cfg.tiers, r.rating),
      games: r.games,
      wins: r.wins,
      losses: r.losses,
    })),
    ...(p.crest ? { legendSeason: p.crest } : {}),
    badges: p.badges,
    /** null = the player keeps their record private */
    stats: visible
      ? {
          games: all?.games ?? 0,
          correct: all?.correct ?? 0,
          accuracyPct: all?.questions ? Math.round((all.correct * 100) / all.questions) : null,
          bestStreak: all?.best_streak ?? null,
        }
      : null,
    ...(looks ? { looks } : {}),
    relation,
    canRequest,
  };
}
