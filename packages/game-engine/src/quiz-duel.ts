/**
 * 極限攻防 (Quiz Duel) V1 state machine: two players, typed answers, alternating turns with one chess clock each.
 * Pure and deterministic. The realtime Durable Object owns one state, feeds it judged actions and clock ticks, and
 * broadcasts the returned events. The server decides all time; clients never judge and never send a clock.
 *
 * Rules (Owner plan, 2026-12-18; every number comes from config.quizDuel and is pinned when the match starts):
 * - Each player starts every leg with `initialMs` on their own clock. Only the player whose turn it is loses time.
 * - A correct answer hands the turn to the opponent. A wrong answer costs `wrongPenaltyMs` and the player keeps
 *   answering the same question. A skip costs `skipPenaltyMs` and shows a new question without handing over.
 *   After `maxWrongPerQuestion` wrong answers the question is replaced at no extra cost.
 * - A player whose clock reaches zero loses the leg. Best of three swaps starters once, then uses a server coin at 1–1.
 * - Between turns and legs the clocks are paused (`handoffMs`, `legBreakMs`), so loading, animation and network
 *   delay of the hand-over never cost anyone time. A disconnect does not pause the clock.
 * - Each player has an own question stream. Streams are built from the plan in pairs of questions with the same
 *   difficulty and a similar answer length, so neither player keeps getting the long answers.
 * - Ranked topic pick (ADR 0037): every leg has its own pair of streams from that leg's topic (`legStreams`). A leg
 *   whose streams run out ends on the clocks and the next leg starts on its own topic.
 */
import { shuffled, type Rng } from './rng';

/** After the coin of the deciding leg lies still, how long both players look at it before the clocks run. */
export const COIN_REVEAL_MS = 2000;
/** Added before the coin toss, for the announcement of the deciding leg (the app's FINALE_MS). */
export const DECIDER_CALL_MS = 1000;

export interface DuelRules {
  initialMs: number;
  wrongPenaltyMs: number;
  skipPenaltyMs: number;
  maxWrongPerQuestion: number;
  legs: number;
  deciderMs?: number;
  coinFlipMs?: number;
  handoffMs: number;
  legBreakMs: number;
  /** characters an answer may carry around its key word (judgeKeyword); absent = exact answers only */
  keywordSlack?: number;
}

export type DuelPhase = 'HANDOFF' | 'TURN' | 'LEG_BREAK' | 'SETTLED';
export type DuelEndReason = 'LEGS' | 'FORFEIT' | 'OUT_OF_QUESTIONS';

export interface DuelPlayerStats {
  correct: number;
  wrong: number;
  skips: number;
  /** answers submitted (correct + wrong), the "real exchange" signal for rewards */
  submissions: number;
  /** questions shown to this player (exposure evidence) */
  shown: number;
  legsWon: number;
}

/** What the engine needs to know about one plan question to build fair streams. */
export interface DuelPoolQuestion {
  index: number;
  difficulty?: string | null;
  /** length of the canonical answer in Unicode scalars */
  answerLength: number;
}

export interface DuelState {
  /** Private until the deciding break. Heads belongs to the opening starter. */
  coin?: 'HEADS' | 'TAILS';
  rules: DuelRules;
  players: [string, string];
  /** plan question indices per player, in the order they are shown (the running leg's in a topic-pick match) */
  streams: Record<string, number[]>;
  /** topic-pick match: the streams of every leg; leg n starts on legStreams[n] */
  legStreams?: Record<string, number[]>[];
  /** highest plan index shown to either player so far (-1 before the first) */
  maxShown: number;
  /** next unused position in each stream */
  cursor: Record<string, number>;
  /** plan index currently shown to each player (null before their first turn) */
  current: Record<string, number | null>;
  wrongOnCurrent: number;
  leg: number;
  phase: DuelPhase;
  active: string;
  /** remaining ms on each clock, as of `turnStartedAt` for the active player */
  clocks: Record<string, number>;
  /** when the active clock started running (TURN only) */
  turnStartedAt: number;
  /** end of a pause (HANDOFF, LEG_BREAK) */
  phaseEndsAt: number;
  legWinners: (string | null)[];
  stats: Record<string, DuelPlayerStats>;
  winner: string | null;
  endReason: DuelEndReason | null;
  /** bumps on every visible change; clients send it back so a late action never hits a newer question */
  rev: number;
}

export type DuelEvent =
  | { type: 'TURN_START'; userId: string; leg: number; questionIndex: number; clockMs: number }
  | { type: 'HANDOFF'; from: string | null; to: string; leg: number; resumesAt: number; nextQuestionIndex: number }
  | { type: 'CORRECT'; userId: string; questionIndex: number; elapsedMs: number; clockMs: number }
  | { type: 'WRONG'; userId: string; questionIndex: number; penaltyMs: number; clockMs: number; attempts: number }
  | {
      type: 'SKIPPED';
      userId: string;
      questionIndex: number;
      penaltyMs: number;
      clockMs: number;
      reason: 'SKIP' | 'MAX_WRONG';
      nextQuestionIndex: number;
    }
  | { type: 'LEG_END'; leg: number; winner: string | null; loser: string | null; reason: 'CLOCK' | 'FORFEIT' | 'POOL' }
  | { type: 'LEG_BREAK'; nextLeg: number; first: string; resumesAt: number }
  | { type: 'MATCH_END'; winner: string | null; legsWon: Record<string, number>; reason: DuelEndReason };

export interface DuelStep {
  state: DuelState;
  events: DuelEvent[];
}

export class DuelError extends Error {
  constructor(
    public readonly code: 'NOT_YOUR_TURN' | 'STALE' | 'INVALID_STATE' | 'NOT_IN_MATCH',
    message: string,
  ) {
    super(message);
  }
}

export function validateDuelRules(r: DuelRules): string | null {
  if (!(r.initialMs >= 10_000 && r.initialMs <= 600_000)) return 'initialMs out of range';
  if (r.wrongPenaltyMs < 0 || r.wrongPenaltyMs >= r.initialMs) return 'wrongPenaltyMs out of range';
  if (r.skipPenaltyMs < 0 || r.skipPenaltyMs >= r.initialMs) return 'skipPenaltyMs out of range';
  if (!Number.isInteger(r.maxWrongPerQuestion) || r.maxWrongPerQuestion < 1) return 'maxWrongPerQuestion < 1';
  if (!Number.isInteger(r.legs) || r.legs < 1 || r.legs > 3) return 'legs must be 1..3';
  if (r.handoffMs < 0 || r.legBreakMs < 0) return 'pauses must be ≥ 0';
  if (r.keywordSlack !== undefined && (!Number.isInteger(r.keywordSlack) || r.keywordSlack < 0 || r.keywordSlack > 20))
    return 'keywordSlack must be 0..20';
  return null;
}

/**
 * Split the plan into two streams. The plan is read in order in windows of `window` questions; inside a window the
 * questions are grouped by difficulty, sorted by answer length and paired with their neighbour, and each pair is
 * split between the players at random (pair order shuffled inside the window). A question that finds no partner in
 * its window waits for the next one; one still alone at the end is dropped (never shown). Reading the plan in order
 * keeps the shown questions close to a prefix of the plan, so settlement can record exposure as "the first N".
 */
export function buildDuelStreams(pool: DuelPoolQuestion[], players: [string, string], rng: Rng, window = 8) {
  const streams: Record<string, number[]> = { [players[0]]: [], [players[1]]: [] };
  const ordered = [...pool].sort((a, b) => a.index - b.index);
  let buffer: DuelPoolQuestion[] = [];
  const flush = () => {
    const byDifficulty = new Map<string, DuelPoolQuestion[]>();
    for (const q of buffer) {
      const k = q.difficulty ?? '';
      byDifficulty.set(k, [...(byDifficulty.get(k) ?? []), q]);
    }
    const pairs: [number, number][] = [];
    const left: DuelPoolQuestion[] = [];
    for (const k of [...byDifficulty.keys()].sort()) {
      const list = [...byDifficulty.get(k)!].sort((a, b) => a.answerLength - b.answerLength || a.index - b.index);
      for (let i = 0; i + 1 < list.length; i += 2) pairs.push([list[i]!.index, list[i + 1]!.index]);
      if (list.length % 2 === 1) left.push(list[list.length - 1]!);
    }
    for (const [a, b] of shuffled(rng, pairs)) {
      const flip = (rng.nextUint32() & 1) === 1;
      streams[players[0]]!.push(flip ? b : a);
      streams[players[1]]!.push(flip ? a : b);
    }
    buffer = left;
  };
  for (const q of ordered) {
    buffer.push(q);
    if (buffer.length >= window) flush();
  }
  flush();
  return streams;
}

/** Plan positions shown so far, as one count for settlement: everything up to the furthest question shown. */
export function duelExposure(s: DuelState): number {
  return s.maxShown + 1;
}

/**
 * Topic-pick match: one pair of streams per leg, each built from the plan questions of that leg only.
 * `legOf(q)` is the leg a plan question belongs to.
 */
export function buildDuelLegStreams(
  pool: (DuelPoolQuestion & { leg: number })[],
  players: [string, string],
  legs: number,
  rng: Rng,
): Record<string, number[]>[] {
  return Array.from({ length: legs }, (_, leg) =>
    buildDuelStreams(
      pool.filter((q) => q.leg === leg),
      players,
      rng,
    ),
  );
}

/** Questions shown to either player. */
export function duelShownCount(s: DuelState): number {
  return s.players.reduce((n, u) => n + s.stats[u]!.shown, 0);
}

const other = (s: DuelState, userId: string) => (s.players[0] === userId ? s.players[1] : s.players[0]);
const firstOfLeg = (s: DuelState, leg: number) => s.players[leg % 2]!;
const emptyStats = (): DuelPlayerStats => ({ correct: 0, wrong: 0, skips: 0, submissions: 0, shown: 0, legsWon: 0 });

export function createDuelState(p: {
  rules: DuelRules;
  coin?: 'HEADS' | 'TAILS';
  players: [string, string];
  streams?: Record<string, number[]>;
  /** topic-pick match: one pair of streams per leg (replaces `streams`) */
  legStreams?: Record<string, number[]>[];
  now: number;
}): DuelStep {
  const err = validateDuelRules(p.rules);
  if (err) throw new DuelError('INVALID_STATE', err);
  if (p.players[0] === p.players[1]) throw new DuelError('INVALID_STATE', 'two different players are needed');
  if (p.legStreams && p.legStreams.length !== p.rules.legs)
    throw new DuelError('INVALID_STATE', 'one pair of streams is needed for every leg');
  const first = p.legStreams?.[0] ?? p.streams ?? {};
  const s: DuelState = {
    rules: { ...p.rules },
    ...(p.coin ? { coin: p.coin } : {}),
    players: [...p.players],
    streams: {
      [p.players[0]]: [...(first[p.players[0]] ?? [])],
      [p.players[1]]: [...(first[p.players[1]] ?? [])],
    },
    ...(p.legStreams
      ? {
          legStreams: p.legStreams.map((l) => ({
            [p.players[0]]: [...(l[p.players[0]] ?? [])],
            [p.players[1]]: [...(l[p.players[1]] ?? [])],
          })),
        }
      : {}),
    maxShown: -1,
    cursor: { [p.players[0]]: 0, [p.players[1]]: 0 },
    current: { [p.players[0]]: null, [p.players[1]]: null },
    wrongOnCurrent: 0,
    leg: 0,
    phase: 'HANDOFF',
    active: p.players[0],
    clocks: { [p.players[0]]: p.rules.initialMs, [p.players[1]]: p.rules.initialMs },
    turnStartedAt: 0,
    phaseEndsAt: p.now + p.rules.handoffMs,
    legWinners: [],
    stats: { [p.players[0]]: emptyStats(), [p.players[1]]: emptyStats() },
    winner: null,
    endReason: null,
    rev: 0,
  };
  const events: DuelEvent[] = [];
  if (!assignNext(s, s.active)) return finish(s, null, 'OUT_OF_QUESTIONS', events);
  events.push({
    type: 'HANDOFF',
    from: null,
    to: s.active,
    leg: 0,
    resumesAt: s.phaseEndsAt,
    nextQuestionIndex: s.current[s.active]!,
  });
  s.rev++;
  return { state: s, events };
}

/** Puts the next stream question in front of `userId`; false when the stream is used up. */
function assignNext(s: DuelState, userId: string): boolean {
  const pos = s.cursor[userId]!;
  const q = s.streams[userId]![pos];
  if (q === undefined) return false;
  s.cursor[userId] = pos + 1;
  s.current[userId] = q;
  s.wrongOnCurrent = 0;
  s.stats[userId]!.shown++;
  if (q > s.maxShown) s.maxShown = q;
  return true;
}

/** Remaining ms on a player's clock at `now` (the active clock runs only during TURN). */
export function duelClock(s: DuelState, userId: string, now: number): number {
  const base = s.clocks[userId] ?? 0;
  if (s.phase !== 'TURN' || s.active !== userId) return base;
  return Math.max(0, base - Math.max(0, now - s.turnStartedAt));
}

/** Charge the active clock up to `now` and restart its running segment there. */
function charge(s: DuelState, now: number, penaltyMs = 0): number {
  const left = Math.max(0, duelClock(s, s.active, now) - penaltyMs);
  s.clocks[s.active] = left;
  s.turnStartedAt = now;
  return left;
}

function finish(s: DuelState, winner: string | null, reason: DuelEndReason, events: DuelEvent[]): DuelStep {
  s.phase = 'SETTLED';
  s.winner = winner;
  s.endReason = reason;
  s.rev++;
  events.push({
    type: 'MATCH_END',
    winner,
    legsWon: Object.fromEntries(s.players.map((u) => [u, s.stats[u]!.legsWon])),
    reason,
  });
  return { state: s, events };
}

function matchWinner(s: DuelState): string | null {
  const [a, b] = s.players;
  const wa = s.stats[a]!.legsWon;
  const wb = s.stats[b]!.legsWon;
  return wa === wb ? null : wa > wb ? a : b;
}

function endLeg(
  s: DuelState,
  winner: string | null,
  reason: 'CLOCK' | 'FORFEIT' | 'POOL',
  now: number,
  events: DuelEvent[],
): DuelStep {
  s.legWinners.push(winner);
  if (winner) s.stats[winner]!.legsWon++;
  events.push({ type: 'LEG_END', leg: s.leg, winner, loser: winner ? other(s, winner) : null, reason });
  // one plan for the whole match: a used-up plan ends it. A topic-pick leg has its own streams, so the next leg goes on.
  if (reason === 'POOL' && !s.legStreams) return finish(s, matchWinner(s), 'OUT_OF_QUESTIONS', events);
  if (s.leg + 1 >= s.rules.legs || (s.rules.legs === 3 && winner && s.stats[winner]!.legsWon === 2))
    return finish(s, matchWinner(s), 'LEGS', events);
  s.leg++;
  s.phase = 'LEG_BREAK';
  const deciding = s.leg === 2;
  s.active = deciding && s.coin === 'TAILS' ? s.players[1] : firstOfLeg(s, s.leg);
  for (const u of s.players) {
    s.clocks[u] = deciding ? (s.rules.deciderMs ?? s.rules.initialMs) : s.rules.initialMs;
    // an unanswered question stays unanswered; every leg starts on a fresh question
    s.current[u] = null;
    const legStream = s.legStreams?.[s.leg]?.[u];
    if (legStream) {
      s.streams[u] = [...legStream];
      s.cursor[u] = 0;
    }
  }
  s.wrongOnCurrent = 0;
  s.phaseEndsAt =
    now +
    Math.max(s.rules.legBreakMs, deciding && s.rules.coinFlipMs ? s.rules.coinFlipMs + COIN_REVEAL_MS : 0) +
    (deciding ? DECIDER_CALL_MS : 0);
  s.rev++;
  events.push({ type: 'LEG_BREAK', nextLeg: s.leg, first: s.active, resumesAt: s.phaseEndsAt });
  return { state: s, events };
}

/** Leg decided because the active player's stream ran out: the larger remaining clock wins, equal is a draw. */
function poolExhausted(s: DuelState, now: number, events: DuelEvent[]): DuelStep {
  const [a, b] = s.players;
  const ca = duelClock(s, a, now);
  const cb = duelClock(s, b, now);
  return endLeg(s, ca === cb ? null : ca > cb ? a : b, 'POOL', now, events);
}

function startTurn(s: DuelState, now: number, events: DuelEvent[]): DuelStep {
  if (s.current[s.active] === null && !assignNext(s, s.active)) return poolExhausted(s, now, events);
  s.phase = 'TURN';
  s.turnStartedAt = now;
  s.rev++;
  events.push({
    type: 'TURN_START',
    userId: s.active,
    leg: s.leg,
    questionIndex: s.current[s.active]!,
    clockMs: s.clocks[s.active]!,
  });
  return { state: s, events };
}

function guard(s: DuelState, userId: string, rev: number) {
  if (!s.players.includes(userId)) throw new DuelError('NOT_IN_MATCH', 'not in this duel');
  if (s.phase !== 'TURN') throw new DuelError('INVALID_STATE', 'no turn is running');
  if (s.active !== userId) throw new DuelError('NOT_YOUR_TURN', 'it is the other player’s turn');
  if (rev !== s.rev) throw new DuelError('STALE', 'stale action');
}

/** A judged typed answer from the active player. Time is charged first, so a late correct answer still loses. */
export function answerDuel(s0: DuelState, userId: string, rev: number, correct: boolean, now: number): DuelStep {
  const s = structuredClone(s0);
  guard(s, userId, rev);
  const events: DuelEvent[] = [];
  const elapsed = Math.max(0, now - s.turnStartedAt);
  const left = charge(s, now);
  if (left <= 0) return endLeg(s, other(s, userId), 'CLOCK', now, events);
  const st = s.stats[userId]!;
  const q = s.current[userId]!;
  st.submissions++;
  if (correct) {
    st.correct++;
    events.push({ type: 'CORRECT', userId, questionIndex: q, elapsedMs: elapsed, clockMs: left });
    const to = other(s, userId);
    s.current[userId] = null;
    s.active = to;
    if (!assignNext(s, to)) return poolExhausted(s, now, events);
    s.phase = 'HANDOFF';
    s.phaseEndsAt = now + s.rules.handoffMs;
    s.rev++;
    events.push({
      type: 'HANDOFF',
      from: userId,
      to,
      leg: s.leg,
      resumesAt: s.phaseEndsAt,
      nextQuestionIndex: s.current[to]!,
    });
    return { state: s, events };
  }
  st.wrong++;
  s.wrongOnCurrent++;
  const afterPenalty = charge(s, now, s.rules.wrongPenaltyMs);
  events.push({
    type: 'WRONG',
    userId,
    questionIndex: q,
    penaltyMs: s.rules.wrongPenaltyMs,
    clockMs: afterPenalty,
    attempts: s.wrongOnCurrent,
  });
  if (afterPenalty <= 0) return endLeg(s, other(s, userId), 'CLOCK', now, events);
  if (s.wrongOnCurrent >= s.rules.maxWrongPerQuestion) return replace(s, userId, q, 0, 'MAX_WRONG', now, events);
  s.rev++;
  return { state: s, events };
}

/** The active player gives up the current question for a new one and keeps the turn. */
export function skipDuel(s0: DuelState, userId: string, rev: number, now: number): DuelStep {
  const s = structuredClone(s0);
  guard(s, userId, rev);
  const events: DuelEvent[] = [];
  const q = s.current[userId]!;
  s.stats[userId]!.skips++;
  const left = charge(s, now, s.rules.skipPenaltyMs);
  if (left <= 0) {
    events.push({
      type: 'SKIPPED',
      userId,
      questionIndex: q,
      penaltyMs: s.rules.skipPenaltyMs,
      clockMs: 0,
      reason: 'SKIP',
      nextQuestionIndex: -1,
    });
    return endLeg(s, other(s, userId), 'CLOCK', now, events);
  }
  return replace(s, userId, q, s.rules.skipPenaltyMs, 'SKIP', now, events);
}

function replace(
  s: DuelState,
  userId: string,
  q: number,
  penaltyMs: number,
  reason: 'SKIP' | 'MAX_WRONG',
  now: number,
  events: DuelEvent[],
): DuelStep {
  if (!assignNext(s, userId)) return poolExhausted(s, now, events);
  s.rev++;
  events.push({
    type: 'SKIPPED',
    userId,
    questionIndex: q,
    penaltyMs,
    clockMs: s.clocks[userId]!,
    reason,
    nextQuestionIndex: s.current[userId]!,
  });
  return { state: s, events };
}

/** Clock-driven transitions; call from the DO alarm. Idempotent for a given `now`. */
export function tickDuel(s0: DuelState, now: number): DuelStep {
  if (s0.phase === 'SETTLED') return { state: s0, events: [] };
  const s = structuredClone(s0);
  const events: DuelEvent[] = [];
  if ((s.phase === 'HANDOFF' || s.phase === 'LEG_BREAK') && now >= s.phaseEndsAt) return startTurn(s, now, events);
  if (s.phase === 'TURN' && duelClock(s, s.active, now) <= 0) {
    // the clock ran out at turnStartedAt + remaining, not at the (possibly late) alarm time
    const outAt = s.turnStartedAt + s.clocks[s.active]!;
    s.clocks[s.active] = 0;
    return endLeg(s, other(s, s.active), 'CLOCK', outAt, events);
  }
  return { state: s0, events: [] };
}

/** When the DO should wake next (end of a pause or of the active clock). */
export function nextDuelAlarm(s: DuelState): number | null {
  if (s.phase === 'SETTLED') return null;
  if (s.phase === 'TURN') return s.turnStartedAt + (s.clocks[s.active] ?? 0);
  return s.phaseEndsAt;
}

/**
 * A player leaves for good (or is forfeited after the reconnect grace): they lose the running leg and every leg
 * not yet played.
 */
export function forfeitDuel(s0: DuelState, userId: string, now: number): DuelStep {
  if (s0.phase === 'SETTLED' || !s0.players.includes(userId)) return { state: s0, events: [] };
  const s = structuredClone(s0);
  const events: DuelEvent[] = [];
  const winner = other(s, userId);
  if (s.phase === 'TURN') charge(s, now);
  while (s.legWinners.length < s.rules.legs && s.stats[winner]!.legsWon < 2) {
    s.legWinners.push(winner);
    s.stats[winner]!.legsWon++;
    events.push({ type: 'LEG_END', leg: s.legWinners.length - 1, winner, loser: userId, reason: 'FORFEIT' });
  }
  return finish(s, winner, 'FORFEIT', events);
}

/** What both players may see. Never contains answer keys; the room adds the question payloads. */
export function publicDuelView(s: DuelState, now: number) {
  return {
    rev: s.rev,
    phase: s.phase,
    leg: s.leg,
    legs: s.rules.legs,
    ...(s.leg === 2 && s.coin ? { coin: s.coin } : {}),
    active: s.active,
    phaseEndsAt: s.phase === 'TURN' ? null : s.phaseEndsAt,
    turnStartedAt: s.phase === 'TURN' ? s.turnStartedAt : null,
    clocks: Object.fromEntries(s.players.map((u) => [u, duelClock(s, u, now)])),
    current: { ...s.current },
    wrongOnCurrent: s.wrongOnCurrent,
    legWinners: [...s.legWinners],
    legsWon: Object.fromEntries(s.players.map((u) => [u, s.stats[u]!.legsWon])),
    rules: { ...s.rules },
    winner: s.winner,
    endReason: s.endReason,
  };
}
