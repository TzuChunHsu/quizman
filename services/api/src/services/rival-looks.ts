import type { AnySql } from '@ka/db';
import { randomInt, type AnswerMode, type Rng } from '@ka/game-engine';
import { cleanLooks, type PlayerLooks } from '@ka/shared';
import { loadActiveConfig } from './config-provider';
import { rotationPicks } from './experience';

/** Sample display-only IDs from the same shelves a linked player can browse at handoff. */
export async function rivalLooks(sql: AnySql, releaseId: string, mode: AnswerMode, now: number, rng: Rng) {
  const { config, releaseId: current } = await loadActiveConfig(sql, now);
  const flags = config.flags;
  if (current !== releaseId || !flags.purchases || !flags.opponentCosmetics || !flags.cosmeticAssets) return;
  const rotation = flags.shopRotation ? await rotationPicks(sql, config, releaseId, now) : null;
  const shown = rotation ? [...rotation.featured, ...rotation.weekly, ...rotation.daily] : [];
  const slots = [
    'avatar',
    'frame',
    'nameplate',
    'victory_animation',
    'answer_effect',
    ...(mode === 'MULTIPLE_CHOICE' ? (['tug_pet', 'emote_pack'] as const) : []),
  ] as const;
  const at = new Date(now);
  const rows = await sql<{ item_type: (typeof slots)[number]; item_id: string }[]>`
    SELECT i.item_type, i.item_id
    FROM content.release_shop_items i
    JOIN content.active_release a USING(release_id)
    WHERE i.release_id = ${releaseId} AND i.item_type = ANY(${[...slots]}::text[])
      AND NOT i.is_default AND NOT i.unlock_only AND i.price > 0 AND i.currency IN ('coins','gems')
      AND (i.available_from IS NULL OR i.available_from <= ${at})
      AND (i.available_to IS NULL OR i.available_to > ${at})
      AND (${!rotation} OR i.shop_section IS DISTINCT FROM 'ROTATION' OR i.item_id = ANY(${shown}::text[]))
      AND (i.asset_version_id IS NOT NULL OR i.item_type = 'tug_pet')
      AND NOT EXISTS (SELECT 1 FROM content.cosmetic_revoked_now r WHERE r.asset_version_id=i.asset_version_id)`;
  const looks: PlayerLooks = {};
  for (const slot of slots) {
    const pool = rows.filter((row) => row.item_type === slot);
    if (pool.length) looks[slot] = pool[randomInt(rng, pool.length)]!.item_id;
  }
  return cleanLooks(looks);
}
