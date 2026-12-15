import type { AnySql } from '@ka/db';
import { randomInt, type Rng } from '@ka/game-engine';
import { membershipRelease } from './bank-membership';
import type { PoolFilter } from './plans';

interface OrdinalCell {
  difficulty: string;
  category: string;
  population: number;
}

export interface OrdinalSlot {
  difficulty: string;
  category: string;
  ordinal: number;
}

export const MAX_ORDINAL_SLOTS = 2_048;

/** Lazy Fisher–Yates: uniform positions without replacement, no allocation proportional to population. */
export function drawOrdinalSlots(cells: OrdinalCell[], perCell: number, rng: Rng): OrdinalSlot[] | null {
  if (cells.some((c) => !Number.isSafeInteger(c.population) || c.population <= 0)) return null;
  if (cells.reduce((n, c) => n + Math.min(perCell, c.population), 0) > MAX_ORDINAL_SLOTS) return null;
  return cells.flatMap(({ difficulty, category, population }) => {
    const moves = new Map<number, number>();
    const limit = Math.min(perCell, population);
    const slots: OrdinalSlot[] = [];
    for (let remaining = population; slots.length < limit; remaining--) {
      const slot = randomInt(rng, remaining);
      const tail = remaining - 1;
      slots.push({ difficulty, category, ordinal: moves.get(slot) ?? slot });
      if (slot !== tail) moves.set(slot, moves.get(tail) ?? tail);
      moves.delete(tail);
    }
    return slots;
  });
}

/** Null is the pre-migration/unbuilt case; an empty draw skips directly to the exact fallback. */
export async function indexedOrdinalSlots(sql: AnySql, f: PoolFilter, perCell: number, rng: Rng) {
  const [schema] = await sql<{ available: boolean }[]>`
    SELECT to_regclass('content.selection_ordinal_cells') IS NOT NULL AS available
  `;
  if (!schema?.available) return null;
  const cells = await sql<OrdinalCell[]>`
    SELECT difficulty, category, population FROM content.selection_ordinal_cells
    WHERE release_id = ${membershipRelease(sql, f.releaseId)} AND answer_mode = ${f.answerMode}
      AND locale = ${f.locale} AND region = ${f.region}
      ${f.difficulty ? sql`AND difficulty = ${f.difficulty}` : sql``}
      ${f.categories ? sql`AND category = ANY(${f.categories}::text[])` : sql``}
    ORDER BY difficulty, category
    LIMIT ${MAX_ORDINAL_SLOTS + 1}
  `;
  if (!cells.length) return null;
  return drawOrdinalSlots(cells, perCell, rng) ?? [];
}
