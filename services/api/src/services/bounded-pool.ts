import type { AnySql } from '@ka/db';
import {
  PoolUnavailableError,
  selectQuestions,
  type Candidate,
  type SelectionRequest,
  type SelectionResult,
} from '@ka/game-engine';
import { membershipRelease } from './bank-membership';
import { indexedOrdinalSlots } from './selection-ordinals';
import type { PoolFilter } from './plans';

type DrawRules = Omit<SelectionRequest, 'candidates'>;
type Familiarity = Pick<SelectionRequest, 'longTermSeenFamilies' | 'playerSeenCounts' | 'playerCount'>;
const MAX_RETURNED = 2_048;

export async function tryBoundedDraw(
  rules: DrawRules,
  sample: () => Promise<Candidate[] | null>,
  familiarity: (candidates: Candidate[]) => Promise<Familiarity>,
): Promise<SelectionResult | null> {
  const candidates = await sample();
  if (!candidates?.length) return null;
  const exposure = await familiarity(candidates);
  try {
    const result = selectQuestions({ ...rules, ...exposure, candidates });
    return result.unseenCount === rules.count && result.fallbackReason === null ? result : null;
  } catch (err) {
    if (err instanceof PoolUnavailableError) return null;
    throw err;
  }
}

/**
 * The built ordinal catalog bounds indexed lookups; the pre-migration path only bounds wire rows.
 * Both sample fact families uniformly
 * within each canonical quota cell, choosing the cell using the same smallest-variant ordering as v1.
 * SQL excludes recent families as a unit, including exposures recorded against a sibling question ID.
 * A result that cannot fill every quota with unseen picks must fall back to the exact v1 path.
 */
export async function sampleBoundedPool(sql: AnySql, f: PoolFilter, rules: DrawRules): Promise<Candidate[] | null> {
  const atMs = f.at ?? Date.now();
  const at = new Date(atMs);
  const salt = [rules.rng.nextUint32(), rules.rng.nextUint32(), rules.rng.nextUint32(), rules.rng.nextUint32()].join(
    ':',
  );
  const perCell = Math.min(256, Math.max(32, rules.count * 4));
  // the ordinal catalog has no prompt type: a prompt-type filter draws from the variants directly
  const slots = f.promptTypes ? null : await indexedOrdinalSlots(sql, f, perCell, rules.rng);
  if (slots?.length === 0) return null;
  const recent = [...(rules.recentExposure?.keys() ?? [])];
  const excludedQuestions = [...(rules.excludeQuestionIds ?? [])];
  const excludedFamilies = [...(rules.excludeFamilies ?? [])];
  const rows = await sql<Candidate[]>`
    WITH ${
      slots
        ? sql`drawn AS MATERIALIZED (
          SELECT o.fact_family_id, o.difficulty, o.category
          FROM jsonb_to_recordset(${sql.json(slots as never)}::jsonb)
            AS s(difficulty text, category text, ordinal int)
          CROSS JOIN LATERAL (
            SELECT fact_family_id, difficulty, category FROM content.selection_ordinals o
            WHERE o.release_id = ${membershipRelease(sql, f.releaseId)}
              AND o.answer_mode = ${f.answerMode} AND o.locale = ${f.locale} AND o.region = ${f.region}
              AND o.difficulty = s.difficulty AND o.category = s.category AND o.ordinal = s.ordinal
            OFFSET 0
          ) o
        ), indexed_variants AS MATERIALIZED (
          SELECT v.variant_id FROM (SELECT DISTINCT fact_family_id FROM drawn) d
          CROSS JOIN LATERAL (
            SELECT unnest(variant_ids) AS variant_id FROM content.selection_ordinal_families a
            WHERE a.release_id = ${membershipRelease(sql, f.releaseId)}
              AND a.answer_mode = ${f.answerMode} AND a.locale = ${f.locale} AND a.region = ${f.region}
              AND a.fact_family_id = d.fact_family_id
            OFFSET 0
          ) v
        ),`
        : sql``
    } eligible AS (
      SELECT rv.question_id, rv.variant_id, rv.fact_family_id, rv.category, rv.difficulty,
        first_value(rv.category) OVER family AS family_category,
        first_value(rv.difficulty) OVER family AS family_difficulty,
        bool_or(rv.question_id = ANY(${recent}::uuid[]) OR rv.fact_family_id = ANY(${recent}::uuid[]))
          OVER (PARTITION BY rv.fact_family_id) AS recent
      FROM ${
        slots
          ? sql`indexed_variants i
            CROSS JOIN LATERAL (
              SELECT * FROM content.release_variants v
              WHERE v.release_id = ${membershipRelease(sql, f.releaseId)} AND v.variant_id = i.variant_id
              OFFSET 0
            ) rv`
          : sql`content.release_variants rv`
      }
      WHERE rv.release_id = ${membershipRelease(sql, f.releaseId)}
        AND rv.answer_mode = ${f.answerMode} AND rv.locale = ${f.locale} AND rv.region = ${f.region}
        ${f.difficulty ? sql`AND rv.difficulty = ${f.difficulty}` : sql``}
        ${f.rankedOnly ? sql`AND rv.ranked_eligible` : sql``}
        ${f.categories ? sql`AND rv.category = ANY(${f.categories}::text[])` : sql``}
        ${f.promptTypes ? sql`AND rv.prompt_type = ANY(${f.promptTypes}::text[])` : sql``}
        ${
          f.topicIds
            ? sql`AND EXISTS (SELECT 1 FROM content.release_topic_variants tv WHERE tv.release_id = rv.release_id
          AND tv.variant_id = rv.variant_id AND tv.topic_id = ANY(${f.topicIds}::uuid[]))`
            : sql``
        }
        AND (rv.valid_from IS NULL OR rv.valid_from < ${at}::timestamptz + interval '1 millisecond')
        AND (rv.valid_to IS NULL OR rv.valid_to >= ${at}::timestamptz + interval '1 millisecond')
        ${
          f.verificationDays
            ? sql`AND rv.verified_at >= to_timestamp((
          ${atMs}::bigint - (CASE WHEN rv.volatile THEN ${f.verificationDays.volatile}::bigint
                             ELSE ${f.verificationDays.stable}::bigint END) * 86400000 + 1
        )::double precision / 1000)`
            : sql``
        }
        AND NOT EXISTS (SELECT 1 FROM content.revoked_questions q WHERE q.question_id = rv.question_id)
        AND rv.question_id <> ALL(${excludedQuestions}::uuid[])
        AND rv.fact_family_id <> ALL(${excludedFamilies}::uuid[])
      WINDOW family AS (PARTITION BY rv.fact_family_id ORDER BY rv.variant_id)
    ), family_variant AS (
      SELECT DISTINCT ON (fact_family_id) question_id, variant_id, fact_family_id, category, difficulty
      FROM eligible e WHERE NOT recent AND category = family_category AND difficulty = family_difficulty
        ${
          slots
            ? sql`AND EXISTS (SELECT 1 FROM drawn d WHERE d.fact_family_id = e.fact_family_id
              AND d.category = e.category AND d.difficulty = e.difficulty)`
            : sql``
        }
      ORDER BY fact_family_id, md5(${salt} || ':variant:' || variant_id::text), variant_id
    ), draw AS (
      SELECT *, row_number() OVER (
        PARTITION BY category, difficulty ORDER BY md5(${salt} || ':family:' || fact_family_id::text), fact_family_id
      ) AS slot
      FROM family_variant
    )
    SELECT question_id AS "questionId", variant_id AS "variantId", fact_family_id AS "factFamilyId", category, difficulty
    FROM draw WHERE slot <= ${perCell}
    ORDER BY variant_id LIMIT ${MAX_RETURNED + 1}
  `;
  return rows.length > MAX_RETURNED ? null : rows;
}
