/**
 * The one line over 「再排一場」 and 「再挑戰」 (Owner 2026-12-31): what the next game could bring. Built only from numbers the
 * server already sent; when nothing is close there is no line at all.
 */
import { nextTierName, rankMove, type RatingReceipt } from './ranked-result.logic';

const MAX_WINS_AWAY = 3;

export function rankedReason(r: RatingReceipt): string | null {
  const streak = r.streak ?? 0;
  const run = streak >= 2 ? `${streak} 連勝中` : '';
  const { pointsToNext, tier } = r.after;
  const name = nextTierName(tier);
  // points depend on the opponent, so a promotion is never promised
  if (r.winPoints && pointsToNext !== null && pointsToNext > 0 && name) {
    const wins = Math.ceil(pointsToNext / r.winPoints);
    if (wins <= MAX_WINS_AWAY) {
      const goal = wins === 1 ? `再贏一場就有機會升${name}` : `大約再贏 ${wins} 場升${name}`;
      return run ? `${run}，${goal}` : goal;
    }
  }
  if (run) return streak === 2 ? `${run}，再贏一場開始有連勝加分` : `${run}，再贏一場！`;
  if (rankMove(r.before, r.after) === 'TIER_DOWN') return '贏回來，段位就回來';
  return r.parts.some((p) => p.code === 'CLOSE') ? '只差一點就贏了' : null;
}

/** A friend-room game lost by less than one question. */
export function closeLossReason(mine: number, best: number, questionScore: number): string | null {
  const gap = best - mine;
  return gap > 0 && questionScore > 0 && gap <= questionScore ? `只差 ${gap.toLocaleString('zh-TW')} 分` : null;
}

/** Solo: the next star, or a clean sheet, when at most two answers were missing. */
export function soloReason(correct: number, total: number, starTargets: readonly number[]): string | null {
  if (correct >= total) return null;
  const star = starTargets.findIndex((at) => at > correct);
  if (star >= 0) {
    const missing = starTargets[star]! - correct;
    return missing <= 2 ? `再多對 ${missing} 題就有 ${star + 1} 星` : null;
  }
  return total - correct <= 1 ? `再多對 ${total - correct} 題就全對` : null;
}
