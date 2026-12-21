/**
 * Words and movement for a ranked result. The server computed every number (GET /v1/me/matches/:id/rewards); this
 * only names the parts and says whether the place went up or down.
 */
import { rankTierLabel } from './leaderboard.logic';

const TIERS = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'LEGEND'];
const DIVISION = { 1: 'I', 2: 'II', 3: 'III' } as const;
export type Division = 1 | 2 | 3 | null | undefined;

export interface RankPlace {
  rating: number;
  tier: string;
  division?: Division;
  progressPct: number;
  pointsToNext: number | null;
}
export interface RatingPart {
  code: string;
  points: number;
}
export interface RatingReceipt {
  before: RankPlace;
  after: RankPlace;
  parts: RatingPart[];
  /** wins in a row, this match included */
  streak?: number;
}

/** 「金牌 II」; MASTER and above have no division. */
export function rankName(tier: string | null | undefined, division?: Division): string {
  const name = rankTierLabel(tier) ?? '';
  return name && division ? `${name} ${DIVISION[division]}` : name;
}

/** The tier after this one by points; LEGEND is a leaderboard place, so nothing leads to it. */
export function nextTierName(tier: string): string {
  const next = TIERS[TIERS.indexOf(tier) + 1];
  return next && next !== 'LEGEND' ? (rankTierLabel(next) ?? '') : '';
}

export type RankMove = 'TIER_UP' | 'STEP_UP' | 'TIER_DOWN' | 'STEP_DOWN' | null;
export function rankMove(before: RankPlace, after: RankPlace): RankMove {
  const tiers = TIERS.indexOf(after.tier) - TIERS.indexOf(before.tier);
  if (tiers) return tiers > 0 ? 'TIER_UP' : 'TIER_DOWN';
  // division 1 is the highest
  const steps = (before.division ?? 0) - (after.division ?? 0);
  return steps ? (steps > 0 ? 'STEP_UP' : 'STEP_DOWN') : null;
}

export function rankMoveText(r: RatingReceipt): string {
  const to = rankName(r.after.tier, r.after.division);
  switch (rankMove(r.before, r.after)) {
    case 'TIER_UP':
      return `晉升${to}！`;
    case 'STEP_UP':
      return `升到${to}！`;
    case 'TIER_DOWN':
    case 'STEP_DOWN':
      return `退回${to}`;
    default:
      return to;
  }
}

const PART: Record<string, string> = {
  BASE: '勝負',
  PLACEMENT: '定級賽加權',
  STREAK: '連勝',
  FAST: '搶得快',
  ACCURATE: '答得準',
  POOR: '答對太少',
  CLOSE: '只差一點',
  DOMINANT: '大勝',
  BREAKER: '終結連勝',
  LEAVE: '中途離開',
  LIMIT: '加減分上限',
};

/** The parts as short labelled lines, in the server's order; an unknown code is still counted, as 其他. */
export function ratingLines(r: RatingReceipt): { key: string; label: string; points: number }[] {
  return r.parts
    .filter((p) => p.points !== 0)
    .map((p) => ({
      key: p.code,
      label: p.code === 'STREAK' && (r.streak ?? 0) >= 3 ? `${r.streak} 連勝` : (PART[p.code] ?? '其他'),
      points: p.points,
    }));
}

export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');

/** How the points work, for the rules sheet. */
export const RATING_RULE_LINES = [
  '贏了加分、輸了扣分；打贏比你強的對手加得更多',
  '三連勝開始有連勝加分，五連勝、八連勝加更多',
  '搶得快、答得準、大勝、終結對手連勝都會多加幾分',
  '輸了但只差一點，會少扣一些；中途離開會多扣',
  '每季前 5 場是定級賽，升降比較快',
  '積分掉回門檻以下就會降段',
];
