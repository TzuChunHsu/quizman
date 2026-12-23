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

/** How long the coin is in the air; the time before that shows who has which face. */
export const COIN_FLIGHT_MS = 2200;
/** How long the server leaves the coin lying before the leg starts (packages/game-engine COIN_REVEAL_MS). */
export const COIN_REVEAL_MS = 2000;

export type CoinStep = 'stakes' | 'flying' | 'landed';
export const coinStep = (now: number, landsAt: number): CoinStep =>
  now >= landsAt ? 'landed' : now >= landsAt - COIN_FLIGHT_MS ? 'flying' : 'stakes';

/** Which face each player has: the face that came up is the starter's, the other one the opponent's. */
export function coinSides(face: 'HEADS' | 'TAILS', winner: string, mine: string, _theirs: string) {
  const other = face === 'HEADS' ? 'TAILS' : 'HEADS';
  return winner === mine
    ? { mine: face, theirs: other as 'HEADS' | 'TAILS' }
    : { mine: other as 'HEADS' | 'TAILS', theirs: face };
}
