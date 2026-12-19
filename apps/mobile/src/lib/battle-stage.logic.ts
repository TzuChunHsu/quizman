/**
 * Pure rules for the 1v1 battle stage: where the rope sits, which tug-of-war corgi is shown, and which result ribbon
 * closes the match. Presentation only; scores come from server envelopes.
 */

export type TugMood = 'even' | 'leading' | 'sweating' | 'comeback';

/** My share of the two scores, kept off the very ends so both sides stay visible (0.5 before anyone scores). */
export function ropeShare(mine: number, theirs: number): number {
  const sum = mine + theirs;
  if (sum <= 0) return 0.5;
  return Math.max(0.08, Math.min(0.92, mine / sum));
}

/** The corgi pulls for me: fired up right after I overtake, smug ahead, sweating behind, steady when close. */
export function tugMood(share: number, overtookNow: boolean): TugMood {
  if (overtookNow) return 'comeback';
  if (share >= 0.56) return 'leading';
  if (share <= 0.44) return 'sweating';
  return 'even';
}

export type ResultOutcome = 'win' | 'lose' | 'draw';

export const RESULT_VERDICT: Record<ResultOutcome, string> = { win: '勝利', lose: '惜敗', draw: '平手' };

/** The ribbon for a completed match, or null for an aborted or no-contest one (no verdict to show). */
export function resultOutcome(completed: boolean, tied: boolean, myRank: number | undefined): ResultOutcome | null {
  if (!completed || myRank === undefined) return null;
  if (tied) return 'draw';
  return myRank === 1 ? 'win' : 'lose';
}

/** Whole seconds left in a countdown that started at `startedAt` (never below 1 while it runs). */
export function countdownLeft(startedAt: number, now: number, totalMs: number): number {
  return Math.max(1, Math.ceil((totalMs - Math.max(0, now - startedAt)) / 1000));
}
