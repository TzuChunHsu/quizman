/**
 * Ranked 極限攻防 topic pick (Owner, 2026-12-18; ADR 0037). The topics a player may pick are the release's visible
 * topics tagged `duel` that offer typed answers. Each player picks one; leg 1 plays one player's pick, leg 2 the
 * other's, and a deciding leg a topic the server draws. A missing or unknown pick is drawn by the server too, so a
 * player who does not answer the picker still gets a fair match. Picks only choose a topic: the questions, their
 * order and every rule stay server-side.
 */
import type { AnySql } from '@ka/db';
import { randomInt, shuffled, type Rng } from '@ka/game-engine';
import { ApiError } from '@ka/shared';

/** The topic tag that puts a topic on the 極限攻防 picker (set on ka_topics in the CMS). */
export const DUEL_TOPIC_TAG = 'duel';

export interface DuelTopicOption {
  topicId: string;
  slug: string;
  name: string;
}

export interface DuelLeg {
  topicId: string;
  name: string;
  /** whose pick this leg plays; null for the topic the server drew for a deciding leg */
  ownerUserId: string | null;
}

export async function duelTopicOptions(sql: AnySql, releaseId: string, now: number): Promise<DuelTopicOption[]> {
  const at = new Date(now);
  return sql<DuelTopicOption[]>`
    SELECT t.topic_id AS "topicId", t.slug, t.name
    FROM content.release_topics t
    WHERE t.release_id = ${releaseId}
      AND ${DUEL_TOPIC_TAG} = ANY(t.tags)
      AND 'TEXT_ENTRY' = ANY(t.answer_modes)
      AND (t.visible_from IS NULL OR t.visible_from <= ${at}) AND (t.visible_to IS NULL OR t.visible_to > ${at})
    ORDER BY t.sort, t.name`;
}

/**
 * Turns the two players' picks into the legs of the match. The player whose pick opens the match is drawn at random,
 * so neither player decides who plays their own topic first.
 */
export function duelLegs(
  options: DuelTopicOption[],
  userIds: string[],
  picks: Record<string, string | null>,
  legs: number,
  rng: Rng,
): DuelLeg[] {
  if (userIds.length !== 2) throw new ApiError('VALIDATION_FAILED', 'a topic pick needs exactly two players');
  if (!options.length) throw new ApiError('POOL_UNAVAILABLE', 'no 極限攻防 topics are published');
  const byId = new Map(options.map((o) => [o.topicId, o]));
  const draw = (avoid: Set<string>) => {
    const free = options.filter((o) => !avoid.has(o.topicId));
    const from = free.length ? free : options;
    return from[randomInt(rng, from.length)]!;
  };
  const owners = shuffled(rng, userIds);
  const chosen: DuelTopicOption[] = [];
  for (const u of owners) {
    const pick = picks[u];
    chosen.push(pick && byId.has(pick) ? byId.get(pick)! : draw(new Set(chosen.map((c) => c.topicId))));
  }
  const out: DuelLeg[] = owners.map((u, i) => ({ topicId: chosen[i]!.topicId, name: chosen[i]!.name, ownerUserId: u }));
  if (legs >= 3) {
    const decider = draw(new Set(chosen.map((c) => c.topicId)));
    out.push({ topicId: decider.topicId, name: decider.name, ownerUserId: null });
  }
  return out.slice(0, Math.max(1, legs));
}
