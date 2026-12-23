/**
 * Ranked 極限攻防 topic pick (Owner, 2026-12-18; ADR 0037). The topics a player may pick are the release's visible
 * topics tagged `duel` that offer typed answers. Each player picks one; leg 1 plays one player's pick, leg 2 the
 * other's, and a deciding leg a topic the server draws. A missing or unknown pick is drawn by the server too, so a
 * player who does not answer the picker still gets a fair match. Picks only choose a topic: the questions, their
 * order and every rule stay server-side.
 */
import type { AnySql } from '@ka/db';
import { randomInt, shuffled, type Rng } from '@ka/game-engine';
import { ApiError, type GameConfig } from '@ka/shared';
import { membershipRelease } from './bank-membership';

/** Smallest plan a 極限攻防 match (or one topic leg) falls back to when the pool cannot fill the planned size. */
export const DUEL_MIN_PLAN = 20;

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

/** Topics shown on one picker: two short columns that fit a small phone without scrolling. */
export const DUEL_PICK_OPTIONS = 8;

/** The topics one match offers: a random handful of the ready ones, in their usual order. */
export function duelPickOptions(ready: DuelTopicOption[], rng: Rng): DuelTopicOption[] {
  if (ready.length <= DUEL_PICK_OPTIONS) return ready;
  const drawn = new Set(shuffled(rng, ready).slice(0, DUEL_PICK_OPTIONS));
  return ready.filter((t) => drawn.has(t));
}

/** Fact families a topic needs before it is offered: one leg's smallest plan. */
export const duelTopicMinFamilies = (cfg: GameConfig) => Math.min(DUEL_MIN_PLAN, cfg.quizDuel.topicLegQuestions);

/**
 * The topics a ranked player may pick: visible topics tagged `duel` that offer typed answers AND hold enough servable
 * ranked questions for one leg right now (typed, ranked-eligible, within their validity window, recently verified,
 * not revoked). A topic short of questions is left off the picker, so a pick can never end the match before it starts.
 */
export async function duelTopicOptions(
  sql: AnySql,
  cfg: GameConfig,
  releaseId: string,
  now: number,
): Promise<DuelTopicOption[]> {
  const at = new Date(now);
  const days = cfg.pool.verificationDays;
  return sql<DuelTopicOption[]>`
    SELECT t.topic_id AS "topicId", t.slug, t.name
    FROM content.release_topics t
    WHERE t.release_id = ${releaseId}
      AND ${DUEL_TOPIC_TAG} = ANY(t.tags)
      AND 'TEXT_ENTRY' = ANY(t.answer_modes)
      AND (t.visible_from IS NULL OR t.visible_from <= ${at}) AND (t.visible_to IS NULL OR t.visible_to > ${at})
      AND (
        SELECT count(DISTINCT rv.fact_family_id)
        FROM content.release_variants rv
        JOIN content.release_topic_variants tv
          ON tv.release_id = rv.release_id AND tv.variant_id = rv.variant_id AND tv.topic_id = t.topic_id
        WHERE rv.release_id = ${membershipRelease(sql, releaseId)}
          AND rv.answer_mode = 'TEXT_ENTRY' AND rv.ranked_eligible
          AND rv.locale = ${cfg.global.locales[0]!} AND rv.region = ${cfg.global.regions[0]!}
          AND (rv.valid_from IS NULL OR rv.valid_from <= ${at})
          AND (rv.valid_to IS NULL OR rv.valid_to > ${at})
          ${days ? sql`AND rv.verified_at > ${at}::timestamptz - make_interval(days => CASE WHEN rv.volatile THEN ${days.volatile}::int ELSE ${days.stable}::int END)` : sql``}
          AND NOT EXISTS (SELECT 1 FROM content.revoked_questions rq WHERE rq.question_id = rv.question_id)
      ) >= ${duelTopicMinFamilies(cfg)}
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
