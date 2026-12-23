/**
 * Opponent cosmetic sync (flag `flags.opponentCosmetics`, default off).
 *
 * A room ticket can carry the player's public cosmetics so the room shows them to the other players. Only item ids
 * of the active release travel (never URLs or art); the app resolves pictures through GET /v1/cosmetics/looks, which
 * answers only for items of the active public catalog. Cosmetics are decoration: a failed lookup issues the ticket
 * without them, and nothing here reads or changes a wallet, an entitlement or a score.
 */
import type { AnySql } from '@ka/db';
import { LOOK_SLOTS, type GameConfig, type PlayerLooks } from '@ka/shared';
import { artScope, itemArt, type Art } from './cosmetic-art';

/** The player's equipped public cosmetics for a ticket, or an empty object while the flag is off. */
export async function ticketLooks(
  sql: AnySql,
  active: { config: GameConfig; releaseId: string },
  userId: string,
): Promise<{ looks?: PlayerLooks }> {
  if (!active.config.flags.opponentCosmetics) return {};
  try {
    const rows = await sql<{ slot: string; item_id: string }[]>`
      SELECT e.slot, e.item_id
      FROM economy.equipment e
      JOIN content.release_shop_items i ON i.item_id = e.item_id AND i.item_type = e.slot AND i.release_id = ${active.releaseId}
      WHERE e.user_id = ${userId} AND e.slot = ANY(${[...LOOK_SLOTS]}::text[])`;
    const looks: PlayerLooks = {};
    for (const row of rows) looks[row.slot as keyof PlayerLooks] = row.item_id;
    return Object.keys(looks).length ? { looks } : {};
  } catch {
    return {};
  }
}

/** Rows of a ranking that show what the player wears: 16 players × 4 slots is what one looks request resolves. */
export const BOARD_LOOKS_ROWS = 16;

/** What several players wear on a public list (avatar, frame, name plate, title), by user id. */
export async function boardLooks(
  sql: AnySql,
  active: { config: GameConfig; releaseId: string },
  userIds: readonly string[],
): Promise<Map<string, PlayerLooks>> {
  const out = new Map<string, PlayerLooks>();
  if (!active.config.flags.opponentCosmetics || !userIds.length) return out;
  const rows = await sql<{ user_id: string; slot: string; item_id: string }[]>`
    SELECT e.user_id, e.slot, e.item_id
    FROM economy.equipment e
    JOIN content.release_shop_items i ON i.item_id = e.item_id AND i.item_type = e.slot AND i.release_id = ${active.releaseId}
    WHERE e.user_id = ANY(${[...userIds]}::uuid[]) AND e.slot IN ('avatar', 'frame', 'nameplate', 'title')`;
  for (const row of rows) out.set(row.user_id, { ...out.get(row.user_id), [row.slot]: row.item_id });
  return out;
}

/** Most item ids one request may resolve: 12 players × 5 slots, rounded up. */
export const LOOKS_MAX_ITEMS = 64;

export interface LookItem {
  type: string;
  name: string;
  assetId: string;
  art?: Art;
}

/**
 * Public pictures for cosmetics other players wear in a room: only items of the active release whose type is a look
 * slot, with the equipped/match variants (and an emote pack's sticker variants).
 */
export async function lookItems(
  sql: AnySql,
  active: { config: GameConfig; releaseId: string },
  itemIds: readonly string[],
  opts: { clientVersion: string | null | undefined; now: number },
): Promise<{ items: Record<string, LookItem>; cdn?: string }> {
  const ids = [...new Set(itemIds)];
  if (!ids.length) return { items: {} };
  const rows = await sql<{ item_id: string; item_type: string; asset_id: string; name: string }[]>`
    SELECT item_id, item_type, asset_id, name FROM content.release_shop_items
    WHERE release_id = ${active.releaseId} AND item_id = ANY(${ids}::text[]) AND item_type = ANY(${[...LOOK_SLOTS]}::text[])`;
  const scope = artScope(active.config, opts.clientVersion);
  const art = await itemArt(
    sql,
    active.releaseId,
    rows.map((r) => r.item_id),
    ['equipped', 'match'],
    { scope, now: opts.now, withRender: true },
  );
  const packs = rows.filter((r) => r.item_type === 'emote_pack').map((r) => r.item_id);
  if (packs.length) {
    const stickers = await itemArt(sql, active.releaseId, packs, ['detail'], {
      scope,
      now: opts.now,
      withRender: true,
    });
    for (const [id, s] of stickers) art.set(id, { ...s, f: { ...s.f, ...(art.get(id)?.f ?? {}) } });
  }
  const items: Record<string, LookItem> = {};
  for (const r of rows) {
    const a = art.get(r.item_id);
    items[r.item_id] = { type: r.item_type, name: r.name, assetId: r.asset_id, ...(a ? { art: a } : {}) };
  }
  return art.size ? { items, cdn: scope.cdn } : { items };
}
