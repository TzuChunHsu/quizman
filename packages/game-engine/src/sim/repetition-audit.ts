/**
 * Anti-repetition audit (V5 Part D, takeover §9). Drives the production selector (selectQuestionsForMode) through
 * many consecutive sessions with evolving exposure state and measures what players would actually notice.
 * Numbers are MODEL outputs on a synthetic pool, not player data.
 *
 * Solo audit: one player plays `sessions` runs of `perSession` questions. After each run the picks become recent
 * (Layer 2, bounded window) and long-term seen (Layer 3), exactly as reveal-time recording would do.
 *
 * Room audit: `players` participants, each having seen a random share of the pool, play one room. Compares the
 * familiarity imbalance of the balanced selector with a naive selector that ignores who has seen what.
 */
import { seededRng, shuffled, type Rng } from '../rng';
import { selectQuestionsForMode, type Candidate, type GameSelectionMode } from '../selection';
import { DIFFICULTIES, type Difficulty } from '../types';

export interface PoolShape {
  categories: number;
  /** fact families per category and difficulty */
  familiesPerCell: number;
  /** variants (rewordings) per family */
  variantsPerFamily: number;
}

export function syntheticPool(shape: PoolShape): Candidate[] {
  const out: Candidate[] = [];
  for (let c = 0; c < shape.categories; c++)
    for (const d of DIFFICULTIES)
      for (let f = 0; f < shape.familiesPerCell; f++)
        for (let v = 0; v < shape.variantsPerFamily; v++) {
          const fam = `c${c}-${d}-f${f}`;
          out.push({
            questionId: `${fam}-q${v}`,
            variantId: `${fam}-v${v}`,
            factFamilyId: fam,
            difficulty: d,
            category: `c${c}`,
          });
        }
  return out;
}

export interface SoloAuditOptions {
  pool: Candidate[];
  sessions: number;
  perSession: number;
  difficultyQuota: Partial<Record<Difficulty, number>>;
  maxPerCategory?: number;
  /** recent window in exposures (Layer 2), CMS default 200 */
  recentWindow: number;
  /** honour Layer 3 (flags.longTermExposure) */
  longTerm: boolean;
  mode?: GameSelectionMode;
  seed: number;
}

export interface SoloAuditReport {
  sessions: number;
  families: number;
  /** repeats inside one session: must be 0 */
  sameSessionExactRepeats: number;
  sameSessionFamilyRepeats: number;
  /**
   * The first session that showed a family again, and the latest it could possibly happen given the difficulty quota:
   * min over difficulties of floor(families of d / quota of d) + 1.
   */
  firstRepeatSession: number | null;
  latestPossibleFirstRepeatSession: number;
  /** a pick from the recent window although that difficulty still had enough families outside it */
  recentWindowViolations: number;
  fallback: { none: number; longTermRelaxed: number; recentRelaxed: number };
  /** share of picks that were never seen before, and the most the quota allows */
  unseenShare: number;
  maxUnseenShare: number;
}

export function auditSolo(o: SoloAuditOptions): SoloAuditReport {
  const rng = seededRng(o.seed);
  const families = new Set(o.pool.map((c) => c.factFamilyId));
  const perDifficulty = new Map<Difficulty, Set<string>>();
  for (const c of o.pool) {
    if (!perDifficulty.has(c.difficulty)) perDifficulty.set(c.difficulty, new Set());
    perDifficulty.get(c.difficulty)!.add(c.factFamilyId);
  }
  const demanded = DIFFICULTIES.filter((d) => (o.difficultyQuota[d] ?? 0) > 0);
  const latest = Math.min(
    ...demanded.map((d) => Math.floor((perDifficulty.get(d)?.size ?? 0) / o.difficultyQuota[d]!) + 1),
  );
  const maxUnseen = demanded.reduce(
    (sum, d) => sum + Math.min(perDifficulty.get(d)?.size ?? 0, o.sessions * o.difficultyQuota[d]!),
    0,
  );
  const seen = new Set<string>();
  const recent: string[] = []; // family ids, newest last
  const report: SoloAuditReport = {
    sessions: o.sessions,
    families: families.size,
    sameSessionExactRepeats: 0,
    sameSessionFamilyRepeats: 0,
    firstRepeatSession: null,
    latestPossibleFirstRepeatSession: latest,
    recentWindowViolations: 0,
    fallback: { none: 0, longTermRelaxed: 0, recentRelaxed: 0 },
    unseenShare: 0,
    maxUnseenShare: maxUnseen / (o.sessions * o.perSession),
  };
  let unseenPicks = 0;
  for (let s = 1; s <= o.sessions; s++) {
    const recentExposure = new Map<string, number>();
    recent.forEach((fam, i) => recentExposure.set(fam, i + 1));
    const r = selectQuestionsForMode(o.mode ?? 'CLASSIC', {
      candidates: o.pool,
      count: o.perSession,
      difficultyQuota: o.difficultyQuota,
      maxPerCategory: o.maxPerCategory,
      recentExposure,
      longTermSeenFamilies: o.longTerm ? seen : undefined,
      rng,
    });
    const ids = r.picks.map((p) => p.questionId);
    const fams = r.picks.map((p) => p.factFamilyId);
    report.sameSessionExactRepeats += ids.length - new Set(ids).size;
    report.sameSessionFamilyRepeats += fams.length - new Set(fams).size;
    if (fams.some((f) => seen.has(f)) && report.firstRepeatSession === null) report.firstRepeatSession = s;
    // Within a difficulty, a pick from the recent window is a violation while enough families outside it remain.
    const recentSet = new Set(recent);
    for (const d of demanded) {
      const outside = [...(perDifficulty.get(d) ?? [])].filter((f) => !recentSet.has(f)).length;
      if (outside >= o.difficultyQuota[d]!)
        report.recentWindowViolations += r.picks.filter(
          (p) => p.difficulty === d && recentSet.has(p.factFamilyId),
        ).length;
    }
    unseenPicks += fams.filter((f) => !seen.has(f)).length;
    if (r.fallbackReason === null) report.fallback.none++;
    else if (r.fallbackReason === 'LONG_TERM_EXPOSURE_RELAXED') report.fallback.longTermRelaxed++;
    else report.fallback.recentRelaxed++;
    for (const f of fams) {
      seen.add(f);
      const at = recent.indexOf(f);
      if (at >= 0) recent.splice(at, 1);
      recent.push(f);
    }
    while (recent.length > o.recentWindow) recent.shift();
  }
  report.unseenShare = unseenPicks / (o.sessions * o.perSession);
  return report;
}

export interface RoomAuditOptions {
  pool: Candidate[];
  players: number;
  /** share of the pool each player has already seen */
  seenShare: number;
  perRoom: number;
  difficultyQuota: Partial<Record<Difficulty, number>>;
  rooms: number;
  seed: number;
}

export interface RoomAuditReport {
  rooms: number;
  balancedImbalanceBps: number;
  naiveImbalanceBps: number;
  /** picks nobody in the room had seen */
  balancedUnseenShare: number;
  naiveUnseenShare: number;
}

function imbalanceBps(picks: Candidate[], counts: Map<string, number>, n: number) {
  let sum = 0;
  for (const p of picks) {
    const seen = counts.get(p.factFamilyId) ?? 0;
    if (seen > 0 && seen < n) sum += Math.round((Math.min(seen, n - seen) / (n / 2)) * 10_000);
  }
  return picks.length ? sum / picks.length : 0;
}

export function auditRooms(o: RoomAuditOptions): RoomAuditReport {
  const rng: Rng = seededRng(o.seed);
  const families = [...new Set(o.pool.map((c) => c.factFamilyId))];
  let balanced = 0;
  let naive = 0;
  let balancedUnseen = 0;
  let naiveUnseen = 0;
  for (let r = 0; r < o.rooms; r++) {
    const counts = new Map<string, number>();
    for (let p = 0; p < o.players; p++)
      for (const f of shuffled(rng, families).slice(0, Math.round(families.length * o.seenShare)))
        counts.set(f, (counts.get(f) ?? 0) + 1);
    const base = {
      candidates: o.pool,
      count: o.perRoom,
      difficultyQuota: o.difficultyQuota,
      playerCount: o.players,
      rng,
    };
    const b = selectQuestionsForMode('FRIEND_ROOM', { ...base, playerSeenCounts: counts });
    const n = selectQuestionsForMode('FRIEND_ROOM', base);
    balanced += imbalanceBps(b.picks, counts, o.players);
    naive += imbalanceBps(n.picks, counts, o.players);
    balancedUnseen += b.picks.filter((p) => !counts.get(p.factFamilyId)).length;
    naiveUnseen += n.picks.filter((p) => !counts.get(p.factFamilyId)).length;
  }
  return {
    rooms: o.rooms,
    balancedImbalanceBps: Math.round(balanced / o.rooms),
    naiveImbalanceBps: Math.round(naive / o.rooms),
    balancedUnseenShare: balancedUnseen / (o.rooms * o.perRoom),
    naiveUnseenShare: naiveUnseen / (o.rooms * o.perRoom),
  };
}
