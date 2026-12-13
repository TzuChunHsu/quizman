// Local benchmark catalog. Each stratum contains exactly one variant per family for the tested answer mode.
import type { AnySql } from '@ka/db';
import { randomInt, type Candidate, type Difficulty, type Rng } from '@ka/game-engine';
import type { PoolFilter } from '../src/services/plans';

interface Stratum {
  difficulty: Difficulty;
  category: string;
  population: number;
}

export async function installOrdinalCatalog(admin: AnySql) {
  await admin`
    CREATE TABLE content.bench_ordinals (
      release_id text NOT NULL,
      answer_mode text NOT NULL,
      locale text NOT NULL,
      region text NOT NULL,
      difficulty text NOT NULL,
      category text NOT NULL,
      ordinal int NOT NULL,
      variant_id uuid NOT NULL,
      PRIMARY KEY (release_id, answer_mode, locale, region, difficulty, category, ordinal)
    )`;
  await admin`GRANT SELECT ON content.bench_ordinals TO ka_api`;
}

export async function rebuildOrdinalCatalog(admin: AnySql) {
  await admin`TRUNCATE content.bench_ordinals`;
  await admin`
    INSERT INTO content.bench_ordinals
    SELECT release_id, answer_mode, locale, region, difficulty, category,
           (row_number() OVER (
             PARTITION BY release_id, answer_mode, locale, region, difficulty, category ORDER BY variant_id
           ) - 1)::int, variant_id
    FROM content.release_variants`;
  await admin`ANALYZE content.bench_ordinals`;
  const [stats] = await admin`
    SELECT pg_total_relation_size('content.bench_ordinals') AS ordinal_catalog_bytes,
      pg_relation_size('content.bench_ordinals_pkey') AS ordinal_index_bytes`;
  return stats;
}

export async function ordinalStrata(sql: AnySql, f: PoolFilter): Promise<Stratum[]> {
  return sql<Stratum[]>`
    SELECT difficulty, category, count(*)::int AS population
    FROM content.bench_ordinals
    WHERE release_id = ${f.releaseId} AND answer_mode = ${f.answerMode} AND locale = ${f.locale} AND region = ${f.region}
      ${f.categories ? sql`AND category = ANY(${f.categories}::text[])` : sql``}
    GROUP BY difficulty, category
    ORDER BY difficulty, category`;
}

/** Lazy Fisher–Yates permutation. Extending a draw keeps the initial sample exactly and uses O(draws) space. */
function ordinalDraws(population: number, rng: Rng) {
  const moved = new Map<number, number>();
  let remaining = population;
  return () => {
    const slot = randomInt(rng, remaining);
    const selected = moved.get(slot) ?? slot;
    const tail = --remaining;
    if (slot !== tail) moved.set(slot, moved.get(tail) ?? tail);
    moved.delete(tail);
    return selected;
  };
}

export async function ordinalCandidates(
  sql: AnySql,
  f: PoolFilter,
  strata: Stratum[],
  request: {
    categoryQuota: Record<string, number>;
    difficultyQuota: Record<Difficulty, number>;
    recentFamilies: string[];
    rng: Rng;
  },
) {
  const at = new Date(f.at ?? Date.now());
  const known = strata.map((s) => ({
    ...s,
    need: Math.min(request.categoryQuota[s.category] ?? 0, request.difficultyQuota[s.difficulty]),
    read: 0,
    fresh: 0,
    next: ordinalDraws(s.population, request.rng),
  }));
  const candidates: Candidate[] = [];
  let rounds = 0;
  let draws = 0;
  for (const limit of [8, 16, 32]) {
    const pending = known.filter((s) => s.fresh < s.need && s.read < s.population);
    if (!pending.length) break;
    const byCell = new Map(pending.map((s) => [`${s.difficulty}:${s.category}`, s]));
    const slots = pending.flatMap((s) => {
      const size = Math.min(s.population, limit) - s.read;
      s.read += size;
      return Array.from({ length: size }, () => ({ d: s.difficulty, c: s.category, i: s.next() }));
    });
    rounds++;
    draws += slots.length;
    const eligible = await sql<Candidate[]>`
      SELECT rv.question_id AS "questionId", rv.variant_id AS "variantId", rv.fact_family_id AS "factFamilyId",
        rv.difficulty, rv.category
      FROM jsonb_to_recordset(${sql.json(slots)}::jsonb) AS s(d text, c text, i int)
      JOIN content.bench_ordinals a
        ON a.release_id = ${f.releaseId} AND a.answer_mode = ${f.answerMode} AND a.locale = ${f.locale}
        AND a.region = ${f.region} AND a.difficulty = s.d AND a.category = s.c AND a.ordinal = s.i
      JOIN content.release_variants rv ON rv.release_id = a.release_id AND rv.variant_id = a.variant_id
      ${f.rankedOnly ? sql`WHERE rv.ranked_eligible` : sql`WHERE true`}
        AND (rv.valid_from IS NULL OR rv.valid_from <= ${at})
        AND (rv.valid_to IS NULL OR rv.valid_to > ${at})
        ${
          f.verificationDays
            ? sql`AND rv.verified_at > ${at}::timestamptz - make_interval(
          days => CASE WHEN rv.volatile THEN ${f.verificationDays.volatile}::int ELSE ${f.verificationDays.stable}::int END)`
            : sql``
        }
        AND rv.fact_family_id <> ALL(${request.recentFamilies}::uuid[])
        AND NOT EXISTS (SELECT 1 FROM content.revoked_questions r WHERE r.question_id = rv.question_id)`;
    for (const c of eligible) byCell.get(`${c.difficulty}:${c.category}`)!.fresh++;
    candidates.push(...eligible);
  }
  return {
    candidates,
    rounds,
    draws,
    exactCapacity: known.every((s) => s.fresh >= s.need || s.read === s.population),
  };
}
