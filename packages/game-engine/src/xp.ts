/** Account XP & levels (plan §04.1). XP is fully separate from Elo. */
export interface XpRules {
  classicLevel: number;
  topicCompletion: number;
  topicFirstThreeStar: number;
  rankedWin: number;
  rankedDraw: number;
  rankedLoss: number;
  friendMatch: number;
  dailyCap: number;
  curveBase: number;
  curveStep: number;
  maxLevel: number;
  milestoneEvery: number;
  milestoneCoins: number;
  /** 汪鑽 on every milestone level */
  milestoneGems: number;
  /** 柯基幣 on every other level */
  levelCoins: number;
  /** every this many levels also pays one cosmetic, in the order of `itemRewards` */
  itemEvery: number;
  itemRewards: string[];
}

/** The cosmetic a level pays, or null. */
export function levelItem(rules: Pick<XpRules, 'itemEvery' | 'itemRewards'>, level: number): string | null {
  return level % rules.itemEvery === 0 ? (rules.itemRewards[level / rules.itemEvery - 1] ?? null) : null;
}

export const DEFAULT_XP_RULES: XpRules = {
  classicLevel: 10,
  topicCompletion: 20,
  topicFirstThreeStar: 10,
  rankedWin: 30,
  rankedDraw: 20,
  rankedLoss: 15,
  friendMatch: 10,
  dailyCap: 500,
  curveBase: 100,
  curveStep: 20,
  maxLevel: 100,
  milestoneEvery: 5,
  milestoneCoins: 200,
  milestoneGems: 10,
  levelCoins: 40,
  // animals and titles in turn, never more than three levels apart up to level 30
  itemEvery: 3,
  itemRewards: [
    'tug-pet-shiba',
    'title-rookie-star',
    'tug-pet-leopard-cat',
    'title-chest-hunter',
    'tug-pet-black-bear',
    'title-stage-regular',
    'tug-pet-otter',
    'title-quiz-veteran',
    'tug-pet-red-panda',
    'title-living-legend',
  ],
};

/** XP required to go from level L to L+1 = base + step×(L−1). */
export function xpToNext(rules: XpRules, level: number): number {
  return rules.curveBase + rules.curveStep * (level - 1);
}

/** Total XP needed to reach `level` from level 1. */
export function totalXpForLevel(rules: XpRules, level: number): number {
  const n = level - 1; // number of steps
  return rules.curveBase * n + (rules.curveStep * n * (n - 1)) / 2;
}

export function levelForXp(
  rules: XpRules,
  totalXp: number,
): { level: number; intoLevel: number; toNext: number | null } {
  let level = 1;
  let remaining = totalXp;
  while (level < rules.maxLevel && remaining >= xpToNext(rules, level)) {
    remaining -= xpToNext(rules, level);
    level++;
  }
  return { level, intoLevel: remaining, toNext: level >= rules.maxLevel ? null : xpToNext(rules, level) };
}

/** Apply daily cap: returns the XP actually granted. */
export function cappedXp(rules: XpRules, requested: number, grantedToday: number): number {
  return Math.max(0, Math.min(requested, rules.dailyCap - grantedToday));
}

/** Level milestones crossed when moving from oldLevel to newLevel (each granted once, by unique key). */
export function milestonesCrossed(rules: XpRules, oldLevel: number, newLevel: number): number[] {
  const out: number[] = [];
  for (let l = oldLevel + 1; l <= newLevel; l++) if (l % rules.milestoneEvery === 0) out.push(l);
  return out;
}
