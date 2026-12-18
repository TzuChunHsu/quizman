/**
 * Daily and weekly missions (operations-ready §3). The pool is published from the CMS (ka_missions → manifest
 * `missions` → content.release_catalogs MISSIONS); the counts, chests and the weekly designated cosmetics are config
 * (missions.*). The API deals each player a fixed board per Taipei day and per ISO week, counts progress only from
 * settled games and server events, and pays rewards through the ledgers with per-player source ids.
 */
import { z } from 'zod';
import { RewardSpecZ, type RewardSpec } from './rewards';

export const MISSION_PERIODS = ['DAILY', 'WEEKLY'] as const;
export type MissionPeriod = (typeof MISSION_PERIODS)[number];

/** Whitelisted mission metrics; each is incremented by one server event (services/api/src/services/missions.ts). */
export const MISSION_METRICS = [
  'games', // finished games of the scope (ANY = every mode)
  'correct', // correct answers in finished games of the scope
  'typedCorrect', // correct answers in the typing answer mode
  'topicStars', // stars earned in finished topic runs
  'rankedWins', // ranked wins
  'roomGames', // finished friend rooms (quiz rooms)
  'survivalGames', // finished 逛三園 games
  'rewardedAds', // rewarded ads watched to the end (verified by the ad network's server callback)
  'freeRevives', // classic revives used without 汪鑽
  'streakBreaks', // ranked wins that ended an opponent's win streak
] as const;
export type MissionMetric = (typeof MISSION_METRICS)[number];

export const MISSION_SCOPES = ['ANY', 'CLASSIC', 'TOPIC', 'RANKED', 'ROOM'] as const;
export type MissionScope = (typeof MISSION_SCOPES)[number];

export const MissionDefZ = z.strictObject({
  missionId: z.string().regex(/^[a-z0-9_-]{1,64}$/),
  period: z.enum(MISSION_PERIODS),
  title: z.string().min(1).max(30),
  description: z.string().max(80).default(''),
  metric: z.enum(MISSION_METRICS),
  scope: z.enum(MISSION_SCOPES).default('ANY'),
  target: z.number().int().min(1).max(1000),
  reward: RewardSpecZ,
  /** relative chance in the draw, 1–100 */
  weight: z.number().int().min(1).max(100).default(10),
  /** false = never dealt to guests (for example a mission whose only way is ranked, which guests cannot play) */
  guests: z.boolean().default(true),
});
export type MissionDef = z.infer<typeof MissionDefZ>;
export const MissionCatalogZ = z.array(MissionDefZ).max(200);

/** One mission on a dealt board: the definition as published when the board was dealt. */
export interface BoardMission {
  missionId: string;
  title: string;
  description: string;
  metric: MissionMetric;
  scope: MissionScope;
  target: number;
  reward: RewardSpec;
}

/** Increments one server event adds; the scope is the mode of the settled game (null = not a game). */
export interface MissionEvent {
  mode: Exclude<MissionScope, 'ANY'> | null;
  increments: Partial<Record<MissionMetric, number>>;
}

/** Whether a dealt mission counts this event. */
export function missionCounts(m: Pick<BoardMission, 'metric' | 'scope'>, e: MissionEvent): number {
  const inc = e.increments[m.metric] ?? 0;
  if (inc <= 0) return 0;
  if (m.scope === 'ANY') return inc;
  return e.mode === m.scope ? inc : 0;
}

/**
 * Deal `count` missions from a pool by weight, without repeats, from a deterministic sequence of 32-bit numbers
 * (the API derives them from a hash of the player, the period and the release, so a board never changes once dealt
 * and two devices see the same board). At most one mission per metric and scope, so a board is not three variants
 * of the same task.
 */
export function dealMissions(pool: readonly MissionDef[], count: number, rand: () => number): MissionDef[] {
  const left = [...pool].sort((a, b) => (a.missionId < b.missionId ? -1 : 1));
  const out: MissionDef[] = [];
  while (out.length < count && left.length) {
    const total = left.reduce((n, m) => n + m.weight, 0);
    let pick = (rand() % total) + 1;
    let i = 0;
    for (; i < left.length; i++) {
      pick -= left[i]!.weight;
      if (pick <= 0) break;
    }
    const chosen = left.splice(Math.min(i, left.length - 1), 1)[0]!;
    out.push(chosen);
    for (let j = left.length - 1; j >= 0; j--)
      if (left[j]!.metric === chosen.metric && left[j]!.scope === chosen.scope) left.splice(j, 1);
  }
  return out;
}

/** A small deterministic generator (xorshift32) seeded from a 32-bit number. Not for anything secret. */
export function seededRandom(seed: number): () => number {
  let x = seed >>> 0 || 0x9e3779b9;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x;
  };
}

export const dailyPeriodKey = (day: string) => `D:${day}`;
export const weeklyPeriodKey = (isoWeek: string) => `W:${isoWeek}`;
