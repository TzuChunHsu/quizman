/**
 * 30/90-day play-credit & coin economy model (T00-V13-02, T00-05). Model only — not player data.
 */
import { DEFAULT_CLASSIC_RULES, applyClassicAnswer, cappedCheckpointAward, initClassicState } from '../classic';
import { DEFAULT_CREDIT_POLICY, InsufficientCreditError, accrue, spend, type CreditState } from '../credits';
import { randomFloat, seededRng, type Rng } from '../rng';

export interface Archetype {
  name: string;
  accuracy: number;
  fastShare: number; // probability an answer is within 40% of limit
  sessionsPerDay: number; // play opportunities per day, evenly spread over 14 waking hours
  runsPerSession: number;
  buysCreditsWithCoins: boolean;
  rankedPerDay: number;
  rankedWinRate: number;
}

export const ARCHETYPES: Archetype[] = [
  {
    name: 'casual',
    accuracy: 0.6,
    fastShare: 0.3,
    sessionsPerDay: 2,
    runsPerSession: 1,
    buysCreditsWithCoins: false,
    rankedPerDay: 0,
    rankedWinRate: 0.5,
  },
  {
    name: 'regular',
    accuracy: 0.72,
    fastShare: 0.5,
    sessionsPerDay: 4,
    runsPerSession: 2,
    buysCreditsWithCoins: true,
    rankedPerDay: 2,
    rankedWinRate: 0.5,
  },
  {
    name: 'expert grinder',
    accuracy: 0.9,
    fastShare: 0.8,
    sessionsPerDay: 8,
    runsPerSession: 3,
    buysCreditsWithCoins: true,
    rankedPerDay: 6,
    rankedWinRate: 0.6,
  },
];

export interface EconomyReport {
  archetype: string;
  days: number;
  runs: number;
  blockedByCredit: number;
  coinsEarnedCheckpoint: number;
  coinsEarnedRanked: number;
  coinsSpentOnCredits: number;
  creditsBought: number;
  endCoins: number;
  avgCoinsPerDay: number;
  avgLevelsPerRun: number;
}

function simulateClassicRun(rng: Rng, a: Archetype) {
  let s = initClassicState(DEFAULT_CLASSIC_RULES, 'MULTIPLE_CHOICE');
  const checkpoints: number[] = [];
  while (s.status === 'PLAYING') {
    const correct = randomFloat(rng) < a.accuracy;
    const fast = randomFloat(rng) < a.fastShare;
    const r = applyClassicAnswer(DEFAULT_CLASSIC_RULES, s, {
      correct,
      kind: 'OPTION',
      elapsedMs: fast ? 3000 : 12000,
      limitMs: 20_000,
    });
    s = r.state;
    for (const e of r.events) if (e.type === 'CHECKPOINT') checkpoints.push(e.breakdown.raw);
    if (s.status === 'REVIVE_OFFER') break; // free players do not revive in this model
  }
  return { levels: s.levelsCleared, checkpoints };
}

export function simulateEconomy(a: Archetype, days: number, seed: number | string): EconomyReport {
  const rng = seededRng(seed);
  const P = DEFAULT_CREDIT_POLICY;
  let credit: CreditState = { freeBalance: P.initial, reserveBalance: 0, regenAnchorAt: 0 };
  let coins = 0;
  const rep: EconomyReport = {
    archetype: a.name,
    days,
    runs: 0,
    blockedByCredit: 0,
    coinsEarnedCheckpoint: 0,
    coinsEarnedRanked: 0,
    coinsSpentOnCredits: 0,
    creditsBought: 0,
    endCoins: 0,
    avgCoinsPerDay: 0,
    avgLevelsPerRun: 0,
  };
  let levels = 0;
  const DAY = 86_400_000;
  for (let d = 0; d < days; d++) {
    const used = { chests: 0, coins: 0 };
    let rankedCoinsToday = 0;
    let boughtToday = 0;
    for (let sIdx = 0; sIdx < a.sessionsPerDay; sIdx++) {
      const now = d * DAY + 8 * 3_600_000 + Math.floor((14 * 3_600_000 * sIdx) / a.sessionsPerDay);
      for (let r = 0; r < a.runsPerSession; r++) {
        credit = accrue(P, credit, now).state;
        if (credit.freeBalance + credit.reserveBalance < 1) {
          if (a.buysCreditsWithCoins && coins >= 100 && boughtToday < 5 && credit.reserveBalance < P.reserveCap) {
            coins -= 100;
            rep.coinsSpentOnCredits += 100;
            rep.creditsBought++;
            boughtToday++;
            credit = { ...credit, reserveBalance: credit.reserveBalance + 1 };
          } else {
            rep.blockedByCredit++;
            continue;
          }
        }
        try {
          credit = spend(P, credit, 1, now).state;
        } catch (e) {
          if (e instanceof InsufficientCreditError) {
            rep.blockedByCredit++;
            continue;
          }
          throw e;
        }
        rep.runs++;
        const run = simulateClassicRun(rng, a);
        levels += run.levels;
        for (const raw of run.checkpoints) {
          const amt = cappedCheckpointAward(raw, used, { dailyChests: 3, dailyCoins: 300 });
          used.chests++;
          used.coins += amt;
          coins += amt;
          rep.coinsEarnedCheckpoint += amt;
        }
      }
    }
    for (let m = 0; m < a.rankedPerDay; m++) {
      const x = randomFloat(rng);
      const reward = x < a.rankedWinRate ? 60 : x < a.rankedWinRate + 0.03 ? 40 : 20;
      const amt = Math.max(0, Math.min(reward, 600 - rankedCoinsToday));
      rankedCoinsToday += amt;
      coins += amt;
      rep.coinsEarnedRanked += amt;
    }
  }
  rep.endCoins = coins;
  rep.avgCoinsPerDay = (rep.coinsEarnedCheckpoint + rep.coinsEarnedRanked) / days;
  rep.avgLevelsPerRun = rep.runs ? levels / rep.runs : 0;
  return rep;
}
