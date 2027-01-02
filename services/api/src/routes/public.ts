/**
 * Unauthenticated routes: health, public config, media (signed URLs), leaderboards (cacheable).
 * Consumer of config.leaderboard (page size, cache TTL) and config.tiers (legend rule).
 */
import { imageCreditsPage } from '../services/image-credits';
import { PARTS_PREFIX } from '../services/release-parts';
import { Hono } from 'hono';
import { tierFor } from '@ka/game-engine';
import {
  ApiError,
  canonicalJson,
  hmacHex,
  publicConfig,
  sha256,
  timingSafeEqualHex,
  type PlayerLooks,
} from '@ka/shared';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { ok, query } from '../lib/http';
import { isEtagMatch } from '../lib/cache-headers';
import { configKey, loadActiveConfig } from '../services/config-provider';
import { SharedCache } from '../services/shared-cache';
import { rulesetId } from '../services/content';
import { boardTtlMs, classicPage, legendIds, rankedLadder, rankedPage } from '../services/leaderboards';
import { currentSeason } from '../services/settlement';
import { BOARD_LOOKS_ROWS, boardLooks, lookItems } from '../services/ticket-looks';

/** Former answer-archive prefix in the media bucket (docs/DATA_RETENTION_POLICY.md, archive cleanup). */
const ARCHIVE_PREFIX = 'archive/';

const BoardQ = z.object({
  answerMode: z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']),
  page: z.coerce.number().int().min(0).max(100).default(0),
});

// A private cache may retain the entity for conditional reads, but must revalidate with the Worker. Cloudflare
// rules can override origin caching directives; do not opt these endpoints into an edge Cache Everything rule.
function revalidatedHeaders(etag: string, vary?: string): Record<string, string> {
  return {
    'Cache-Control': 'private, no-cache',
    // Request ID and server time differ between equivalent data responses.
    ETag: `W/"${etag}"`,
    ...(vary ? { Vary: vary } : {}),
  };
}

/** Both boards are open to anybody without signing in, so nothing of them may cost the database a query per request. */
const rankedBoards = new SharedCache<{
  entries: {
    rank: number;
    name: string;
    looks?: PlayerLooks;
    rating: number;
    games: number;
    tier: string;
  }[];
  ladder: [number, number][] | null;
  asOf: string;
}>(30_000, 40);
const classicBoards = new SharedCache<Awaited<ReturnType<typeof classicPage>>>(30_000, 20);
const publicDocument = new SharedCache<{
  data: Record<string, unknown>;
  delta: Record<string, unknown>;
  staticHash: string;
  etag: string;
}>(10 * 60_000, 4);

export function publicRoutes() {
  const r = new Hono<AppEnv>();

  // The commit is the plain BUILD_COMMIT var deploy.mjs sets (a full hex id, nothing secret). The post-deploy smoke
  // waits until /health reports the commit it just deployed before it calls the deploy good.
  r.get('/health', (c) => {
    const commit = (c.env as { BUILD_COMMIT?: string } | undefined)?.BUILD_COMMIT;
    return ok(c, { status: 'ok', ...(commit && /^[0-9a-f]{40}$/.test(commit) ? { commit } : {}) });
  });

  // Whether rooms and matchmaking can work: the API and the realtime Worker share two secrets and call each other, and a
  // mismatch shows up nowhere else until a player opens a room. Answers one word and is asked at most twice a minute.
  let link: { at: number; realtime: string } | null = null;
  r.get('/health/realtime', async (c) => {
    const d = c.get('deps');
    if (!link || d.now() - link.at > 30_000)
      link = { at: d.now(), realtime: (await d.realtime.probe?.(d.secrets.ticket)) ?? 'unreachable' };
    return ok(c, { realtime: link.realtime }, link.realtime === 'ok' ? 200 : 503);
  });

  r.get('/v1/config', async (c) => {
    const d = c.get('deps');
    // Bypass the isolate's snapshot TTL so activation, removal, and expiry are visible on the next read.
    const a = await loadActiveConfig(d.sql, d.now(), { fresh: true });
    // every open app asks again every few minutes: the document and its hash are made once per release and switch
    const { data, delta, staticHash, etag } = await publicDocument.get(configKey(a), d.now(), async () => {
      const doc = { releaseId: a.releaseId, configHash: a.configHash, config: publicConfig(a.config, a.configHash) };
      const { resources, ui, presentation, copy, ...live } = doc.config;
      const staticHash = await sha256(canonicalJson({ resources, ui, presentation, copy }));
      return {
        data: { ...doc, staticHash },
        delta: { ...doc, config: live, staticHash, partial: true },
        staticHash,
        etag: await sha256(canonicalJson(doc)),
      };
    });
    const headers = revalidatedHeaders(etag, 'X-QuizMan-Static');
    if (isEtagMatch(c.req.header('If-None-Match'), etag)) {
      return new Response(null, { status: 304, headers });
    }
    return ok(c, c.req.header('X-QuizMan-Static') === staticHash ? delta : data, 200, headers);
  });

  r.get('/v1/media/:key', async (c) => {
    const d = c.get('deps');
    if (!d.media || !d.mediaStore) throw new ApiError('MEDIA_UNAVAILABLE', 'media disabled');
    const key = c.req.param('key');
    // archive/ held answer archives (removed 2026-12-12); anything left there awaits the Owner's cleanup and is never
    // served, whatever the signature says
    if (key.startsWith(ARCHIVE_PREFIX) || key.startsWith(PARTS_PREFIX))
      throw new ApiError('NOT_FOUND', 'media not found');
    const expiry = c.req.queries('exp');
    const signatures = c.req.queries('sig');
    const exp = Number(expiry?.[0]);
    const now = d.now();
    // Retain the full signed URL as the cache identity and check its expiry before touching R2.
    if (
      expiry?.length !== 1 ||
      signatures?.length !== 1 ||
      !Number.isSafeInteger(exp) ||
      exp <= now ||
      !timingSafeEqualHex(await hmacHex(d.media.secret, `${key}.${exp}`), signatures[0]!)
    )
      throw new ApiError('FORBIDDEN', 'invalid or expired media link');
    const obj = await d.mediaStore.get(key);
    if (!obj) throw new ApiError('NOT_FOUND', 'media not found');
    return new Response(obj.body as BodyInit, {
      headers: {
        'Content-Type': obj.contentType,
        'Cache-Control': `private, max-age=${Math.max(0, Math.min(300, Math.floor((exp - d.now()) / 1000)))}, must-revalidate`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  // 圖片授權: a page for people, so it is not under /v1 and not JSON
  r.get('/image-credits', async (c) => {
    const page = Math.min(1_000, Math.max(1, Math.trunc(Number(c.req.query('page') ?? 1)) || 1));
    return c.html(await imageCreditsPage(c.get('deps').sql, page), 200, {
      'Cache-Control': 'public, max-age=3600',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
    });
  });

  // Ranked: current season, by rating; alias shown when the player opted in. Never exposes user ids of others.
  r.get('/v1/leaderboards/ranked', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    const cfg = active.config;
    const q = query(c, BoardQ.extend({ top: z.literal('100').optional() }));
    const season = await currentSeason(d.sql, now);
    if (!season) return ok(c, { seasonId: null, entries: [] });
    const size = q.top && !q.page ? 100 : cfg.leaderboard.pageSize;
    // the same page for everybody: read once in `leaderboard.cacheTtlS`, whoever and however many ask
    const board = await rankedBoards.get(
      [season.season_id, q.answerMode, size, q.page, configKey(active)].join('|'),
      now,
      async () => {
        const rows = await rankedPage(d.sql, season.season_id, q.answerMode, size, q.page * size);
        const legends = await legendIds(d.sql, cfg.tiers, season.season_id, q.answerMode, rows);
        // the top of the board shows each player's look; one who plays under an alias stays unrecognisable
        const looks = q.page
          ? null
          : await boardLooks(
              d.sql,
              active,
              rows.slice(0, BOARD_LOOKS_ROWS).flatMap((row) => (row.alias ? [] : [row.user_id])),
            );
        const entries = rows.map((row, i) => {
          const worn = looks?.get(row.user_id);
          const rank = q.page * size + i + 1;
          return {
            rank,
            name: row.alias ? row.public_alias : row.nickname,
            ...(worn && { looks: worn }),
            rating: row.rating,
            games: row.games,
            tier: legends.has(row.user_id) ? 'LEGEND' : tierFor(cfg.tiers, row.rating),
          };
        });
        const ladder = q.top && !q.page ? await rankedLadder(d.sql, season.season_id, q.answerMode) : null;
        return { entries, ladder, asOf: new Date(now).toISOString() };
      },
      boardTtlMs(cfg.leaderboard.cacheTtlS),
    );
    // the pictures of what the first rows wear come along, or every visitor would ask for them in a second request
    const cosmetics = board.ladder
      ? await lookItems(
          d.sql,
          active,
          board.entries.flatMap((e) => Object.values(e.looks ?? {})),
          { clientVersion: c.req.header('X-Client-Version'), now },
        )
      : null;
    return ok(
      c,
      {
        seasonId: season.season_id,
        answerMode: q.answerMode,
        page: q.page,
        entries: board.entries,
        ...(board.ladder && { ladder: board.ladder, asOf: board.asOf, cosmetics }),
      },
      200,
      { 'Cache-Control': `public, max-age=${cfg.leaderboard.cacheTtlS}`, Vary: 'X-Client-Version' },
    );
  });

  // Classic personal bests for the CURRENT ruleset only (different rulesets never share a board). The public board is
  // PURE only (2026Q4): a run with any revive, paid or ad, never appears here. Old clients may still send kind=ANY;
  // it is accepted and answered with the PURE board.
  r.get('/v1/leaderboards/classic', async (c) => {
    const d = c.get('deps');
    const { config: cfg } = await loadActiveConfig(d.sql, d.now());
    const q = query(c, BoardQ.extend({ kind: z.enum(['ANY', 'PURE']).optional() }));
    const ruleset = await rulesetId('classic', q.answerMode, cfg);
    const size = cfg.leaderboard.pageSize;
    const rows = await classicBoards.get(
      [q.answerMode, ruleset, size, q.page].join('|'),
      d.now(),
      () => classicPage(d.sql, { answerMode: q.answerMode, ruleset, kind: 'PURE' }, size, q.page * size),
      boardTtlMs(cfg.leaderboard.cacheTtlS),
    );
    return ok(
      c,
      {
        ruleset,
        kind: 'PURE' as const,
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

  // Removed in the 2026Q4 rework: topic progress is personal (stars, completion, mastery). Old app versions that still
  // ask get a clear 410 and show their empty state instead of an error loop.
  r.get('/v1/leaderboards/topics/:topicId', () => {
    throw new ApiError('BOARD_REMOVED', 'the topic leaderboard was removed; topic progress is personal');
  });

  return r;
}
