/**
 * V7 player experience (docs/V7_TRACEABILITY.md §10–§16). Consumer of config.experience, config.shop.rotation and
 * config.rewards.supplyPopup.
 *
 * - Wardrobe: owned cosmetics per slot, what is equipped, collection progress and saved appearance presets. Equipping
 *   goes through the existing shop equip rule (owned or default, type must fit the slot), so the wardrobe adds no
 *   second ownership path. Presets store item ids only and are re-validated every time they are applied.
 * - Rotating shop: a deterministic choice of which already-published items are featured each Taipei day and ISO week.
 *   It never changes a price, never invents a discount and has no paid or ad reroll.
 * - Settings: the presentation knobs the app needs (feedback, hints, share card, supply popup), all server-owned.
 *
 * Nothing here grants, prices or rates anything.
 */
import type { AnySql, Sql, TxSql } from '@ka/db';
import { ApiError, dayKey, isoWeekKey, nextLocalMidnight, nextLocalMonday, type GameConfig } from '@ka/shared';
import { equip, listRotationCards } from './shop';

/** Presentation settings for the app; read once per launch with the live-ops status. */
export function experienceSettings(cfg: GameConfig, now: number) {
  const x = cfg.experience;
  return {
    today: dayKey(now, cfg.global.rewardTimezone),
    wardrobe: { enabled: cfg.flags.wardrobe, slots: x.wardrobe.slots, presetLimit: presetLimit(cfg) },
    feedback: cfg.flags.hudFeedback
      ? { intensity: x.feedback.intensity, durationMs: x.feedback.durationMs, sound: x.feedback.sound }
      : { intensity: 'OFF' as const, durationMs: x.feedback.durationMs, sound: false },
    achievements: cfg.flags.achievementHints
      ? {
          nearCompletionLimit: x.achievements.nearCompletionLimit,
          nearMinPct: x.achievements.nearMinPct,
          milestoneIds: x.achievements.milestoneIds,
        }
      : { nearCompletionLimit: 0, nearMinPct: x.achievements.nearMinPct, milestoneIds: [] },
    rankedProgress: cfg.flags.rankedProgress,
    shareCard: cfg.flags.shareCard ? { fields: x.shareCard.fields, templates: x.shareCard.templates } : null,
    supplyPopup:
      cfg.flags.supplyPopup && cfg.flags.weeklySupply
        ? {
            maxPerDay: cfg.rewards.supplyPopup.maxPerDay,
            deferToAnnouncements: cfg.rewards.supplyPopup.deferToAnnouncements,
          }
        : null,
  };
}

const presetLimit = (cfg: GameConfig) => (cfg.flags.appearancePresets ? cfg.experience.wardrobe.presetLimit : 0);

interface WardrobeRow {
  item_id: string;
  item_type: string;
  name: string;
  rarity: string;
  asset_id: string;
  currency: 'coins' | 'gems' | null;
  price: number | null;
  is_default: boolean;
  owned: boolean;
  bundle_items: string[];
  sort: number;
  acquisition: string[] | null;
}

/** Everything the wardrobe screen shows, in one read. */
export async function wardrobeView(sql: Sql, cfg: GameConfig, releaseId: string, userId: string, now: number) {
  if (!cfg.flags.wardrobe) throw new ApiError('MODE_DISABLED', 'the wardrobe is off');
  const slots = cfg.experience.wardrobe.slots;
  const at = new Date(now);
  const rows = await sql<WardrobeRow[]>`
    SELECT i.item_id, i.item_type, i.name, i.rarity, i.asset_id, i.currency, i.price, i.is_default, i.bundle_items, i.sort,
           to_jsonb(i) -> 'acquisition' AS acquisition, (i.is_default OR inv.item_id IS NOT NULL) AS owned
    FROM content.release_shop_items i
    LEFT JOIN economy.inventory inv ON inv.user_id = ${userId}::uuid AND inv.item_id = i.item_id
    WHERE i.release_id = ${releaseId}
      AND (i.item_type = ANY(${slots}::text[]) OR i.item_type = 'bundle')
      AND (i.is_default OR inv.item_id IS NOT NULL
        OR ((i.available_from IS NULL OR i.available_from <= ${at}) AND (i.available_to IS NULL OR i.available_to > ${at})))
    ORDER BY i.sort, i.item_id`;
  const equipped = await sql<{ slot: string; item_id: string }[]>`
    SELECT slot, item_id FROM economy.equipment WHERE user_id = ${userId} AND slot = ANY(${slots}::text[])`;
  const items = rows.filter((r) => r.item_type !== 'bundle');
  const owned = new Set(items.filter((r) => r.owned).map((r) => r.item_id));
  return {
    slots,
    items: items.map((r) => ({
      itemId: r.item_id,
      type: r.item_type,
      name: r.name,
      rarity: r.rarity,
      assetId: r.asset_id,
      owned: r.owned,
      isDefault: r.is_default,
      // unowned items link to the shop; the wardrobe never sells, and a title is never for sale at all
      price: r.owned || r.item_type === 'title' ? null : r.price,
      currency: r.owned || r.item_type === 'title' ? null : r.currency,
      acquisition: r.owned ? null : (r.acquisition?.filter((a) => a !== 'SHOP' || r.item_type !== 'title') ?? null),
    })),
    equipped: Object.fromEntries(equipped.map((e) => [e.slot, e.item_id])),
    collection: collectionProgress(items, rows, owned, slots),
    presets: await listPresets(sql, cfg, userId),
    presetLimit: presetLimit(cfg),
  };
}

/** Collection progress is derived from inventory every time; nothing is stored, so it can never drift. */
export function collectionProgress(
  items: Pick<WardrobeRow, 'item_id' | 'item_type' | 'is_default'>[],
  rows: Pick<WardrobeRow, 'item_id' | 'item_type' | 'name' | 'bundle_items'>[],
  owned: Set<string>,
  slots: readonly string[],
) {
  const collectible = items.filter((i) => !i.is_default);
  const byType = slots
    .map((slot) => {
      const all = collectible.filter((i) => i.item_type === slot);
      return { type: slot, owned: all.filter((i) => owned.has(i.item_id)).length, total: all.length };
    })
    .filter((t) => t.total > 0);
  const sets = rows
    .filter((r) => r.item_type === 'bundle' && r.bundle_items.length > 0)
    .map((r) => {
      const ids = [...new Set(r.bundle_items)];
      return { setId: r.item_id, name: r.name, owned: ids.filter((id) => owned.has(id)).length, total: ids.length };
    });
  return { byType, sets };
}

async function listPresets(sql: AnySql, cfg: GameConfig, userId: string) {
  if (!presetLimit(cfg)) return [];
  const rows = await sql<{ preset_no: number; name: string; items: Record<string, string> }[]>`
    SELECT preset_no, name, items FROM game.appearance_presets WHERE user_id = ${userId} ORDER BY preset_no`;
  return rows
    .filter((r) => r.preset_no <= presetLimit(cfg))
    .map((r) => ({ presetNo: r.preset_no, name: r.name, items: r.items }));
}

/** Does this player own (or get for free) each item, and does each fit its slot? Returns the offending slots. */
async function invalidOutfitSlots(tx: TxSql, releaseId: string, userId: string, items: Record<string, string>) {
  const ids = [...new Set(Object.values(items))];
  if (!ids.length) return [];
  const rows = await tx<{ item_id: string; item_type: string; usable: boolean }[]>`
    SELECT i.item_id, i.item_type, (i.is_default OR inv.item_id IS NOT NULL) AS usable
    FROM content.release_shop_items i
    LEFT JOIN economy.inventory inv ON inv.user_id = ${userId}::uuid AND inv.item_id = i.item_id
    WHERE i.release_id = ${releaseId} AND i.item_id = ANY(${ids}::text[])`;
  const byId = new Map(rows.map((r) => [r.item_id, r]));
  return Object.entries(items)
    .filter(([slot, id]) => {
      const r = byId.get(id);
      return !r || !r.usable || r.item_type !== slot;
    })
    .map(([slot]) => slot);
}

function cleanOutfit(cfg: GameConfig, items: Record<string, string | null>) {
  const allowed = new Set<string>(cfg.experience.wardrobe.slots);
  const bad = Object.keys(items).filter((slot) => !allowed.has(slot));
  if (bad.length) throw new ApiError('VALIDATION_FAILED', 'these slots are not in the wardrobe', { slots: bad });
  return items;
}

/**
 * Equip a whole outfit at once (try-on → 套用). Each slot goes through the shop equip rule inside one transaction, so
 * either the whole look changes or nothing does. `null` puts a slot back to its default.
 */
export async function equipOutfit(
  tx: TxSql,
  cfg: GameConfig,
  releaseId: string,
  userId: string,
  items: Record<string, string | null>,
) {
  if (!cfg.flags.wardrobe) throw new ApiError('MODE_DISABLED', 'the wardrobe is off');
  const outfit = cleanOutfit(cfg, items);
  const chosen = Object.fromEntries(Object.entries(outfit).filter(([, id]) => id !== null)) as Record<string, string>;
  const invalid = await invalidOutfitSlots(tx, releaseId, userId, chosen);
  if (invalid.length) throw new ApiError('FORBIDDEN', 'some items are not yours or do not fit', { slots: invalid });
  for (const [slot, itemId] of Object.entries(outfit)) await equip(tx, releaseId, userId, slot, itemId);
  return { equipped: outfit };
}

/** Save (or overwrite) preset `presetNo`. Only owned items that fit their slot can be saved. */
export async function savePreset(
  tx: TxSql,
  cfg: GameConfig,
  releaseId: string,
  userId: string,
  presetNo: number,
  name: string,
  items: Record<string, string>,
) {
  const limit = presetLimit(cfg);
  if (!limit) throw new ApiError('MODE_DISABLED', 'appearance presets are off');

  if (presetNo < 1 || presetNo > limit)
    throw new ApiError('VALIDATION_FAILED', `preset number must be 1 to ${limit}`, { max: limit });
  const outfit = cleanOutfit(cfg, items) as Record<string, string>;
  const invalid = await invalidOutfitSlots(tx, releaseId, userId, outfit);
  if (invalid.length) throw new ApiError('FORBIDDEN', 'some items are not yours or do not fit', { slots: invalid });
  await tx`
    INSERT INTO game.appearance_presets (user_id, preset_no, name, items)
    VALUES (${userId}, ${presetNo}, ${name}, ${tx.json(outfit)})
    ON CONFLICT (user_id, preset_no) DO UPDATE SET name = EXCLUDED.name, items = EXCLUDED.items, updated_at = now()`;
  return { presetNo, name, items: outfit };
}

export async function deletePreset(tx: TxSql, cfg: GameConfig, userId: string, presetNo: number) {
  if (!presetLimit(cfg)) return { deleted: false };
  const rows = await tx`DELETE FROM game.appearance_presets WHERE user_id = ${userId} AND preset_no = ${presetNo}`;
  return { deleted: rows.count > 0 };
}

/**
 * Apply a saved preset. Items the player no longer owns (refund, clawback, retired release) are skipped, never
 * granted, and reported so the app can say which part did not apply.
 */
export async function applyPreset(tx: TxSql, cfg: GameConfig, releaseId: string, userId: string, presetNo: number) {
  if (!presetLimit(cfg)) throw new ApiError('MODE_DISABLED', 'presets are off');
  const [row] = await tx<{ items: Record<string, string> }[]>`
    SELECT items FROM game.appearance_presets WHERE user_id = ${userId} AND preset_no = ${presetNo}`;
  if (!row) throw new ApiError('NOT_FOUND', 'no such preset');
  const allowed = new Set<string>(cfg.experience.wardrobe.slots);
  const wanted = Object.fromEntries(Object.entries(row.items).filter(([slot]) => allowed.has(slot)));
  const skipped = await invalidOutfitSlots(tx, releaseId, userId, wanted);
  const usable = Object.fromEntries(Object.entries(wanted).filter(([slot]) => !skipped.includes(slot)));
  for (const [slot, itemId] of Object.entries(usable)) await equip(tx, releaseId, userId, slot, itemId);
  return { equipped: usable, skipped };
}

// ------------------------------------------------------------------ rotating shop

/** ISO week key (shared with missions): re-exported for existing callers and tests. */
export { isoWeekKey };

/** FNV-1a: a stable, non-secret ordering hash. The rotation is public and repeatable by design. */
function stableHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Pick `n` ids ordered by a hash of (period, seed, id). Same inputs always give the same answer. */
export function rotate(ids: readonly string[], period: string, seed: number, n: number): string[] {
  return [...ids]
    .map((id) => ({ id, h: stableHash(`${period}:${seed}:${id}`) }))
    .sort((a, b) => a.h - b.h || (a.id < b.id ? -1 : 1))
    .slice(0, n)
    .map((x) => x.id);
}

/**
 * Weighted, deterministic pick of n ids (Efraimidis–Spirakis keys from a stable hash): the same period and seed always
 * give the same picks, a higher weight makes an item likelier to appear, and nothing is random at request time.
 */
export function rotateWeighted(
  entries: readonly { id: string; weight: number }[],
  period: string,
  seed: number,
  n: number,
): string[] {
  return [...entries]
    .map((e) => {
      const u = (stableHash(`${period}:${seed}:${e.id}`) + 1) / 4_294_967_297;
      return { id: e.id, k: Math.log(u) / Math.max(1, e.weight) };
    })
    .sort((a, b) => b.k - a.k || (a.id < b.id ? -1 : 1))
    .slice(0, n)
    .map((x) => x.id);
}

/**
 * A shelf of n items with something for every slot: the weighted order decides, but no type takes more than a quarter
 * of the shelf while another type still has items. (Most of the catalog is avatars, frames and name plates; without
 * this a day could be avatars only.)
 */
export function shelf(
  entries: readonly { id: string; weight: number; type: string }[],
  period: string,
  seed: number,
  n: number,
): string[] {
  const typeOf = new Map(entries.map((e) => [e.id, e.type]));
  const order = rotateWeighted(entries, period, seed, entries.length);
  const most = Math.max(1, Math.ceil(n / 4));
  const used = new Map<string, number>();
  const picked: string[] = [];
  for (const id of order) {
    if (picked.length >= n) break;
    const type = typeOf.get(id)!;
    const count = used.get(type) ?? 0;
    if (count >= most) continue;
    used.set(type, count + 1);
    picked.push(id);
  }
  // too few types: the rest of the shelf follows the plain order
  for (const id of order) {
    if (picked.length >= n) break;
    if (!picked.includes(id)) picked.push(id);
  }
  return picked;
}

interface RotationRow {
  item_id: string;
  item_type: string;
  price: number;
  currency: 'coins' | 'gems';
  shop_section: string | null;
  rotation_weight: number | null;
}

/**
 * The shelves of a Taipei day and ISO week, the same for every player (operations-ready §6): the picks never change
 * during the day, whatever anyone buys. When the release assigns shop sections (migration 0060), only ROTATION items
 * enter the shelves, by their weights; before that every sellable item of an eligible type does, evenly.
 */
async function rotationPicks(sql: AnySql, cfg: GameConfig, releaseId: string, now: number) {
  const r = cfg.shop.rotation;
  const at = new Date(now);
  const rows = await sql<RotationRow[]>`
    SELECT i.item_id, i.item_type, i.price, i.currency,
      to_jsonb(i) ->> 'shop_section' AS shop_section, (to_jsonb(i) ->> 'rotation_weight')::int AS rotation_weight
    FROM content.release_shop_items i
    WHERE i.release_id = ${releaseId} AND NOT i.is_default AND i.price IS NOT NULL
      AND i.item_type = ANY(${r.eligibleTypes}::text[]) AND i.item_type <> 'title'
      AND (i.available_from IS NULL OR i.available_from <= ${at})
      AND (i.available_to IS NULL OR i.available_to > ${at})
    ORDER BY i.item_id`;
  const sectioned = rows.some((x) => x.shop_section !== null);
  const pool = (sectioned ? rows.filter((x) => x.shop_section === 'ROTATION') : rows).map((x) => ({
    id: x.item_id,
    type: x.item_type,
    weight: x.rotation_weight ?? 10,
  }));
  const day = dayKey(now, cfg.global.rewardTimezone);
  const week = isoWeekKey(day);
  const featured = r.sections.featured ? shelf(pool, `F:${week}`, r.seed, r.featuredSlots) : [];
  const weekly = r.sections.weekly
    ? shelf(
        pool.filter((e) => !featured.includes(e.id)),
        `W:${week}`,
        r.seed,
        r.weeklySlots,
      )
    : [];
  const daily = r.sections.daily
    ? shelf(
        pool.filter((e) => !featured.includes(e.id) && !weekly.includes(e.id)),
        `D:${day}`,
        r.seed,
        r.dailySlots,
      )
    : [];
  // a real daily discount: the first dailyDiscountSlots daily picks (bundles keep their own pricing) cost
  // dailyDiscountPct less all day, at quote and at purchase; nothing is shown as discounted that is not
  const discounts: Record<string, { pct: number; price: number; originalPrice: number; currency: string }> = {};
  if (r.dailyDiscountPct > 0 && r.dailyDiscountSlots > 0)
    for (const id of daily
      .filter((id) => rows.find((x) => x.item_id === id)?.item_type !== 'bundle')
      .slice(0, r.dailyDiscountSlots)) {
      const row = rows.find((x) => x.item_id === id)!;
      discounts[id] = {
        pct: r.dailyDiscountPct,
        price: discountedPrice(row.price, r.dailyDiscountPct),
        originalPrice: row.price,
        currency: row.currency,
      };
    }
  return { day, week, featured, weekly, daily, discounts };
}

export const discountedPrice = (price: number, pct: number) => Math.max(1, Math.round((price * (100 - pct)) / 100));

/** Today's discount on one item, recomputed on the server at quote and purchase (0 when none). */
export async function dailyDiscountPct(
  sql: AnySql,
  cfg: GameConfig,
  releaseId: string,
  itemId: string,
  now: number,
): Promise<number> {
  if (!cfg.flags.shopRotation || cfg.shop.rotation.dailyDiscountPct <= 0) return 0;
  return (await rotationPicks(sql, cfg, releaseId, now)).discounts[itemId]?.pct ?? 0;
}

/**
 * Today's and this week's featured shelves. Only items the catalog already sells right now are eligible. Owned items
 * stay on the shelf marked owned (已擁有) and cannot be bought again. The ends are the real period boundaries (next
 * Taipei midnight, next Monday), never a made-up countdown.
 */
export async function shopRotation(sql: Sql, cfg: GameConfig, releaseId: string, userId: string, now: number) {
  const r = cfg.shop.rotation;
  if (!cfg.flags.shopRotation) return { enabled: false as const };
  const picks = await rotationPicks(sql, cfg, releaseId, now);
  const shown = [...picks.featured, ...picks.weekly, ...picks.daily];
  const items = await listRotationCards(sql, releaseId, userId, now, shown);
  return {
    enabled: true as const,
    ...picks,
    items,
    owned: items.filter((item) => item.owned).map((item) => item.itemId),
    showAll: r.sections.all,
    dailyEndsAt: nextTaipeiMidnight(now, cfg.global.rewardTimezone),
    weeklyEndsAt: nextMonday(now, cfg.global.rewardTimezone),
  };
}

function nextTaipeiMidnight(now: number, timeZone: string): string {
  return new Date(nextLocalMidnight(now, timeZone)).toISOString();
}

function nextMonday(now: number, timeZone: string): string {
  return new Date(nextLocalMonday(now, timeZone)).toISOString();
}

// ------------------------------------------------------------------ ranked progression

const TIER_ORDER = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND', 'MASTER', 'GRANDMASTER'] as const;

/**
 * V7 §15: where a rating sits inside its tier and how far the next tier is. Display only: it reads the configured tier
 * thresholds and the stored rating; the rating formula, the fairness threshold and settlement are untouched.
 * LEGEND is decided by the leaderboard, so it never appears as a "next tier" target here.
 */
export function rankedProgress(cfg: GameConfig, rating: number) {
  const t = cfg.tiers.thresholds;
  let idx = 0;
  t.forEach((floor, i) => {
    if (rating >= floor) idx = i + 1;
  });
  const floor = idx === 0 ? null : t[idx - 1]!;
  const next = idx < t.length ? t[idx]! : null;
  const start = floor ?? Math.min(rating, cfg.rating.floor);
  return {
    tier: TIER_ORDER[idx]!,
    nextTier: next === null ? null : TIER_ORDER[idx + 1]!,
    pointsToNext: next === null ? null : Math.max(0, next - rating),
    progressPct:
      next === null ? 100 : Math.max(0, Math.min(100, Math.round(((rating - start) / (next - start)) * 100))),
  };
}
