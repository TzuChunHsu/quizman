/**
 * 決勝時刻 (Owner 2026-12-31): when the last question or the deciding round is announced, and when a win counts as a
 * comeback. The server fixes every time and score; this only reads them.
 */
import type { RevealedPlayer } from './gameplay-feedback.logic';

/** The announcement's length. The server leaves FINALE_INTRO_MS for it, so it never covers a running clock. */
export const FINALE_MS = 1000;

/** How long after `now` the announcement starts so that it ends as the last question opens; null: too late for it. */
export function finaleDelay(now: number, nextAt: number | undefined): number | null {
  if (nextAt === undefined || !Number.isFinite(nextAt)) return null;
  const left = nextAt - now;
  // half an announcement is worse than none
  return left < FINALE_MS * 0.6 ? null : Math.max(0, left - FINALE_MS);
}

/** Alone in first place after the last question, and not even level with the leader before it. */
export function quizComeback(results: readonly RevealedPlayer[], meId: string | undefined): boolean {
  const mine = results.find((x) => x.userId === meId);
  const others = results.filter((x) => x.userId !== meId);
  if (!mine || !others.length) return false;
  return others.every((x) => mine.total > x.total) && others.some((x) => x.total - x.points > mine.total - mine.points);
}

/** Lost the first round, won the match by rounds. A rival who left gives no comeback. */
export function duelComeback(
  d: { winner: string | null; endReason: string | null; legWinners: readonly (string | null)[] },
  meId: string | undefined,
): boolean {
  const first = d.legWinners[0];
  return !!meId && d.winner === meId && !!first && first !== meId && d.endReason !== 'FORFEIT';
}

/** A solo game has no rival to overtake: its big finish is a clean sheet, or a star won on the very last answer. */
export function soloFinish(
  lastCorrect: boolean,
  correct: number,
  total: number,
  starTargets: readonly number[],
): string | null {
  if (!lastCorrect || total < 2) return null;
  if (correct >= total) return '全部答對！';
  const star = starTargets.indexOf(correct);
  return star < 0 ? null : star === 0 ? '壓線過關！' : `壓線 ${star + 1} 星！`;
}
