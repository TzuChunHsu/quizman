// Experimental, local-only reference query. It requires the index installed by question-bank.ts.
// Production planning does not import this module.
import type { AnySql } from '@ka/db';
import type { Candidate, Difficulty, Rng } from '@ka/game-engine';
import type { PoolFilter } from '../src/services/plans';

type Stratum = { category: string; difficulty: Difficulty; anchor: string };

export function samplingAnchor(rng: Rng): string {
  return Array.from({ length: 4 }, () => rng.nextUint32().toString(16).padStart(8, '0')).join('');
}

export async function indexedCandidates(
  sql: AnySql,
  f: PoolFilter,
  strata: Stratum[],
  perStratum: number,
  exclusions: { questions: string[]; families: string[] },
): Promise<Candidate[]> {
  const at = new Date(f.at ?? Date.now());
  const eligible = sql`
    rv.release_id = ${f.releaseId} AND rv.answer_mode = ${f.answerMode}
    AND rv.locale = ${f.locale} AND rv.region = ${f.region}
    AND rv.difficulty = s.difficulty AND rv.category = s.category
    ${f.rankedOnly ? sql`AND rv.ranked_eligible` : sql``}
    ${
      f.topicIds
        ? sql`AND EXISTS (
      SELECT 1 FROM content.release_topic_variants tv
      WHERE tv.release_id = rv.release_id AND tv.variant_id = rv.variant_id
        AND tv.topic_id = ANY(${f.topicIds}::uuid[])
    )`
        : sql``
    }
    AND (rv.valid_from IS NULL OR rv.valid_from <= ${at})
    AND (rv.valid_to IS NULL OR rv.valid_to > ${at})
    ${
      f.verificationDays
        ? sql`AND rv.verified_at > ${at}::timestamptz - make_interval(
      days => CASE WHEN rv.volatile THEN ${f.verificationDays.volatile}::int ELSE ${f.verificationDays.stable}::int END
    )`
        : sql``
    }
    AND NOT EXISTS (SELECT 1 FROM content.revoked_questions rq WHERE rq.question_id = rv.question_id)
    AND rv.question_id <> ALL(${exclusions.questions}::uuid[])
    AND rv.fact_family_id <> ALL(${exclusions.families}::uuid[])
  `;
  return sql<Candidate[]>`
    SELECT p.question_id AS "questionId", p.variant_id AS "variantId", p.fact_family_id AS "factFamilyId",
      s.difficulty, s.category
    FROM jsonb_to_recordset(${sql.json(strata)}::jsonb) AS s(category text, difficulty text, anchor text)
    CROSS JOIN LATERAL (
      WITH forward AS MATERIALIZED (
        SELECT rv.question_id, rv.variant_id, rv.fact_family_id
        FROM content.release_variants rv
        WHERE ${eligible} AND md5(rv.fact_family_id::text) COLLATE "C" >= s.anchor
        ORDER BY md5(rv.fact_family_id::text) COLLATE "C", rv.variant_id
        LIMIT ${perStratum}
      )
      SELECT * FROM forward
      UNION ALL
      (SELECT rv.question_id, rv.variant_id, rv.fact_family_id
       FROM content.release_variants rv
       WHERE ${eligible} AND md5(rv.fact_family_id::text) COLLATE "C" < s.anchor
       ORDER BY md5(rv.fact_family_id::text) COLLATE "C", rv.variant_id
       LIMIT (SELECT ${perStratum}::int - count(*) FROM forward))
    ) p`;
}
