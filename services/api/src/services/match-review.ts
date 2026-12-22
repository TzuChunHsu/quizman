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
