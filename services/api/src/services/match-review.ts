import type { AnySql } from '@ka/db';
import { prefetchVariants, variantContent } from './variant-cache';
import { signedMediaUrl, type MediaSigner } from './content';

/**
 * 復盤 (Owner 2026-12-22): a match shows no explanation while it is played, so the review after it does. The opened
 * questions come from the exposures settlement wrote from the room's signed evidence, never from the client, so a
 * question the match ended before (極限攻防 plans more than it uses) is not revealed. Empty until the match settles.
 */
export async function matchReview(
  sql: AnySql,
  media: MediaSigner | null,
  userId: string,
  matchId: string,
  now: number,
) {
  const rows = await sql<{ question_index: number; question_id: string; variant_id: string; option_order: unknown }[]>`
    SELECT e.question_index, e.question_id, q.choice->>'variantId' AS variant_id, q.choice->'optionOrder' AS option_order
    FROM game.match_players p
    JOIN game.matches m ON m.match_id = p.match_id
    JOIN game.match_plans mp ON mp.match_id = p.match_id AND mp.plan->>'v' = '2'
    JOIN game.question_exposures e ON e.user_id = p.user_id AND e.context_id = p.match_id
    CROSS JOIN LATERAL jsonb_array_elements(mp.plan->'questions') WITH ORDINALITY AS q(choice, ordinal)
    WHERE p.match_id = ${matchId} AND p.user_id = ${userId} AND q.ordinal = e.question_index + 1
    ORDER BY e.question_index`;
  return reviewPages(sql, media, rows, now);
}

/**
 * The same review for a solo run (Owner 2026-12-23): play shows only right or wrong, the reasons come here. Only a run
 * that is over is explained; `mine` and `optionId` are what this player did, so reopening the app loses nothing.
 */
export async function soloReview(sql: AnySql, media: MediaSigner | null, userId: string, runId: string, now: number) {
  const rows = await sql<
    {
      question_index: number;
      question_id: string;
      variant_id: string;
      option_order: string[] | null;
      is_correct: boolean;
      option_id: string | null;
      private_text: string | null;
    }[]
  >`
    SELECT p.question_index, qv.question_id, p.variant_id, p.option_order, a.is_correct, a.option_id, a.private_text
    FROM game.solo_runs r
    JOIN game.solo_question_plan p ON p.run_id = r.run_id
    JOIN game.solo_answers a ON a.run_id = p.run_id AND a.question_index = p.question_index
    JOIN content.answer_variants v ON v.variant_id = p.variant_id
    JOIN content.question_versions qv ON qv.question_version_id = v.question_version_id
    WHERE r.run_id = ${runId} AND r.user_id = ${userId} AND r.state = 'FINISHED'
    ORDER BY p.question_index`;
  const pages = await reviewPages(sql, media, rows, now);
  return pages.map((page, i) => ({
    ...page,
    mine: rows[i]!.is_correct,
    optionId: rows[i]!.option_id,
    typed: rows[i]!.private_text,
  }));
}

async function reviewPages(
  sql: AnySql,
  media: MediaSigner | null,
  rows: readonly { question_index: number; question_id: string; variant_id: string; option_order: unknown }[],
  now: number,
) {
  await prefetchVariants(
    sql,
    rows.map((r) => r.variant_id),
  );
  return Promise.all(
    rows.map(async (r) => {
      const v = await variantContent(sql, r.variant_id);
      const right = v.options.find((o) => o.correct);
      const order = Array.isArray(r.option_order) ? (r.option_order as string[]) : [];
      return {
        questionIndex: r.question_index,
        questionId: r.question_id,
        promptText: v.promptText,
        categoryLabel: v.categoryLabel,
        media:
          v.media && media
            ? {
                url: await signedMediaUrl(media, v.media.objectKey, now),
                width: v.media.width,
                height: v.media.height,
                alt: v.media.alt ?? '',
              }
            : null,
        options: order.flatMap((id) => v.options.filter((o) => o.id === id).map((o) => ({ id: o.id, text: o.text }))),
        correctOptionId: right?.id ?? null,
        answer: v.canonical ?? right?.text ?? '',
        explanation: v.explanation,
        source: { text: v.sourceText, url: v.sourceUrl },
      };
    }),
  );
}
