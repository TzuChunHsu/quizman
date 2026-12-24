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

/** What decides whether a mission can be finished today; the live config has this shape. */
export interface MissionWorld {
  global: { modeEnabled: Record<Exclude<MissionScope, 'ANY'>, boolean> };
  flags: { categorySurvival: boolean; rewardedAds: boolean };
  shop: { ads: { provider: string } };
}

/** Whether a player can finish this mission with what is open now. An impossible one would lock the board's chest. */
export function missionDoable(m: Pick<BoardMission, 'metric' | 'scope'>, w: MissionWorld): boolean {
  const { modeEnabled } = w.global;
  if (m.scope !== 'ANY' && !modeEnabled[m.scope]) return false;
  switch (m.metric) {
    // a free revive is paid for with a rewarded ad
    case 'rewardedAds':
    case 'freeRevives':
      return w.flags.rewardedAds && w.shop.ads.provider !== 'none';
    case 'survivalGames':
      return w.flags.categorySurvival;
    case 'rankedWins':
      return modeEnabled.RANKED;
    // it takes an opponent on a winning streak; nobody can set out to meet one
    case 'streakBreaks':
      return false;
    case 'roomGames':
      return modeEnabled.ROOM;
    case 'topicStars':
      return modeEnabled.TOPIC;
    default:
      return true;
  }
}

/** A mission that needs somebody the player knows: a friend room, or 逛三園, which has no matchmaking. */
export const missionNeedsFriend = (m: Pick<BoardMission, 'metric' | 'scope'>): boolean =>
  m.metric === 'roomGames' || m.metric === 'survivalGames' || m.scope === 'ROOM';

/** About how many games a mission takes a player who gets seven of ten right. */
export function missionEffort(m: Pick<BoardMission, 'metric' | 'target'>): number {
  switch (m.metric) {
    case 'correct':
    case 'typedCorrect':
      return m.target / 7;
    case 'topicStars':
      return m.target / 1.5;
    case 'rankedWins':
      return m.target * 2;
    case 'rewardedAds':
      return m.target * 0.3;
    default:
      return m.target;
  }
}

/**
 * The most games each place on a board may ask for. The first is done in the first game or two, so nobody meets three
 * hard missions at once, and the whole board, and with it the chest, stays in reach of somebody who plays 4–5 games a
 * day (before this the model's normal player opened the daily chest on 0 of 84 days).
 */
const BOARD_STEPS: Record<MissionPeriod, readonly number[]> = { DAILY: [1.5, 3, 4], WEEKLY: [12, 16, 24] };

/**
 * Deal `count` missions from a pool by weight, without repeats, from a deterministic sequence of 32-bit numbers
 * (the API derives them from a hash of the player, the period and the release, so a board never changes once dealt
 * and two devices see the same board). At most one mission per metric and scope, so a board is not three variants
 * of the same task; from easy to hard (BOARD_STEPS).
 */
export function dealMissions(pool: readonly MissionDef[], count: number, rand: () => number): MissionDef[] {
  const left = [...pool].sort((a, b) => (a.missionId < b.missionId ? -1 : 1));
  const out: MissionDef[] = [];
  while (out.length < count && left.length) {
    const steps = BOARD_STEPS[left[0]!.period];
    const most = steps[Math.min(out.length, steps.length - 1)]!;
    const fits = left.filter((m) => missionEffort(m) <= most);
    const from = fits.length ? fits : left;
    const total = from.reduce((n, m) => n + m.weight, 0);
    let pick = (rand() % total) + 1;
    let i = 0;
    for (; i < from.length; i++) {
      pick -= from[i]!.weight;
      if (pick <= 0) break;
    }
    const chosen = from[Math.min(i, from.length - 1)]!;
    left.splice(left.indexOf(chosen), 1);
    out.push(chosen);
    for (let j = left.length - 1; j >= 0; j--)
      if (left[j]!.metric === chosen.metric && left[j]!.scope === chosen.scope) left.splice(j, 1);
  }
  return out;
}

/** The daily chest's luck: with `pct` percent it pays its 柯基幣 `times` over. */
export interface ChestLuck {
  times: number;
  pct: number;
}

/** How many times over a chest pays, from a 32-bit number drawn for this player and this chest. */
export function luckyTimes(luck: readonly ChestLuck[] | undefined, draw: number): number {
  let at = draw % 100;
  for (const l of luck ?? []) {
    if (at < l.pct) return l.times;
    at -= l.pct;
  }
  return 1;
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
