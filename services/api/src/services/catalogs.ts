/**
 * Release catalogs (migration 0060): the achievement definitions and the mission pool a release was published with.
 * Release content is immutable, so a catalog read once is kept for the life of the isolate. A release without a
 * catalog row (every release published before the operations-ready CMS collections, or a database before 0060) uses
 * the built-in achievements and has no missions.
 */
import type { AnySql } from '@ka/db';
import { ACHIEVEMENTS, MissionCatalogZ, type AchievementDef, type MissionDef } from '@ka/shared';
import { operationsReadyAvailable } from './schema-caps';

const achievementCache = new Map<string, readonly AchievementDef[]>();
const missionCache = new Map<string, readonly MissionDef[]>();

async function readCatalog(sql: AnySql, releaseId: string, kind: 'ACHIEVEMENTS' | 'MISSIONS') {
  if (!(await operationsReadyAvailable(sql))) return null;
  const [row] = await sql<{ payload: unknown }[]>`
    SELECT payload FROM content.release_catalogs WHERE release_id = ${releaseId} AND kind = ${kind}`;
  return row ? row.payload : null;
}

/** The achievements in force: the active release's catalog, else the built-in one. */
export async function achievementCatalog(sql: AnySql, releaseId: string | null): Promise<readonly AchievementDef[]> {
  if (!releaseId) return ACHIEVEMENTS;
  const hit = achievementCache.get(releaseId);
  if (hit) return hit;
  const payload = await readCatalog(sql, releaseId, 'ACHIEVEMENTS');
  // the payload was validated (catalogProblems) when the release was ingested
  const defs = Array.isArray(payload) && payload.length ? (payload as AchievementDef[]) : ACHIEVEMENTS;
  achievementCache.set(releaseId, defs);
  return defs;
}

/** The mission pool of a release ([] = no missions). */
export async function missionPool(sql: AnySql, releaseId: string | null): Promise<readonly MissionDef[]> {
  if (!releaseId) return [];
  const hit = missionCache.get(releaseId);
  if (hit) return hit;
  const payload = await readCatalog(sql, releaseId, 'MISSIONS');
  const parsed = payload ? MissionCatalogZ.safeParse(payload) : null;
  const pool = parsed?.success ? parsed.data : [];
  missionCache.set(releaseId, pool);
  return pool;
}

/** Tests that rebuild the database reset the caches. */
export function resetCatalogCache(): void {
  achievementCache.clear();
  missionCache.clear();
}
