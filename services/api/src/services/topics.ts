/**
 * Topic catalogue (/v1/topics, NEW-TOPIC-02..05). Two halves:
 * - the public half (names, covers, formats computed from the published eligible pool, play counts) is the same for
 *   every player, so it is built once per release and cached briefly per isolate;
 * - the personal half (stars, best, mastery, reward claims) is read per player.
 *
 * Formats come from the pool, never from a checkbox: a format is offered only when the active release holds
 * enough eligible question families for it (same validity, verification and revocation filters as the run planner).
 * The two answer modes keep their own stars, records and 9-star mastery; media types (TEXT / IMAGE / IMAGE_TEXT)
 * only describe a topic and do not split progress or rewards (Owner addendum §2).
 */
import { membershipRelease } from './bank-membership';
import type { AnySql } from '@ka/db';
import type { GameConfig } from '@ka/shared';
import { signedMediaUrl, type MediaSigner } from './content';

export type AnswerMode = 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
export type Difficulty = 'EASY' | 'NORMAL' | 'HARD';
export type MediaType = 'TEXT' | 'IMAGE' | 'IMAGE_TEXT';
export const MODES: AnswerMode[] = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'];
export const DIFFICULTIES: Difficulty[] = ['EASY', 'NORMAL', 'HARD'];
export const MEDIA_TYPES: MediaType[] = ['TEXT', 'IMAGE', 'IMAGE_TEXT'];

/** Play counts below this threshold are kept private. */
export const PUBLIC_PLAYERS_MIN = 10;
/** A topic first published within this many days counts as new. */
export const NEW_TOPIC_DAYS = 14;
const CACHE_MS = 60_000;
/** Counting the question families reads the whole release, and they hardly change within one. */
const POOL_CACHE_MS = 10 * 60_000;

export interface ImageDto {
  url: string;
  alt: string;
  width: number;
  height: number;
}

export interface PublicTopic {
  topicId: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  tags: string[];
  sort: number;
  coverImage: ImageDto | null;
  thumbnail: ImageDto | null;
  featuredRank: number | null;
  firstPublishedAt: string | null;
  isNew: boolean;
  /** answer modes with at least one playable difficulty */
  supportedAnswerModes: AnswerMode[];
  /** media types present in the playable pool */
  supportedMediaTypes: MediaType[];
  /** one row per answer mode × media type with eligible question families (the six formats) */
  availableGameFormats: { answerMode: AnswerMode; mediaType: MediaType; families: number }[];
  availableDifficulties: { answerMode: AnswerMode; difficulty: Difficulty; available: boolean; families: number }[];
  availability: 'AVAILABLE' | 'PREPARING';
  publicPopularityStats: { players: number | null } | null;
}

interface TopicRow {
  topic_id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  sort: number;
  tags: string[];
  answer_modes: AnswerMode[];
  featured_rank: number | null;
  show_play_count: boolean;
  cover_key: string | null;
  cover_alt: string | null;
  cover_w: number | null;
  cover_h: number | null;
  thumb_key: string | null;
  thumb_alt: string | null;
  thumb_w: number | null;
  thumb_h: number | null;
}

let cache: { key: string; at: number; value: PublicTopic[] } | null = null;
interface PoolRow {
  topic_id: string;
  answer_mode: AnswerMode;
  difficulty: Difficulty;
  prompt_type: MediaType | null;
  families: number;
}
let poolCache: { key: string; at: number; value: PoolRow[] } | null = null;
export const clearTopicCache = () => {
  poolCache = null;
  cache = null;
};

/**
 * Covers are public pictures, so their signed links are bucketed to 6-hour windows: the same link for everyone for
 * hours keeps the image cache warm, while links still expire (the media route checks every signature).
 */
const COVER_BUCKET_MS = 6 * 3_600_000;
async function coverUrl(m: MediaSigner, key: string, now: number) {
  const bucketStart = Math.floor(now / COVER_BUCKET_MS) * COVER_BUCKET_MS;
  return signedMediaUrl({ ...m, ttlMs: COVER_BUCKET_MS * 2 }, key, bucketStart);
}

async function image(
  m: MediaSigner | null,
  key: string | null,
  alt: string | null,
  w: number | null,
  h: number | null,
  now: number,
): Promise<ImageDto | null> {
  if (!m || !key || !w || !h) return null; // no media service (local/test) or no cover → the app draws a fallback
  return { url: await coverUrl(m, key, now), alt: alt ?? '', width: w, height: h };
}

export async function publicTopics(
  sql: AnySql,
  cfg: GameConfig,
  releaseId: string,
  media: MediaSigner | null,
  now: number,
): Promise<PublicTopic[]> {
  const key = `${releaseId}:${media ? 1 : 0}`;
  if (cache && cache.key === key && now - cache.at < CACHE_MS && now >= cache.at) return cache.value;
  const at = new Date(now);
  const topics = await sql<TopicRow[]>`
    SELECT t.topic_id, t.slug, t.name, t.description, t.category, t.sort, t.tags, t.answer_modes, t.featured_rank,
           t.show_play_count,
           c.object_key AS cover_key, c.alt AS cover_alt, c.width AS cover_w, c.height AS cover_h,
           th.object_key AS thumb_key, th.alt AS thumb_alt, th.width AS thumb_w, th.height AS thumb_h
    FROM content.release_topics t
    LEFT JOIN content.media_versions c ON c.media_version_id = t.cover_media_id
    LEFT JOIN content.media_versions th ON th.media_version_id = t.cover_thumb_media_id
    WHERE t.release_id = ${releaseId}
      AND (t.visible_from IS NULL OR t.visible_from <= ${at}) AND (t.visible_to IS NULL OR t.visible_to > ${at})
      ${cfg.rewards.classicV2 ? sql`AND t.topic_id <> ${cfg.rewards.classicV2.topicId}::uuid` : sql``}
    ORDER BY t.sort, t.name, t.topic_id`;
  if (!topics.length) {
    cache = { key, at: now, value: [] };
    return cache.value;
  }

  // Both grouping levels share one scan. A family with multiple media types still counts once for the tier.
  const topicIds = topics.map((t) => t.topic_id);
  const days = cfg.pool.verificationDays;
  const poolKey = JSON.stringify([releaseId, topicIds, days ?? null]);
  const poolHit = poolCache && poolCache.key === poolKey && now >= poolCache.at && now - poolCache.at < POOL_CACHE_MS;
  const pool = poolHit
    ? poolCache!.value
    : await sql<PoolRow[]>`
    SELECT tv.topic_id, rv.answer_mode, rv.difficulty, rv.prompt_type, count(DISTINCT rv.fact_family_id)::int AS families
    FROM content.release_topic_variants tv
    JOIN content.release_variants rv ON rv.release_id = tv.release_id AND rv.variant_id = tv.variant_id
    WHERE tv.release_id = ${membershipRelease(sql, releaseId)} AND tv.topic_id = ANY(${topicIds}::uuid[])
      AND (rv.valid_from IS NULL OR rv.valid_from <= ${at})
      AND (rv.valid_to IS NULL OR rv.valid_to > ${at})
      ${days ? sql`AND rv.verified_at > ${at}::timestamptz - make_interval(days => CASE WHEN rv.volatile THEN ${days.volatile}::int ELSE ${days.stable}::int END)` : sql``}
      AND NOT EXISTS (SELECT 1 FROM content.revoked_questions rq WHERE rq.question_id = rv.question_id)
    GROUP BY GROUPING SETS (
      (tv.topic_id, rv.answer_mode, rv.difficulty, rv.prompt_type),
      (tv.topic_id, rv.answer_mode, rv.difficulty)
    )`;
  if (!poolHit) poolCache = { key: poolKey, at: now, value: pool };
  const disabled = await sql<{ topic_id: string; answer_mode: string; difficulty: string }[]>`
    SELECT topic_id, answer_mode, difficulty FROM content.disabled_topic_tiers
    WHERE topic_id = ANY(${topicIds}::uuid[])`;
  const first = await sql<{ topic_id: string; first: Date }[]>`
    WITH activations AS (
      SELECT to_release, created_at,
             lead(created_at) OVER (ORDER BY created_at, id) AS replaced_at
      FROM content.active_release_history
      WHERE created_at <= ${at}
    )
    SELECT rt.topic_id, min(greatest(a.created_at, rt.visible_from)) AS first
    FROM content.release_topics rt JOIN activations a ON a.to_release = rt.release_id
    WHERE rt.topic_id = ANY(${topicIds}::uuid[])
      AND greatest(a.created_at, rt.visible_from) <= ${at}
      AND (a.replaced_at IS NULL OR greatest(a.created_at, rt.visible_from) < a.replaced_at)
      AND (rt.visible_to IS NULL OR greatest(a.created_at, rt.visible_from) < rt.visible_to)
    GROUP BY rt.topic_id`;
  const publicCountIds = topics.filter((t) => t.show_play_count).map((t) => t.topic_id);
  const players = publicCountIds.length
    ? await sql<{ topic_id: string; n: number }[]>`
    SELECT tp.topic_id, count(DISTINCT tp.user_id)::int AS n FROM game.topic_progress tp
    JOIN game.profiles p ON p.user_id = tp.user_id AND p.deleted_at IS NULL AND NOT p.is_guest
    WHERE tp.topic_id = ANY(${publicCountIds}::uuid[]) AND tp.plays > 0
      -- test accounts and cheaters left out of analytics are left out here too (analytics.exclusions)
      AND NOT EXISTS (SELECT 1 FROM analytics.exclusions e
                      WHERE e.kind = 'USER' AND e.target = tp.user_id AND e.revoked_at IS NULL)
    GROUP BY tp.topic_id`
    : [];

  // the same eligibility rule as before: a tier is playable when it holds a full run of distinct families
  const need = Math.max(cfg.topic.questionCount, 1);
  const tierKey = (id: string, mode: string, difficulty: string) => [id, mode, difficulty].join(':');
  const byTier = new Map<string, number>();
  const closedTiers = new Set(disabled.map((t) => tierKey(t.topic_id, t.answer_mode, t.difficulty)));
  const published = new Map(first.map((f) => [f.topic_id, f.first]));
  const counts = new Map(players.map((p) => [p.topic_id, p.n]));
  const variants = new Map<string, PoolRow[]>();
  for (const row of pool) {
    if (row.prompt_type === null) {
      byTier.set(tierKey(row.topic_id, row.answer_mode, row.difficulty), row.families);
      continue;
    }
    const bucket = variants.get(row.topic_id);
    if (bucket) bucket.push(row);
    else variants.set(row.topic_id, [row]);
  }
  const out: PublicTopic[] = [];
  for (const t of topics) {
    const tiers = t.answer_modes.flatMap((am) =>
      DIFFICULTIES.map((df) => {
        const key = tierKey(t.topic_id, am, df);
        const families = byTier.get(key) ?? 0;
        const closed = closedTiers.has(key);
        return { answerMode: am, difficulty: df, available: !closed && families >= need, families };
      }),
    );
    const playableModes = MODES.filter((am) => tiers.some((x) => x.answerMode === am && x.available));
    const formats = playableModes.flatMap((am) =>
      MEDIA_TYPES.map((mt) => ({
        answerMode: am,
        mediaType: mt,
        families: (variants.get(t.topic_id) ?? [])
          .filter(
            (p) =>
              p.answer_mode === am &&
              p.prompt_type === mt &&
              tiers.some((x) => x.answerMode === am && x.difficulty === p.difficulty && x.available),
          )
          .reduce((n, p) => n + p.families, 0),
      })).filter((f) => f.families > 0),
    );
    const firstAt = published.get(t.topic_id) ?? null;
    const n = counts.get(t.topic_id) ?? 0;
    const cover = await image(media, t.cover_key, t.cover_alt, t.cover_w, t.cover_h, now);
    const thumbnail = (await image(media, t.thumb_key, t.thumb_alt, t.thumb_w, t.thumb_h, now)) ?? cover;
    out.push({
      topicId: t.topic_id,
      slug: t.slug,
      name: t.name,
      description: t.description,
      category: t.category,
      tags: t.tags,
      sort: t.sort,
      coverImage: cover,
      thumbnail,
      featuredRank: t.featured_rank,
      firstPublishedAt: firstAt?.toISOString() ?? null,
      isNew: firstAt !== null && now - firstAt.getTime() < NEW_TOPIC_DAYS * 86_400_000,
      supportedAnswerModes: playableModes,
      supportedMediaTypes: MEDIA_TYPES.filter((mt) => formats.some((f) => f.mediaType === mt)),
      availableGameFormats: formats,
      availableDifficulties: tiers,
      availability: playableModes.length ? 'AVAILABLE' : 'PREPARING',
      // a small count is hidden (null) rather than shown as "3 人玩過"; hidden entirely when the Owner turns it off
      publicPopularityStats: t.show_play_count ? { players: n >= PUBLIC_PLAYERS_MIN ? n : null } : null,
    });
  }
  cache = { key, at: now, value: out };
  return out;
}

export interface TopicProgressRow {
  topic_id: string;
  answer_mode: string;
  difficulty: string;
  best_stars: number;
  best_correct: number;
  plays: number;
}

// History and the lobby only render labels. Do not load progress, media or pool health.
export async function topicNames(sql: AnySql, cfg: GameConfig, releaseId: string, now: number) {
  const at = new Date(now);
  const topics = await sql<{ topicId: string; name: string }[]>`
 SELECT t.topic_id AS "topicId", t.name FROM content.release_topics t
 WHERE t.release_id = ${releaseId}
 AND (t.visible_from IS NULL OR t.visible_from <= ${at}) AND (t.visible_to IS NULL OR t.visible_to > ${at})
 ${cfg.rewards.classicV2 ? sql`AND t.topic_id <> ${cfg.rewards.classicV2.topicId}::uuid` : sql``}
 ORDER BY t.sort,t.name,t.topic_id`;
  return { topics };
}

/** The caller's own progress, rewards and mastery, merged onto the public catalogue. */
export async function topicCatalog(
  sql: AnySql,
  cfg: GameConfig,
  releaseId: string,
  media: MediaSigner | null,
  userId: string,
  now: number,
) {
  const pub = await publicTopics(sql, cfg, releaseId, media, now);
  if (!pub.length)
    return { questionCount: cfg.topic.questionCount, entryCost: cfg.credits.entryCost.TOPIC, topics: [] };
  const topicIds = pub.map((t) => t.topicId);
  // Lifetime stars survive ruleset changes. Keep correct/plays from that same earned row; do not combine scores
  // or play counts across different question counts. Prefer the most recently updated row on a star tie.
  const progress = await sql<TopicProgressRow[]>`
    SELECT DISTINCT ON (topic_id, answer_mode, difficulty)
      topic_id, answer_mode, difficulty, best_stars, best_correct, plays
    FROM game.topic_progress WHERE user_id = ${userId} AND topic_id = ANY(${topicIds}::uuid[])
    ORDER BY topic_id, answer_mode, difficulty, best_stars DESC, updated_at DESC, ruleset COLLATE "C"`;
  const rewards = await sql<{ topic_id: string; answer_mode: string; difficulty: string; reward_kind: string }[]>`
    SELECT topic_id, answer_mode, difficulty, reward_kind FROM game.topic_rewards WHERE user_id = ${userId} AND campaign_id = 'base' AND topic_id = ANY(${topicIds}::uuid[])`;
  const second = cfg.rewards.classicV2
    ? await sql<
        { counter: string }[]
      >`SELECT counter FROM economy.daily_counters WHERE user_id=${userId} AND day_key='once' AND counter LIKE 'second:%'`
    : [];
  const keyOf = (topicId: string, mode: string, difficulty: string) => [topicId, mode, difficulty].join(':');
  const progressByTier = new Map(progress.map((r) => [keyOf(r.topic_id, r.answer_mode, r.difficulty), r]));
  const rewardKeys = new Set(rewards.map((r) => `${keyOf(r.topic_id, r.answer_mode, r.difficulty)}:${r.reward_kind}`));
  const secondKeys = new Set(second.map(({ counter }) => counter));
  const topics = pub.map((t) => {
    const tiers = t.availableDifficulties.map((x) => {
      const key = keyOf(t.topicId, x.answerMode, x.difficulty);
      const p = progressByTier.get(key);
      const got = (kind: string) => rewardKeys.has(`${key}:${kind}`);
      return {
        answerMode: x.answerMode,
        difficulty: x.difficulty,
        available: x.available,
        families: x.families,
        stars: p?.best_stars ?? 0,
        bestCorrect: p?.best_correct ?? 0,
        plays: p?.plays ?? 0,
        rewards: {
          firstClearCoins: cfg.topic.firstClearCoins[x.difficulty],
          firstClearClaimed: got('FIRST_CLEAR'),
          ...(cfg.rewards.classicV2
            ? {
                secondCoins: cfg.topic.firstClearCoins[x.difficulty],
                secondClaimed: got('FIRST_THREE_STAR') || secondKeys.has(`second:${userId}:${key}`),
                repeats: cfg.rewards.classicV2.repeats[x.difficulty],
              }
            : {}),
          firstThreeStarCoins:
            cfg.topic.firstThreeStarCoins[x.difficulty] -
            (cfg.rewards.classicV2 ? cfg.topic.firstClearCoins[x.difficulty] : 0),
          firstThreeStarClaimed: got('FIRST_THREE_STAR'),
        },
      };
    });
    const mastery = Object.fromEntries(
      t.supportedAnswerModes.map((am) => {
        const mine = tiers.filter((x) => x.answerMode === am);
        return [am, mine.length === 3 && mine.every((x) => x.stars >= 3)];
      }),
    ) as Partial<Record<AnswerMode, boolean>>;
    const { availableDifficulties: _omit, ...rest } = t;
    return {
      ...rest,
      tiers,
      playerProgress: {
        stars: tiers.reduce((n, x) => n + x.stars, 0),
        maxStars: tiers.length * 3,
        plays: tiers.reduce((n, x) => n + x.plays, 0),
        completed: tiers.some((x) => x.available) && tiers.filter((x) => x.available).every((x) => x.stars >= 3),
        started: tiers.some((x) => x.plays > 0),
      },
      masteryStatus: mastery,
    };
  });
  return { questionCount: cfg.topic.questionCount, entryCost: cfg.credits.entryCost.TOPIC, topics };
}

/** The same bucketed, signed picture link, for other public pictures (announcement images). */
export const publicImage = image;
