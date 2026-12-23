import type { AnySql } from '@ka/db';
import type { AnswerMode } from '@ka/game-engine';
import type { GameConfig } from '@ka/shared';
import { membershipRelease } from './bank-membership';
import { DUEL_MIN_PLAN, duelPromptTypes, duelTopicOptions } from './duel-topics';

export { DUEL_MIN_PLAN };

interface PoolCount {
  category: string | null;
  difficulty: string | null;
  families: number;
  questions: number;
}

/** Recheck the immutable release's currently servable slice without sending candidate IDs to the Worker. */
export async function rankedLiveReady(sql: AnySql, cfg: GameConfig, releaseId: string, mode: AnswerMode, now: number) {
  const at = new Date(now);
  const days = cfg.pool.verificationDays;
  // 極限攻防 replaces typed ranked: its plan shrinks to DUEL_MIN_PLAN questions at worst, with its own difficulty mix
  const duel = mode === 'TEXT_ENTRY' && cfg.flags.quizDuel;
  const promptTypes = duel ? duelPromptTypes(cfg) : undefined;
  // a topic-pick duel plays picked topics, not the ranked category mix
  const topicPick = duel && cfg.quizDuel.rankedTopicPick;
  const rows = await sql<PoolCount[]>`
    SELECT rv.category, rv.difficulty, count(DISTINCT rv.fact_family_id)::int AS families,
      CASE WHEN GROUPING(rv.category, rv.difficulty) = 3 THEN count(DISTINCT rv.question_id)::int ELSE 0 END AS questions
    FROM content.release_variants rv
    WHERE rv.release_id = ${membershipRelease(sql, releaseId)} AND rv.answer_mode = ${mode}
      AND rv.locale = ${cfg.global.locales[0]!} AND rv.region = ${cfg.global.regions[0]!}
      AND rv.ranked_eligible
      ${topicPick ? sql`` : sql`AND rv.category = ANY(${Object.keys(cfg.ranked.categoryWeights)}::text[])`}
      ${promptTypes ? sql`AND rv.prompt_type = ANY(${promptTypes}::text[])` : sql``}
      AND (rv.valid_from IS NULL OR rv.valid_from <= ${at})
      AND (rv.valid_to IS NULL OR rv.valid_to > ${at})
      ${days ? sql`AND rv.verified_at > ${at}::timestamptz - make_interval(days => CASE WHEN rv.volatile THEN ${days.volatile}::int ELSE ${days.stable}::int END)` : sql``}
      AND NOT EXISTS (SELECT 1 FROM content.revoked_questions rq WHERE rq.question_id = rv.question_id)
    GROUP BY GROUPING SETS ((), (rv.category), (rv.difficulty))`;
  const count = duel
    ? Math.min(DUEL_MIN_PLAN, cfg.quizDuel.planQuestions)
    : (mode === 'MULTIPLE_CHOICE' ? cfg.pvp.mc : cfg.pvp.text).questionCount;
  const total = rows.find((row) => row.category === null && row.difficulty === null);
  if (!total || total.questions < cfg.ranked.minUniquePerMode || total.families < count) return false;
  for (const key of topicPick ? (['difficulty'] as const) : (['category', 'difficulty'] as const)) {
    const weights =
      key === 'category'
        ? cfg.ranked.categoryWeights
        : duel
          ? cfg.quizDuel.difficultyWeights
          : cfg.ranked.difficultyWeights;
    const weightTotal = Object.values(weights).reduce((sum, w) => sum + w, 0);
    const byKey = new Map(rows.map((row) => [row[key], row.families]));
    for (const [value, weight] of Object.entries(weights)) {
      if (weight > 0 && (byKey.get(value) ?? 0) < Math.ceil((count * weight) / weightTotal)) return false;
    }
  }
  // a topic-pick duel needs a topic players can pick: no ready topic would end every match right after the pick
  if (topicPick && (await duelTopicOptions(sql, cfg, releaseId, now)).length === 0) return false;
  return true;
}
