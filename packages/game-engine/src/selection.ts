/**
 * Server-only QuestionSelection V2 (plan §02.2 + V5 Part D).
 * Input candidates must already satisfy hard filters (published release, locale, region, answer_mode,
 * topic, ranked eligibility, not revoked/expired, media available).
 *
 * 4-Layer Anti-Repetition Hierarchy (D02):
 * - Layer 1: Same Match Hard Exclusion (`excludeQuestionIds`, `excludeFamilies`) — never violated.
 * - Layer 2: Recent Exposure Exclusion (`recentExposure`, up to 200 global / 100 per-topic, CMS-configurable).
 * - Layer 3: Long-Term Exposure (`longTermSeenFamilies` & multiplayer `playerSeenCounts`) — prioritize unseen knowledge.
 * - Layer 4: Controlled Fallback — relax Layer 3 (lowest seen ratio first) before Layer 2 (oldest-first),
 *            maintaining category & difficulty quotas and recording `fallbackReason` + telemetry.
 */
import { randomInt, shuffleInPlace, type Rng } from './rng';
import { DIFFICULTIES, type Difficulty } from './types';

export interface Candidate {
  questionId: string;
  variantId: string;
  factFamilyId: string;
  difficulty: Difficulty;
  category: string;
}

export class PoolUnavailableError extends Error {
  readonly code = 'POOL_UNAVAILABLE';
  constructor(
    message: string,
    public readonly detail: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/**
 * Largest-remainder integer allocation. Ties among equal remainders are broken by the
 * provided RNG (server fair random), so long-run averages approach the weights.
 */
export function largestRemainder<K extends string>(
  total: number,
  weights: Record<K, number>,
  rng: Rng,
): Record<K, number> {
  const keys = Object.keys(weights) as K[];
  const wsum = keys.reduce((a, k) => a + weights[k], 0);
  if (wsum <= 0) throw new RangeError('weights must sum > 0');
  const out = {} as Record<K, number>;
  const rema: { k: K; r: number; tiebreak: number }[] = [];
  let assigned = 0;
  for (const k of keys) {
    const num = total * weights[k];
    const q = Math.floor(num / wsum);
    out[k] = q;
    assigned += q;
    rema.push({ k, r: num - q * wsum, tiebreak: rng.nextUint32() });
  }
  rema.sort((a, b) => b.r - a.r || a.tiebreak - b.tiebreak);
  for (let i = 0; i < total - assigned; i++) out[rema[i]!.k] += 1;
  return out;
}

export type SelectionFallbackReason =
  | null
  | 'LONG_TERM_EXPOSURE_RELAXED'
  | 'RECENT_EXPOSURE_RELAXED';

export interface SelectionRequest {
  candidates: Candidate[];
  count: number;
  difficultyQuota: Partial<Record<Difficulty, number>>;
  /** exact per-category counts (ranked); must sum to count */
  categoryQuota?: Record<string, number>;
  /** max picks per category (classic: 2) */
  maxPerCategory?: number;
  /** no more than this many consecutive same category (classic: 2) */
  maxConsecutiveSameCategory?: number;
  /** categories of the immediately preceding questions (for cross-level ordering) */
  precedingCategories?: string[];
  /** Layer 1 hard: never pick these (same run/match) */
  excludeQuestionIds?: ReadonlySet<string>;
  excludeFamilies?: ReadonlySet<string>;
  /** Layer 2 soft: questionId|familyId → last exposed epoch ms */
  recentExposure?: ReadonlyMap<string, number>;
  /** Layer 3 soft (V5): factFamilyIds seen long-term by at least one participant */
  longTermSeenFamilies?: ReadonlySet<string>;
  /** Layer 3 multiplayer balancing (V5): factFamilyId → number of participants who have seen it */
  playerSeenCounts?: ReadonlyMap<string, number>;
  /** Total participants in match (used to compute familiarity imbalance telemetry) */
  playerCount?: number;
  rng: Rng;
  /** bounded search budget */
  maxSearchNodes?: number;
}

export interface SelectionResult {
  picks: Candidate[];
  fallbackReason: SelectionFallbackReason;
  relaxedCount: number;
  longTermRelaxedCount: number;
  unseenCount: number;
  /** Average familiarity imbalance across picks in basis points (0 = perfectly fair, 10000 = 100% asymmetric). */
  familiarityImbalanceBps: number;
  matrix: Record<string, Partial<Record<Difficulty, number>>>;
}

interface Cell {
  /** Never seen (neither Layer 2 recent nor Layer 3 long-term) */
  unseen: Map<string, Candidate[]>;
  /** Seen long-term only (Layer 3) — relaxed before Layer 2 recent */
  longTerm: Map<string, Candidate[]>;
  /** Seen recently (Layer 2) — relaxed last, oldest-first */
  recent: Map<string, Candidate[]>;
}

function key(c: string, d: Difficulty) {
  return `${c}\u0000${d}`;
}

function exposureOf(rec: ReadonlyMap<string, number> | undefined, c: Candidate): number | undefined {
  if (!rec) return undefined;
  const a = rec.get(c.questionId);
  const b = rec.get(c.factFamilyId);
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

/** Solve x[c][d] with row bounds and exact column sums, x ≤ avail. Randomized bounded DFS. */
function solveMatrix(
  categories: string[],
  colNeed: Record<Difficulty, number>,
  avail: (c: string, d: Difficulty) => number,
  rowMin: (c: string) => number,
  rowMax: (c: string) => number,
  rng: Rng,
  maxNodes: number,
): Record<string, Record<Difficulty, number>> | null {
  const cats = shuffleInPlace(rng, [...categories]);
  const n = cats.length;
  const suffix: Record<Difficulty, number>[] = Array.from({ length: n + 1 }, () => ({ EASY: 0, NORMAL: 0, HARD: 0 }));
  const suffixMin: number[] = new Array(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    const c = cats[i]!;
    for (const d of DIFFICULTIES) suffix[i]![d] = suffix[i + 1]![d] + Math.min(avail(c, d), rowMax(c));
    suffixMin[i] = suffixMin[i + 1]! + rowMin(c);
  }
  const need = { ...colNeed };
  const result: Record<string, Record<Difficulty, number>> = {};
  let nodes = 0;

  const dfs = (i: number): boolean => {
    if (++nodes > maxNodes) return false;
    const remaining = need.EASY + need.NORMAL + need.HARD;
    if (i === n) return remaining === 0;
    for (const d of DIFFICULTIES) if (suffix[i]![d] < need[d]) return false;
    if (suffixMin[i]! > remaining) return false;
    const c = cats[i]!;
    const lo = rowMin(c);
    const hi = Math.min(rowMax(c), remaining);
    const combos: [number, number, number][] = [];
    const maxE = Math.min(avail(c, 'EASY'), need.EASY);
    const maxN = Math.min(avail(c, 'NORMAL'), need.NORMAL);
    const maxH = Math.min(avail(c, 'HARD'), need.HARD);
    for (let e = 0; e <= maxE; e++)
      for (let m = 0; m <= maxN; m++)
        for (let h = 0; h <= maxH; h++) {
          const t = e + m + h;
          if (t >= lo && t <= hi) combos.push([e, m, h]);
        }
    shuffleInPlace(rng, combos);
    for (const [e, m, h] of combos) {
      need.EASY -= e;
      need.NORMAL -= m;
      need.HARD -= h;
      result[c] = { EASY: e, NORMAL: m, HARD: h };
      if (dfs(i + 1)) return true;
      need.EASY += e;
      need.NORMAL += m;
      need.HARD += h;
    }
    delete result[c];
    return false;
  };
  return dfs(0) ? result : null;
}

function orderPicks(
  picks: Candidate[],
  rng: Rng,
  maxConsecutive: number | undefined,
  preceding: string[],
): Candidate[] {
  if (!maxConsecutive) return shuffleInPlace(rng, picks);
  const ok = (seq: Candidate[]) => {
    const cats = [...preceding, ...seq.map((p) => p.category)];
    let run = 1;
    for (let i = 1; i < cats.length; i++) {
      run = cats[i] === cats[i - 1] ? run + 1 : 1;
      if (run > maxConsecutive && i >= preceding.length) return false;
    }
    return true;
  };
  for (let attempt = 0; attempt < 200; attempt++) {
    const seq = shuffleInPlace(rng, [...picks]);
    if (ok(seq)) return seq;
  }
  const pool = shuffleInPlace(rng, [...picks]);
  const out: Candidate[] = [];
  while (pool.length) {
    const tail = [...preceding, ...out.map((p) => p.category)].slice(-maxConsecutive);
    const blocked = tail.length === maxConsecutive && tail.every((c) => c === tail[0]) ? tail[0] : undefined;
    const idx = pool.findIndex((p) => p.category !== blocked);
    out.push(pool.splice(idx >= 0 ? idx : 0, 1)[0]!);
  }
  return out;
}

export function selectQuestions(req: SelectionRequest): SelectionResult {
  const { rng } = req;
  const quota: Record<Difficulty, number> = {
    EASY: req.difficultyQuota.EASY ?? 0,
    NORMAL: req.difficultyQuota.NORMAL ?? 0,
    HARD: req.difficultyQuota.HARD ?? 0,
  };
  if (quota.EASY + quota.NORMAL + quota.HARD !== req.count) {
    throw new RangeError('difficulty quota must sum to count');
  }
  if (req.categoryQuota) {
    const s = Object.values(req.categoryQuota).reduce((a, b) => a + b, 0);
    if (s !== req.count) throw new RangeError('category quota must sum to count');
  }

  // 1. Layer 1 hard filters + family grouping per cell into 3 tiers: unseen, longTerm, recent
  const families = new Map<string, { cell: string; variants: Candidate[]; recent: boolean; longTerm: boolean }>();
  const categories = new Set<string>();
  for (const c of req.candidates) {
    if (req.excludeQuestionIds?.has(c.questionId)) continue;
    if (req.excludeFamilies?.has(c.factFamilyId)) continue;
    if (req.categoryQuota && !(c.category in req.categoryQuota)) continue;
    const k = key(c.category, c.difficulty);
    const fam = families.get(c.factFamilyId);
    const isRecent = exposureOf(req.recentExposure, c) !== undefined;
    const isLongTerm =
      (req.longTermSeenFamilies?.has(c.factFamilyId) ?? false) ||
      ((req.playerSeenCounts?.get(c.factFamilyId) ?? 0) > 0);
    if (!fam) {
      families.set(c.factFamilyId, { cell: k, variants: [c], recent: isRecent, longTerm: isLongTerm });
    } else {
      fam.recent ||= isRecent;
      fam.longTerm ||= isLongTerm;
      if (fam.cell === k) fam.variants.push(c);
    }
  }
  const cells = new Map<string, Cell>();
  for (const [famId, fam] of families) {
    let cell = cells.get(fam.cell);
    if (!cell) cells.set(fam.cell, (cell = { unseen: new Map(), longTerm: new Map(), recent: new Map() }));
    if (fam.recent) cell.recent.set(famId, fam.variants);
    else if (fam.longTerm) cell.longTerm.set(famId, fam.variants);
    else cell.unseen.set(famId, fam.variants);
    categories.add(fam.variants[0]!.category);
  }

  const catList = req.categoryQuota ? Object.keys(req.categoryQuota) : [...categories];
  const rowMin = (c: string) => req.categoryQuota?.[c] ?? 0;
  const rowMax = (c: string) => req.categoryQuota?.[c] ?? req.maxPerCategory ?? Number.MAX_SAFE_INTEGER;
  const maxNodes = req.maxSearchNodes ?? 200_000;

  // Tier 0: strictly unseen; Tier 1: allow longTerm; Tier 2: allow recent
  const attempt = (tier: 0 | 1 | 2) => {
    const avail = (c: string, d: Difficulty) => {
      const cell = cells.get(key(c, d));
      if (!cell) return 0;
      return cell.unseen.size + (tier >= 1 ? cell.longTerm.size : 0) + (tier >= 2 ? cell.recent.size : 0);
    };
    return solveMatrix(catList, quota, avail, rowMin, rowMax, rng, maxNodes);
  };

  let matrix = attempt(0);
  if (!matrix) matrix = attempt(1);
  if (!matrix) matrix = attempt(2);
  if (!matrix) {
    throw new PoolUnavailableError('no feasible selection for quotas', {
      count: req.count,
      quota,
      categoryQuota: req.categoryQuota,
      availableFamilies: [...cells.entries()].map(([k, v]) => ({
        cell: k.replace('\u0000', ':'),
        unseen: v.unseen.size,
        longTerm: v.longTerm.size,
        recent: v.recent.size,
      })),
    });
  }

  // 2. Sample families per cell: unseen first -> long-term (lowest multiplayer seen count first) -> oldest recent
  const picks: Candidate[] = [];
  let unseenCount = 0;
  let longTermRelaxedCount = 0;
  let recentRelaxedCount = 0;
  for (const [cat, row] of Object.entries(matrix)) {
    for (const d of DIFFICULTIES) {
      const want = row[d] ?? 0;
      if (!want) continue;
      const cell = cells.get(key(cat, d))!;
      const fresh = shuffleInPlace(rng, [...cell.unseen.keys()]);
      const chosen = fresh.slice(0, want);
      unseenCount += chosen.length;

      if (chosen.length < want && cell.longTerm.size > 0) {
        const ltSorted = [...cell.longTerm.keys()]
          .map((fam) => ({
            fam,
            seenBy: req.playerSeenCounts?.get(fam) ?? 1,
            tb: rng.nextUint32(),
          }))
          .sort((a, b) => a.seenBy - b.seenBy || a.tb - b.tb);
        for (const r of ltSorted) {
          if (chosen.length >= want) break;
          chosen.push(r.fam);
          longTermRelaxedCount++;
        }
      }

      if (chosen.length < want) {
        const recentSorted = [...cell.recent.entries()]
          .map(([fam, vs]) => ({
            fam,
            at: Math.max(...vs.map((v) => exposureOf(req.recentExposure, v) ?? 0)),
            seenBy: req.playerSeenCounts?.get(fam) ?? 1,
            tb: rng.nextUint32(),
          }))
          .sort((a, b) => a.at - b.at || a.seenBy - b.seenBy || a.tb - b.tb);
        for (const r of recentSorted) {
          if (chosen.length >= want) break;
          chosen.push(r.fam);
          recentRelaxedCount++;
        }
      }

      for (const fam of chosen) {
        const variants = cell.unseen.get(fam) ?? cell.longTerm.get(fam) ?? cell.recent.get(fam)!;
        picks.push(variants[randomInt(rng, variants.length)]!);
      }
    }
  }

  // Compute multiplayer familiarity imbalance telemetry (D05, D07):
  // If N >= 2 players and some saw a family while others didn't, imbalance = min(seen, N-seen) / (N/2)
  let imbalanceSumBps = 0;
  const nPlayers = req.playerCount ?? 1;
  if (nPlayers >= 2 && req.playerSeenCounts && picks.length > 0) {
    for (const p of picks) {
      const seen = Math.min(nPlayers, Math.max(0, req.playerSeenCounts.get(p.factFamilyId) ?? 0));
      if (seen > 0 && seen < nPlayers) {
        imbalanceSumBps += Math.round((Math.min(seen, nPlayers - seen) / (nPlayers / 2)) * 10_000);
      }
    }
  }
  const familiarityImbalanceBps = picks.length > 0 ? Math.round(imbalanceSumBps / picks.length) : 0;

  const fallbackReason: SelectionFallbackReason =
    recentRelaxedCount > 0
      ? 'RECENT_EXPOSURE_RELAXED'
      : longTermRelaxedCount > 0
        ? 'LONG_TERM_EXPOSURE_RELAXED'
        : null;

  const ordered = orderPicks(picks, rng, req.maxConsecutiveSameCategory, req.precedingCategories ?? []);
  return {
    picks: ordered,
    fallbackReason,
    relaxedCount: recentRelaxedCount,
    longTermRelaxedCount,
    unseenCount,
    familiarityImbalanceBps,
    matrix,
  };
}

export type GameSelectionMode =
  | 'CLASSIC'
  | 'TOPIC'
  | 'RANKED'
  | 'FRIEND_ROOM'
  | 'DAILY'
  | 'WRONG_REVIEW';

/**
 * Mode-aware wrapper enforcing D05 policies:
 * - DAILY: strips personal exposure so every player in the market receives identical fair questions.
 * - WRONG_REVIEW: intentionally allows previously missed questions (clears Layer 2 & 3 while keeping Layer 1).
 * - CLASSIC / TOPIC / RANKED / FRIEND_ROOM: full 4-layer selection with multiplayer familiarity balancing.
 */
export function selectQuestionsForMode(mode: GameSelectionMode, req: SelectionRequest): SelectionResult {
  if (mode === 'DAILY' || mode === 'WRONG_REVIEW') {
    const { recentExposure: _r, longTermSeenFamilies: _l, playerSeenCounts: _p, ...clean } = req;
    return selectQuestions(clean);
  }
  return selectQuestions(req);
}

/** Classic fallback: shift quota to adjacent difficulties when a tier is short (approved matrix only). */
export const CLASSIC_ADJACENT_FALLBACK: Record<Difficulty, Difficulty[]> = {
  EASY: ['NORMAL'],
  NORMAL: ['EASY', 'HARD'],
  HARD: ['NORMAL'],
};

/** Ranked default category weights (plan §03.1) and difficulty weights 40/45/15. */
export const RANKED_CATEGORY_WEIGHTS: Record<string, number> = {
  life: 20,
  geography: 15,
  science: 15,
  history_culture: 15,
  entertainment: 15,
  sports: 10,
  technology: 10,
};
export const RANKED_DIFFICULTY_WEIGHTS: Record<Difficulty, number> = { EASY: 40, NORMAL: 45, HARD: 15 };

/** Uniform option shuffle; returns display order of option IDs (shared by all players in a match). */
export function shuffleOptions(rng: Rng, optionIds: readonly string[]): string[] {
  return shuffleInPlace(rng, [...optionIds]);
}
