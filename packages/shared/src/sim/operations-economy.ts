/**
 * Operations-ready economy model (operations-ready §3–§4, docs/ECONOMY_CATALOG.md): daily 柯基幣 and monthly 汪鑽
 * income of a normal and a heavy linked-account player, with the launch mission pool, the default config, the
 * achievement catalog and the classic/ranked gameplay model of @ka/game-engine. Model outputs, not player data.
 */
import { levelForXp, seededRng, randomFloat } from '@ka/game-engine';
import { ARCHETYPES, simulateEconomy } from '@ka/game-engine/sim/economy';
import { ACHIEVEMENTS } from '../achievements';
import { MISSION_SEED_POOL } from '../catalog-seed';
import { DEFAULT_CONFIG, type GameConfig } from '../config/schema';
import {
  dealMissions,
  luckyTimes,
  missionCounts,
  missionDoable,
  missionEffort,
  type MissionDef,
  type MissionEvent,
} from '../missions';

/** One day of play of a profile; counts are means, the model draws each day around them. */
export interface PlayProfile {
  name: string;
  /** archetype of the gameplay model used for classic checkpoint and ranked coins */
  gameplay: string;
  classic: number;
  /** share of the classic games that are 經典十題; the others are survival runs with checkpoint chests */
  tenShare: number;
  topic: number;
  ranked: number;
  rankedWinRate: number;
  rooms: number;
  survival: number;
  correctPerGame: number;
  typedShare: number;
  starsPerTopic: number;
  /** rewarded ads watched per day across placements (free coins, daily gems, doubling) */
  freeCoinAds: number;
  dailyGemAds: number;
  doubleAds: number;
  freeRevives: number;
  /** the highest ranked tier reached in a season */
  seasonTier: 'GOLD' | 'DIAMOND';
  /** share of days the player opens the game */
  activeShare: number;
}

/** Normal ≈ 4–5 games and a short ad session, heavy ≈ 18 games and every ad placement. */
export const PROFILES: readonly PlayProfile[] = [
  {
    name: 'normal',
    gameplay: 'regular',
    classic: 1.5,
    tenShare: 0.7,
    topic: 1.5,
    ranked: 1,
    rankedWinRate: 0.5,
    rooms: 0.2,
    survival: 0.2,
    correctPerGame: 7,
    typedShare: 0.2,
    starsPerTopic: 1.5,
    freeCoinAds: 0.7,
    dailyGemAds: 0.6,
    doubleAds: 0.3,
    freeRevives: 0.5,
    seasonTier: 'GOLD',
    activeShare: 0.85,
  },
  {
    name: 'heavy',
    gameplay: 'expert grinder',
    classic: 5,
    tenShare: 0.5,
    topic: 5,
    ranked: 6,
    rankedWinRate: 0.6,
    rooms: 1,
    survival: 1,
    correctPerGame: 10,
    typedShare: 0.3,
    starsPerTopic: 2.4,
    freeCoinAds: 2,
    dailyGemAds: 1,
    doubleAds: 3,
    freeRevives: 1,
    seasonTier: 'DIAMOND',
    activeShare: 1,
  },
];

export interface OpsEconomyRow {
  profile: string;
  days: number;
  coinsPerDay: number;
  sources: Record<string, number>;
  gemsPer30Days: number;
  gemSources: Record<string, number>;
  dailyMissionsDone: number;
  dailyChestsDone: number;
  weeklyMissionsDone: number;
  weeklyChestsDone: number;
}

/** Share of days a player steers by the missions (the page has a 去玩 button on each). */
const MISSION_MINDED = 0.5;

const around = (rng: () => number, mean: number) => {
  // integer draw with the given mean: floor(mean) plus one with the fractional probability
  const base = Math.floor(mean);
  return base + (rng() < mean - base ? 1 : 0);
};

export function simulateOperations(
  p: PlayProfile,
  days: number,
  seed: string | number,
  cfg: GameConfig = DEFAULT_CONFIG,
  pool: readonly MissionDef[] = MISSION_SEED_POOL,
): OpsEconomyRow {
  const r = seededRng(`${seed}:${p.name}`);
  const rand = () => randomFloat(r);
  /** the 32-bit numbers dealMissions expects (a fraction made every board the same three missions) */
  const draw = () => Math.floor(rand() * 2 ** 32);
  const archetype = ARCHETYPES.find((a) => a.name === p.gameplay)!;
  const gameplay = simulateEconomy(archetype, days, `${seed}:${p.name}:gameplay`);
  const coins: Record<string, number> = {
    'classic checkpoints': gameplay.coinsEarnedCheckpoint,
    'right answers': 0,
    ranked: 0,
    'friend rooms': 0,
    'daily plays': 0,
    'weekly supply': 0,
    'rewarded ads': 0,
    'daily missions': 0,
    'daily chest': 0,
    'weekly missions': 0,
    achievements: 0,
    'ranked chests': 0,
    'level rewards': 0,
    'season rewards': 0,
  };
  const gems: Record<string, number> = {
    'weekly supply': 0,
    'daily chest': 0,
    'weekly chest': 0,
    'daily gem ad': 0,
    achievements: 0,
    'daily missions': 0,
    'weekly missions': 0,
    'ranked chests': 0,
    'level rewards': 0,
    'season rewards': 0,
  };
  const chests = cfg.rewards.rankedChests;
  let medals = 0;
  let overflow = 0;
  let xp = 0;
  // as after launch, with an ad network; without one the ad missions are not dealt at all
  const world = { ...cfg, shop: { ads: { provider: 'admob' } } };
  const open = pool.filter((m) => missionDoable(m, world));
  const daily = open.filter((m) => m.period === 'DAILY');
  const weekly = open.filter((m) => m.period === 'WEEKLY');
  const counts = { daily: 0, dailyChests: 0, weekly: 0, weeklyChests: 0 };
  const totals: Record<string, number> = {};
  const add = (k: string, n: number) => (totals[k] = (totals[k] ?? 0) + n);
  let weekBoard: MissionDef[] = [];
  let weekProgress = new Map<string, number>();
  const settleWeek = () => {
    const done = weekBoard.filter((m) => (weekProgress.get(m.missionId) ?? 0) >= m.target);
    counts.weekly += done.length;
    for (const m of done) {
      coins['weekly missions']! += m.reward.coins ?? 0;
      gems['weekly missions']! += m.reward.gems ?? 0;
    }
    if (weekBoard.length && done.length >= Math.min(cfg.missions.chestNeeds, weekBoard.length)) {
      counts.weeklyChests++;
      gems['weekly chest']! += cfg.missions.weeklyChest.gems ?? 0;
      coins['weekly missions']! += cfg.missions.weeklyChest.coins ?? 0;
    }
  };
  const supply = cfg.rewards.weeklySupply.days;
  let supplyDay = 0;
  for (let d = 0; d < days; d++) {
    if (d % 7 === 0) {
      if (d > 0) settleWeek();
      weekBoard = dealMissions(weekly, cfg.missions.weeklyCount, draw);
      weekProgress = new Map();
      medals = 0;
    }
    if (rand() >= p.activeShare) continue;
    const s = supply[supplyDay++ % supply.length]!;
    coins['weekly supply']! += s.coins;
    gems['weekly supply']! += s.gems;
    const n = {
      classic: around(rand, p.classic),
      topic: around(rand, p.topic),
      ranked: around(rand, p.ranked),
      rooms: around(rand, p.rooms),
      survival: around(rand, p.survival),
    };
    const board = dealMissions(daily, cfg.missions.dailyCount, draw);
    // half of the days the player looks at the missions and plays what they ask for, with the same number of games
    let typedShare = p.typedShare;
    if (rand() < MISSION_MINDED) {
      const solo = n.classic + n.topic;
      const asked = (scope: string) =>
        Math.max(0, ...board.filter((m) => m.scope === scope).map((m) => Math.ceil(missionEffort(m))));
      n.classic = Math.min(solo, Math.max(asked('CLASSIC'), solo - Math.max(asked('TOPIC'), n.topic)));
      n.topic = solo - n.classic;
      if (board.some((m) => m.metric === 'typedCorrect')) typedShare = Math.max(typedShare, 0.6);
    }
    const rooms = n.rooms + n.survival; // 逛三園 is a friend-room game
    const games = n.classic + n.topic + n.ranked + rooms;
    // ranked coins from the configured win/draw/loss rewards and the daily cap
    let rankedCoins = 0;
    let rankedWins = 0;
    for (let i = 0; i < n.ranked; i++) {
      const x = rand();
      const win = x < p.rankedWinRate;
      if (win) rankedWins++;
      rankedCoins += win
        ? cfg.rewards.rankedWin
        : x < p.rankedWinRate + 0.03
          ? cfg.rewards.rankedDraw
          : cfg.rewards.rankedLoss;
    }
    coins.ranked! += Math.min(rankedCoins, cfg.rewards.rankedDailyCap);
    // the ranked track: 3 medals a win, 1 a loss; three weekly chests, then one more per ten medals
    if (chests) {
      const before = medals;
      medals += rankedWins * 3 + (n.ranked - rankedWins);
      for (const [goal, chest] of [
        [10, chests.bronze],
        [25, chests.silver],
        [50, chests.gold],
      ] as const)
        if (before < goal && medals >= goal) {
          coins['ranked chests']! += chest.coins;
          gems['ranked chests']! += chest.gems;
        }
      overflow += Math.max(0, medals - 50) - Math.max(0, before - 50);
      for (; overflow >= 10; overflow -= 10) {
        coins['ranked chests']! += chests.repeat.coins;
        gems['ranked chests']! += chests.repeat.gems;
      }
      if (rankedWins) coins['ranked chests']! += chests.firstWinCoins;
    }
    // about four cleared levels in a classic run
    xp += Math.min(
      cfg.xp.dailyCap,
      n.classic * 4 * cfg.xp.classicLevel +
        n.topic * cfg.xp.topicCompletion +
        rankedWins * cfg.xp.rankedWin +
        (n.ranked - rankedWins) * cfg.xp.rankedLoss +
        rooms * cfg.xp.friendMatch,
    );
    // half of a player's rooms are won
    coins['friend rooms']! += Math.min(
      (rooms * (cfg.rewards.friendWin + cfg.rewards.friendMatch)) / 2,
      cfg.rewards.friendDailyCap,
    );
    for (const t of cfg.rewards.dailyPlays.tiers) if (games >= t.plays) coins['daily plays']! += t.coins;
    const ads = cfg.shop.ads.placements;
    const freeCoinAds = Math.min(around(rand, p.freeCoinAds), ads.shopFreeCoins.perDay);
    const gemAds = Math.min(around(rand, p.dailyGemAds), ads.shopDailyGems.perDay);
    const doubleAds = Math.min(around(rand, p.doubleAds), ads.resultCoinsDouble.perDay);
    coins['rewarded ads']! +=
      freeCoinAds * ads.shopFreeCoins.coins + doubleAds * Math.min(60, ads.resultCoinsDouble.maxBonus);
    gems['daily gem ad']! += gemAds * ads.shopDailyGems.gems;
    const correct = Math.round(games * p.correctPerGame);
    coins['right answers']! += Math.round(
      (n.classic * p.tenShare + n.topic) * p.correctPerGame * cfg.rewards.tenCoinsPerCorrect +
        n.classic *
          p.tenShare *
          (p.correctPerGame * cfg.rewards.tenExtraCoinsPerCorrect +
            // half of the right answers are fast; the average game reaches one step of the accuracy reward
            0.5 * p.correctPerGame * cfg.rewards.tenFastCoins +
            cfg.rewards.tenAccuracy.reduce((most, a) => (p.correctPerGame * 10 >= a.pct ? a.coins : most), 0)),
    );
    const stars = Math.round(n.topic * p.starsPerTopic);
    const revives = Math.min(around(rand, p.freeRevives), ads.reviveClassic.perDay);
    const events: MissionEvent[] = [
      {
        mode: 'CLASSIC',
        increments: { games: n.classic, correct: n.classic * p.correctPerGame, freeRevives: revives },
      },
      { mode: 'TOPIC', increments: { games: n.topic, correct: n.topic * p.correctPerGame, topicStars: stars } },
      { mode: 'RANKED', increments: { games: n.ranked, correct: n.ranked * p.correctPerGame, rankedWins } },
      { mode: 'ROOM', increments: { games: n.rooms, roomGames: n.rooms } },
      { mode: null, increments: { games: n.survival, survivalGames: n.survival } },
      { mode: null, increments: { typedCorrect: Math.round(correct * typedShare) } },
      { mode: null, increments: { rewardedAds: freeCoinAds + gemAds + doubleAds } },
      { mode: null, increments: { streakBreaks: rankedWins > 0 && rand() < 0.15 ? 1 : 0 } },
    ];
    const done = board.filter((m) => events.reduce((sum, e) => sum + missionCounts(m, e), 0) >= m.target);
    counts.daily += done.length;
    for (const m of done) {
      coins['daily missions']! += m.reward.coins ?? 0;
      gems['daily missions']! += m.reward.gems ?? 0;
    }
    if (board.length && done.length >= Math.min(cfg.missions.chestNeeds, board.length)) {
      counts.dailyChests++;
      coins['daily chest']! += (cfg.missions.dailyChest.coins ?? 0) * luckyTimes(cfg.missions.dailyChestLuck, draw());
      gems['daily chest']! += cfg.missions.dailyChest.gems ?? 0;
    }
    for (const m of weekBoard)
      weekProgress.set(
        m.missionId,
        (weekProgress.get(m.missionId) ?? 0) + events.reduce((sum, e) => sum + missionCounts(m, e), 0),
      );
    add('games', games + n.survival);
    add('classic', n.classic);
    add('correct', correct);
    add('rankedWins', rankedWins);
    add('rooms', n.rooms);
    add('survival', n.survival);
    add('activeDays', 1);
  }
  settleWeek();
  for (let l = 2; l <= levelForXp(cfg.xp, xp).level; l++) {
    const milestone = l % cfg.xp.milestoneEvery === 0;
    coins['level rewards']! += milestone ? cfg.xp.milestoneCoins : cfg.xp.levelCoins;
    gems['level rewards']! += milestone ? cfg.xp.milestoneGems : 0;
  }
  // the season reward, spread over the length of a season
  const seasonShare = days / cfg.rating.seasonDays;
  coins['season rewards'] = cfg.rewards.season[p.seasonTier].coins * seasonShare;
  gems['season rewards'] = cfg.rewards.season[p.seasonTier].gems * seasonShare;
  // achievements reached within the window (claimed once), from the cumulative totals above
  const reached = (metric: string, target: number) => {
    const map: Record<string, number | undefined> = {
      games: totals.games,
      correct: totals.correct,
      activeDays: totals.activeDays,
      survivalGames: totals.survival,
      missionsCompleted: counts.daily + counts.weekly,
      weeklyMissionsCompleted: counts.weekly,
    };
    const v = map[metric];
    return v !== undefined && v >= target;
  };
  for (const a of ACHIEVEMENTS) {
    if (a.condition.scope !== 'ALL' || !reached(a.condition.metric, a.condition.target)) continue;
    coins.achievements! += a.reward?.coins ?? 0;
    gems.achievements! += a.reward?.gems ?? 0;
  }
  // classic checkpoint coins per run come from the gameplay model, times the classic runs this profile plays
  const perRun = gameplay.runs ? gameplay.coinsEarnedCheckpoint / gameplay.runs : 0;
  coins['classic checkpoints'] = Math.round(perRun * (totals.classic ?? 0) * (1 - p.tenShare));
  const total = Object.values(coins).reduce((a, b) => a + b, 0);
  const gemTotal = Object.values(gems).reduce((a, b) => a + b, 0);
  const perDay = Object.fromEntries(Object.entries(coins).map(([k, v]) => [k, v / days]));
  const per30 = Object.fromEntries(Object.entries(gems).map(([k, v]) => [k, (v * 30) / days]));
  return {
    profile: p.name,
    days,
    coinsPerDay: total / days,
    sources: perDay,
    gemsPer30Days: (gemTotal * 30) / days,
    gemSources: per30,
    dailyMissionsDone: counts.daily / days,
    dailyChestsDone: counts.dailyChests,
    weeklyMissionsDone: counts.weekly,
    weeklyChestsDone: counts.weeklyChests,
  };
}

/** Budget bands of operations-ready §3 (柯基幣 per day) and the free 汪鑽 target of docs/ECONOMY_CATALOG.md. */
export const OPS_BUDGET = {
  // raised from 300–450 on 2026-12-24, when every finished game began to pay and the daily chest came within reach
  normal: { min: 400, max: 550 },
  // the live 柯基幣 catalog is about 290,000 (2026-12-22): half a year for somebody who plays 18 games every day
  heavy: { max: 1750 },
  freeGemsPer30Days: 180,
} as const;

/** The mean of several runs: one run of 84 days moves by a fifth with the missions it happens to be dealt. */
export function meanOperations(p: PlayProfile, days: number, seed: string | number, runs = 20): OpsEconomyRow {
  const all = Array.from({ length: runs }, (_, i) => simulateOperations(p, days, `${seed}:${i}`));
  const mean = (f: (r: OpsEconomyRow) => number) => all.reduce((n, r) => n + f(r), 0) / runs;
  const each = (f: (r: OpsEconomyRow) => Record<string, number>) =>
    Object.fromEntries(Object.keys(f(all[0]!)).map((k) => [k, mean((r) => f(r)[k]!)]));
  return {
    profile: p.name,
    days,
    coinsPerDay: mean((r) => r.coinsPerDay),
    sources: each((r) => r.sources),
    gemsPer30Days: mean((r) => r.gemsPer30Days),
    gemSources: each((r) => r.gemSources),
    dailyMissionsDone: mean((r) => r.dailyMissionsDone),
    dailyChestsDone: mean((r) => r.dailyChestsDone),
    weeklyMissionsDone: mean((r) => r.weeklyMissionsDone),
    weeklyChestsDone: mean((r) => r.weeklyChestsDone),
  };
}
