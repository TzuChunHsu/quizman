/**
 * Announcements V2 (takeover spec §5, migration 0049): who sees which notice, in what order, and the emergency
 * withdrawal list. Notices stay part of the signed release; nothing here writes release content.
 */
import type { AnySql, TxSql } from '@ka/db';
import {
  ANNOUNCEMENT_PLATFORMS,
  APP_VERSION_RE,
  ApiError,
  type AnnouncementPlatform,
  type AnnouncementViewer,
  uuid,
} from '@ka/shared';
import type { MediaSigner } from './content';
import { announcementReadsAvailable, announcementTargetingAvailable, operationsReadyAvailable } from './schema-caps';
import { publicImage } from './topics';

/** What the client says it is. Unknown or malformed values count as "not said": only untargeted notices match. */
export function announcementViewer(
  isGuest: boolean,
  platformHeader: string | undefined,
  versionHeader: string | undefined,
): AnnouncementViewer {
  const p = (platformHeader ?? '').toLowerCase();
  const platform = (ANNOUNCEMENT_PLATFORMS as readonly string[]).includes(p) ? (p as AnnouncementPlatform) : null;
  const appVersion = versionHeader && APP_VERSION_RE.test(versionHeader) ? versionHeader : null;
  return { isGuest, platform, appVersion };
}

/**
 * The V2 visibility rule as SQL over alias `n` (content.release_announcements). It mirrors announcementVisibleTo in
 * @ka/shared; announcements.db.test.ts checks both against the same cases.
 */
export function visibleToViewer(sql: AnySql, v: AnnouncementViewer) {
  const version = v.appVersion;
  return sql`
    AND NOT EXISTS (SELECT 1 FROM content.announcement_withdrawals w
                    WHERE w.announcement_id = n.announcement_id AND w.restored_at IS NULL)
    AND n.audience IN ('ALL', ${v.isGuest ? 'GUESTS' : 'REGISTERED'})
    AND (n.platforms IS NULL ${v.platform ? sql`OR ${v.platform}::text = ANY (n.platforms)` : sql``})
    AND ((n.min_app_version IS NULL AND n.max_app_version IS NULL)
      ${
        version
          ? sql`OR ((n.min_app_version IS NULL OR string_to_array(n.min_app_version, '.')::int[] <= string_to_array(${version}::text, '.')::int[])
                AND (n.max_app_version IS NULL OR string_to_array(n.max_app_version, '.')::int[] >= string_to_array(${version}::text, '.')::int[]))`
          : sql``
      })`;
}

export interface HomeAnnouncementRow {
  announcement_id: string;
  title: string;
  body: string;
  link_url: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  category?: string;
  priority?: number;
  pinned?: boolean;
  urgent?: boolean;
  action_screen?: string | null;
  image?: { url: string; alt: string; width: number; height: number } | null;
  read?: boolean | null;
  /** operations-ready §7 (migration 0060): lobby banner and the once-per-player launch dialog */
  home_banner?: boolean;
  popup?: boolean;
}

interface MediaColumns {
  object_key?: string | null;
  media_alt?: string | null;
  media_width?: number | null;
  media_height?: number | null;
}

async function withImages<T extends MediaColumns>(
  rows: T[],
  media: MediaSigner | null,
  now: number,
): Promise<Omit<T, keyof MediaColumns>[]> {
  return Promise.all(
    rows.map(async ({ object_key, media_alt, media_width, media_height, ...rest }) => {
      if (object_key === undefined) return rest;
      return {
        ...rest,
        image: await publicImage(
          media,
          object_key ?? null,
          media_alt ?? null,
          media_width ?? null,
          media_height ?? null,
          now,
        ),
      };
    }),
  );
}

/**
 * Lobby banner and the urgent dialog read this: urgent first, then pinned, then priority, then newest. Without
 * migration 0049 it is the V1 query and V1 order.
 */
export async function homeAnnouncements(
  sql: AnySql,
  o: {
    releaseId: string;
    viewer: AnnouncementViewer;
    userId: string;
    limit: number;
    now: number;
    media: MediaSigner | null;
  },
): Promise<{ items: HomeAnnouncementRow[]; unreadCount: number | null }> {
  const at = new Date(o.now);
  if (!(await announcementTargetingAvailable(sql))) {
    const items = await sql<HomeAnnouncementRow[]>`
      SELECT announcement_id, title, body, link_url, starts_at, ends_at FROM content.release_announcements
      WHERE release_id = ${o.releaseId} AND (starts_at IS NULL OR starts_at <= ${at}) AND (ends_at IS NULL OR ends_at > ${at})
      ORDER BY starts_at DESC NULLS LAST, announcement_id ASC
      LIMIT ${o.limit}`;
    return { items, unreadCount: null };
  }
  const reads = await announcementReadsAvailable(sql);
  const ops = await operationsReadyAvailable(sql);
  const readExpr = reads
    ? sql`EXISTS (SELECT 1 FROM game.announcement_reads r WHERE r.user_id = ${o.userId}
                   AND r.release_id = n.release_id AND r.announcement_id = n.announcement_id)`
    : sql`NULL::boolean`;
  const rows = await sql<(HomeAnnouncementRow & MediaColumns & { unread_total: number })[]>`
    WITH visible AS (
      SELECT n.*, ${readExpr} AS read FROM content.release_announcements n
      WHERE n.release_id = ${o.releaseId}
        AND (n.starts_at IS NULL OR n.starts_at <= ${at}) AND (n.ends_at IS NULL OR n.ends_at > ${at})
        ${visibleToViewer(sql, o.viewer)}
    )
    SELECT v.announcement_id, v.title, v.body, v.link_url, v.starts_at, v.ends_at, v.category, v.priority, v.pinned,
           v.urgent, v.action_screen, v.read, ${ops ? sql`v.home_banner, v.popup,` : sql``}
           m.object_key, m.alt AS media_alt, m.width AS media_width, m.height AS media_height,
           (SELECT count(*) FROM visible WHERE read IS FALSE)::int AS unread_total
    FROM visible v LEFT JOIN content.media_versions m ON m.media_version_id = v.media_version_id
    ORDER BY v.urgent DESC, ${ops ? sql`(v.popup AND v.read IS FALSE) DESC, v.home_banner DESC,` : sql``}
             v.pinned DESC, v.priority DESC, v.starts_at DESC NULLS LAST, v.announcement_id ASC
    LIMIT ${o.limit}`;
  const unreadCount = reads ? (rows[0]?.unread_total ?? 0) : null;
  const items = await withImages(
    rows.map(({ unread_total: _u, ...rest }) => rest),
    o.media,
    o.now,
  );
  return { items, unreadCount };
}

/** The pinned shelf at the top of the announcement center (first page only), highest priority first. */
export async function pinnedAnnouncements(
  sql: AnySql,
  o: { releaseId: string; viewer: AnnouncementViewer; userId: string; now: number; media: MediaSigner | null },
) {
  const at = new Date(o.now);
  const reads = await announcementReadsAvailable(sql);
  const rows = await sql<(HomeAnnouncementRow & MediaColumns)[]>`
    SELECT n.announcement_id, n.title, n.body, n.link_url, n.starts_at, n.ends_at, n.category, n.priority, n.pinned,
           n.urgent, n.action_screen,
           ${
             reads
               ? sql`EXISTS (SELECT 1 FROM game.announcement_reads r WHERE r.user_id = ${o.userId}
                       AND r.release_id = n.release_id AND r.announcement_id = n.announcement_id)`
               : sql`NULL::boolean`
           } AS read,
           m.object_key, m.alt AS media_alt, m.width AS media_width, m.height AS media_height
    FROM content.release_announcements n LEFT JOIN content.media_versions m ON m.media_version_id = n.media_version_id
    WHERE n.release_id = ${o.releaseId} AND n.pinned
      AND (n.starts_at IS NULL OR n.starts_at <= ${at}) AND (n.ends_at IS NULL OR n.ends_at > ${at})
      ${visibleToViewer(sql, o.viewer)}
    ORDER BY n.priority DESC, n.starts_at DESC NULLS LAST, n.announcement_id ASC
    LIMIT 5`;
  return withImages(rows, o.media, o.now);
}

/** The columns the center's chronological stream adds under V2 (the picture comes through the join). */
export const STREAM_V2_COLUMNS = (sql: AnySql) =>
  sql`, n.link_url, n.starts_at, n.ends_at, n.category, n.priority, n.pinned, n.urgent, n.action_screen,
      m.object_key, m.alt AS media_alt, m.width AS media_width, m.height AS media_height`;

export { withImages as announcementImages };

// ---------------------------------------------------------------- emergency withdrawal (admin actions)
const NoticeId = uuid;

/** announcement_withdraw: hide one notice in every release at once, including after a rollback. */
export async function withdrawAnnouncement(
  tx: TxSql,
  target: string,
  reason: string,
  actor: string,
  now: number,
): Promise<{ withdrawn: string; releases: number }> {
  const id = NoticeId.safeParse(target);
  if (!id.success) throw new ApiError('VALIDATION_FAILED', 'targetId must be an announcement id');
  if (!(await announcementTargetingAvailable(tx)))
    throw new ApiError('FEATURE_UNAVAILABLE', 'announcement withdrawal needs database migration 0049');
  const [known] = await tx<{ releases: number }[]>`
    SELECT count(*)::int AS releases FROM content.release_announcements WHERE announcement_id = ${id.data}`;
  if (!known?.releases) throw new ApiError('NOT_FOUND', 'announcement not found in any release');
  await tx`INSERT INTO content.announcement_withdrawals (announcement_id, reason, withdrawn_by, withdrawn_at)
           VALUES (${id.data}, ${reason}, ${actor}, ${new Date(now)})
           ON CONFLICT (announcement_id) DO UPDATE
             SET reason = EXCLUDED.reason, withdrawn_by = EXCLUDED.withdrawn_by, withdrawn_at = EXCLUDED.withdrawn_at,
                 restored_by = NULL, restored_at = NULL`;
  return { withdrawn: id.data, releases: known.releases };
}

/** announcement_restore: take a withdrawn notice off the list (it shows again only where its release window allows). */
export async function restoreAnnouncement(
  tx: TxSql,
  target: string,
  actor: string,
  now: number,
): Promise<{ restored: string }> {
  const id = NoticeId.safeParse(target);
  if (!id.success) throw new ApiError('VALIDATION_FAILED', 'targetId must be an announcement id');
  if (!(await announcementTargetingAvailable(tx)))
    throw new ApiError('FEATURE_UNAVAILABLE', 'announcement withdrawal needs database migration 0049');
  const [row] = await tx<{ announcement_id: string }[]>`
    UPDATE content.announcement_withdrawals SET restored_by = ${actor}, restored_at = ${new Date(now)}
    WHERE announcement_id = ${id.data} AND restored_at IS NULL RETURNING announcement_id`;
  if (!row) throw new ApiError('INVALID_STATE', 'announcement is not withdrawn');
  return { restored: id.data };
}
