/**
 * Unauthenticated routes: health, public config, media (signed URLs), leaderboards (cacheable).
 * Consumer of config.leaderboard (page size, cache TTL) and config.tiers (legend rule).
 */
import { Hono } from 'hono';
import { tierFor } from '@ka/game-engine';
import { ApiError, hmacHex, publicConfig, timingSafeEqualHex } from '@ka/shared';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { ok, query } from '../lib/http';
import { loadActiveConfig } from '../services/config-provider';
import { rulesetId } from '../services/content';
import { activeSeason } from '../services/settlement';

const BoardQ = z.object({
  answerMode: z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']),
  page: z.coerce.number().int().min(0).max(100).default(0),
});

export function publicRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/health', (c) => ok(c, { status: 'ok' }));

  r.get('/v1/config', async (c) => {
    const d = c.get('deps');
    const a = await loadActiveConfig(d.sql, d.now());
    return ok(
      c,
      { releaseId: a.releaseId, configHash: a.configHash, config: publicConfig(a.config, a.configHash) },
      200,
      { 'Cache-Control': 'public, max-age=30' },
    );
  });

  r.get('/v1/media/:key', async (c) => {
    const d = c.get('deps');
    if (!d.media || !d.mediaStore) throw new ApiError('MEDIA_UNAVAILABLE', 'media disabled');
    const key = c.req.param('key');
    const exp = Number(c.req.query('exp'));
    const sig = c.req.query('sig') ?? '';
    if (
      !Number.isFinite(exp) ||
      exp < d.now() ||
      !timingSafeEqualHex(await hmacHex(d.media.secret, `${key}.${exp}`), sig)
    )
      throw new ApiError('FORBIDDEN', 'invalid or expired media link');
    const obj = await d.mediaStore.get(key);
    if (!obj) throw new ApiError('NOT_FOUND', 'media not found');
    return new Response(obj.body as BodyInit, {
      headers: {
        'Content-Type': obj.contentType,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  // Ranked: current season, by rating; alias shown when the player opted in. Never exposes user ids of others.
  r.get('/v1/leaderboards/ranked', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { config: cfg } = await loadActiveConfig(d.sql, now);
    const q = query(c, BoardQ);
    const season = await activeSeason(d.sql, now);
    if (!season) return ok(c, { seasonId: null, entries: [] });
    const size = cfg.leaderboard.pageSize;
    const rows = await d.sql<
      { nickname: string; public_alias: string; alias: boolean; rating: number; games: number }[]
    >`
      SELECT p.nickname, p.public_alias, coalesce((p.settings->>'leaderboardAlias')::boolean, false) AS alias, r.rating, r.games
      FROM game.ratings r JOIN game.profiles p ON p.user_id = r.user_id
      WHERE r.season_id = ${season.season_id} AND r.answer_mode = ${q.answerMode} AND r.games > 0 AND p.deleted_at IS NULL
        AND (p.banned_until IS NULL OR p.banned_until < now())
      ORDER BY r.rating DESC, r.user_id LIMIT ${size} OFFSET ${q.page * size}`;
    const gm = cfg.tiers.thresholds[5];
    const entries = rows.map((row, i) => {
      const rank = q.page * size + i + 1;
      return {
        rank,
        name: row.alias ? row.public_alias : row.nickname,
        rating: row.rating,
        games: row.games,
        tier: tierFor(
          cfg.tiers,
          row.rating,
          row.rating >= gm ? { rankAmongGrandmasters: rank, validGames: row.games } : undefined,
        ),
      };
    });
    return ok(c, { seasonId: season.season_id, answerMode: q.answerMode, page: q.page, entries }, 200, {
      'Cache-Control': `public, max-age=${cfg.leaderboard.cacheTtlS}`,
    });
  });

  // Classic personal bests for the CURRENT ruleset only (different rulesets never share a board).
  r.get('/v1/leaderboards/classic', async (c) => {
    const d = c.get('deps');
    const { config: cfg } = await loadActiveConfig(d.sql, d.now());
    const q = query(c, BoardQ.extend({ kind: z.enum(['ANY', 'PURE']).default('ANY') }));
    const ruleset = await rulesetId('classic', q.answerMode, cfg);
    const size = cfg.leaderboard.pageSize;
    const rows = await d.sql<
      { nickname: string; public_alias: string; alias: boolean; score: number; levels: number; revives: number }[]
    >`
      SELECT p.nickname, p.public_alias, coalesce((p.settings->>'leaderboardAlias')::boolean, false) AS alias, b.score, b.levels, b.revives
      FROM game.personal_bests b JOIN game.profiles p ON p.user_id = b.user_id
      WHERE b.mode = 'CLASSIC' AND b.answer_mode = ${q.answerMode} AND b.ruleset = ${ruleset} AND b.kind = ${q.kind} AND p.deleted_at IS NULL
      ORDER BY b.score DESC, b.achieved_at, b.user_id LIMIT ${size} OFFSET ${q.page * size}`;
    return ok(
      c,
      {
        ruleset,
        kind: q.kind,
        entries: rows.map((row, i) => ({
          rank: q.page * size + i + 1,
          name: row.alias ? row.public_alias : row.nickname,
          score: row.score,
          levels: row.levels,
          revives: row.revives,
        })),
      },
      200,
      { 'Cache-Control': `public, max-age=${cfg.leaderboard.cacheTtlS}` },
    );
  });

  r.get('/v1/leaderboards/topics/:topicId', async (c) => {
    const d = c.get('deps');
    const { config: cfg } = await loadActiveConfig(d.sql, d.now());
    const q = query(c, BoardQ.extend({ difficulty: z.enum(['EASY', 'NORMAL', 'HARD']) }));
    const topicId = z.string().uuid().parse(c.req.param('topicId'));
    const ruleset = await rulesetId('topic', q.answerMode, cfg);
    const size = cfg.leaderboard.pageSize;
    const rows = await d.sql<
      { nickname: string; public_alias: string; alias: boolean; best_correct: number; best_stars: number }[]
    >`
      SELECT p.nickname, p.public_alias, coalesce((p.settings->>'leaderboardAlias')::boolean, false) AS alias, t.best_correct, t.best_stars
      FROM game.topic_progress t JOIN game.profiles p ON p.user_id = t.user_id
      WHERE t.topic_id = ${topicId} AND t.answer_mode = ${q.answerMode} AND t.difficulty = ${q.difficulty} AND t.ruleset = ${ruleset} AND p.deleted_at IS NULL
      ORDER BY t.best_correct DESC, t.updated_at, t.user_id LIMIT ${size} OFFSET ${q.page * size}`;
    return ok(
      c,
      {
        ruleset,
        entries: rows.map((row, i) => ({
          rank: q.page * size + i + 1,
          name: row.alias ? row.public_alias : row.nickname,
          correct: row.best_correct,
          stars: row.best_stars,
        })),
      },
      200,
      { 'Cache-Control': `public, max-age=${cfg.leaderboard.cacheTtlS}` },
    );
  });

  return r;
}
