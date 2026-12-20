import type { DuelPhase } from './duel.logic';

/** The toss begins at the start of the server's leg break; the board never chooses a face or a deadline. */
export function duelCoinDeadline(phaseEndsAt: number | null, legBreakMs: number, flipMs: number) {
  if (phaseEndsAt === null || flipMs <= 0) return null;
  return phaseEndsAt - Math.max(0, legBreakMs - flipMs);
}

export function duelBeatKind(phase: DuelPhase, mine: boolean, coin: boolean) {
  if (phase === 'HANDOFF') return mine ? 'your-handoff' : 'their-handoff';
  if (phase === 'LEG_BREAK') return coin ? 'tiebreak' : 'leg';
  return 'none';
}
