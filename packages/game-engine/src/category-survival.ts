/**
 * Category Survival (逛三園) game state machine (Owner spec §23). Pure and deterministic: the realtime Durable Object
 * owns one state, feeds it player actions and clock ticks, and broadcasts the returned events. Clients never judge.
 *
 * Rules:
 * - Players take turns in a fixed random order. On your turn you name an item in the category before your timer ends.
 * - A valid, unused answer passes the turn and resets the timer for the next player.
 * - A duplicate or invalid answer is rejected but does NOT reset the timer; you may try again until time runs out.
 * - Timing out or passing eliminates you. Leaving a running game eliminates you.
 * - FIRST_OUT: the first elimination ends the game; that player loses and everyone else wins.
 * - LAST_SURVIVOR: play continues until one player remains; when two remain the game enters a FINAL DUEL.
 *
 * The state is plain JSON (no Sets or Maps) so it can be stored in Durable Object storage as is.
 */
import { judgeCategory, type CategoryIndex, type CategoryJudgement } from './category-bank';
import { shuffled, type Rng } from './rng';

export type CsOutcomeMode = 'FIRST_OUT' | 'LAST_SURVIVOR';
export type CsPhase = 'LOBBY' | 'CATEGORY_REVEAL' | 'TURN' | 'SETTLED' | 'CANCELLED';
export type CsEliminationReason = 'TIMEOUT' | 'PASS' | 'LEFT';

export const CS_TURN_SECONDS = [10, 15, 20, 30] as const;
export type CsTurnSeconds = (typeof CS_TURN_SECONDS)[number];

export interface CsSettings {
  /** A specific category id, or 'random' to let the server pick from playable banks. */
  categoryId: string;
  outcome: CsOutcomeMode;
  maxPlayers: number;
  turnSeconds: CsTurnSeconds;
  allowSpectators: boolean;
}

export interface CsLimits {
  minPlayers: number;
  maxPlayers: number;
  /** Category reveal animation window before the first turn. */
  revealMs: number;
  /** Rejected submissions allowed per turn before further ones are refused (not eliminated). */
  maxAttemptsPerTurn: number;
  /** Minimum gap between two submissions from the same player. */
  minSubmitGapMs: number;
  /** Hard cap on accepted answers per game; the game ends as a shared win if reached. */
  maxAcceptedAnswers: number;
}

export const DEFAULT_CS_LIMITS: CsLimits = {
  minPlayers: 2,
  maxPlayers: 8,
  revealMs: 3000,
  maxAttemptsPerTurn: 12,
  minSubmitGapMs: 250,
  maxAcceptedAnswers: 400,
};

export interface CsPlayer {
  id: string;
  alive: boolean;
  eliminatedReason: CsEliminationReason | null;
  /** Order of elimination, 1 = first out. */
  eliminatedOrder: number | null;
  accepted: number;
}

export interface CsAcceptedAnswer {
  playerId: string;
  answerId: string;
  canonical: string;
  atMs: number;
  /** Milliseconds the player used on that turn. */
  tookMs: number;
}

export interface CsState {
  phase: CsPhase;
  settings: CsSettings;
  categoryId: string | null;
  bankVersion: number | null;
  /** Turn order of player ids, fixed at start. */
  order: string[];
  players: CsPlayer[];
  turnIndex: number;
  turnStartedAt: number;
  turnDeadline: number;
  revealUntil: number;
  attemptsThisTurn: number;
  lastSubmitAt: Record<string, number>;
  usedAnswerIds: string[];
  accepted: CsAcceptedAnswer[];
  finalDuel: boolean;
  eliminations: number;
  settledReason: 'ELIMINATION' | 'LAST_SURVIVOR' | 'BANK_EXHAUSTED' | 'ANSWER_CAP' | null;
}

export type CsEvent =
  | { type: 'category_reveal'; categoryId: string; revealUntil: number; order: string[] }
  | { type: 'turn'; playerId: string; deadline: number; turnMs: number; finalDuel: boolean }
  | { type: 'accepted'; playerId: string; answerId: string; canonical: string; tookMs: number }
  | { type: 'rejected'; playerId: string; result: 'DUPLICATE' | 'INVALID'; reason?: string; canonical?: string }
  | { type: 'eliminated'; playerId: string; reason: CsEliminationReason }
  | { type: 'final_duel'; playerIds: [string, string] }
  | { type: 'settled'; reason: NonNullable<CsState['settledReason']>; placements: CsPlacement[] }
  | { type: 'cancelled' };

export interface CsPlacement {
  playerId: string;
  /** 1 = best. Tied players share a rank. */
  rank: number;
  won: boolean;
  accepted: number;
}

export type CsSubmitRefusal = 'NOT_RUNNING' | 'NOT_YOUR_TURN' | 'TOO_FAST' | 'TOO_MANY_ATTEMPTS';

export interface CsStep {
  state: CsState;
  events: CsEvent[];
  /** Present when a submission was refused before judging; nothing changed. */
  refused?: CsSubmitRefusal;
  judgement?: CategoryJudgement;
}

export function validateCsSettings(s: CsSettings, limits: CsLimits = DEFAULT_CS_LIMITS): string[] {
  const errs: string[] = [];
  if (!/^(random|[a-z0-9][a-z0-9-]{0,47})$/.test(s.categoryId)) errs.push('categoryId must be a slug or "random"');
  if (s.outcome !== 'FIRST_OUT' && s.outcome !== 'LAST_SURVIVOR')
    errs.push('outcome must be FIRST_OUT or LAST_SURVIVOR');
  if (!Number.isInteger(s.maxPlayers) || s.maxPlayers < limits.minPlayers || s.maxPlayers > limits.maxPlayers)
    errs.push(`maxPlayers must be ${limits.minPlayers}–${limits.maxPlayers}`);
  if (!(CS_TURN_SECONDS as readonly number[]).includes(s.turnSeconds))
    errs.push('turnSeconds must be 10, 15, 20 or 30');
  if (typeof s.allowSpectators !== 'boolean') errs.push('allowSpectators must be boolean');
  return errs;
}

export function createCsState(settings: CsSettings): CsState {
  return {
    phase: 'LOBBY',
    settings,
    categoryId: null,
    bankVersion: null,
    order: [],
    players: [],
    turnIndex: 0,
    turnStartedAt: 0,
    turnDeadline: 0,
    revealUntil: 0,
    attemptsThisTurn: 0,
    lastSubmitAt: {},
    usedAnswerIds: [],
    accepted: [],
    finalDuel: false,
    eliminations: 0,
    settledReason: null,
  };
}

const clone = (s: CsState): CsState => structuredClone(s);
const turnMs = (s: CsState) => s.settings.turnSeconds * 1000;
const alive = (s: CsState) => s.players.filter((p) => p.alive);
const player = (s: CsState, id: string) => s.players.find((p) => p.id === id);
export const currentPlayerId = (s: CsState): string | null =>
  s.phase === 'TURN' ? (s.order[s.turnIndex] ?? null) : null;

/** Start the game: fix the turn order and pin the bank version. */
export function startCs(
  prev: CsState,
  playerIds: string[],
  index: CategoryIndex,
  now: number,
  rng: Rng,
  limits: CsLimits = DEFAULT_CS_LIMITS,
): CsStep {
  if (prev.phase !== 'LOBBY') throw new Error('game already started');
  const errors = validateCsSettings(prev.settings, limits);
  if (errors.length) throw new Error(errors.join(', '));
  if (!index.size || (prev.settings.categoryId !== 'random' && prev.settings.categoryId !== index.categoryId))
    throw new Error('invalid category index');
  const unique = [...new Set(playerIds)];
  if (unique.length !== playerIds.length || unique.some((id) => !id.trim())) throw new Error('invalid player IDs');
  if (unique.length < limits.minPlayers || unique.length > Math.min(prev.settings.maxPlayers, limits.maxPlayers))
    throw new Error('player count out of range');
  const s = clone(prev);
  s.order = shuffled(rng, unique);
  s.players = s.order.map((id) => ({ id, alive: true, eliminatedReason: null, eliminatedOrder: null, accepted: 0 }));
  s.categoryId = index.categoryId;
  s.bankVersion = index.version;
  s.phase = 'CATEGORY_REVEAL';
  s.revealUntil = now + limits.revealMs;
  return {
    state: s,
    events: [{ type: 'category_reveal', categoryId: index.categoryId, revealUntil: s.revealUntil, order: s.order }],
  };
}

function beginTurn(s: CsState, index: number, now: number, events: CsEvent[]): void {
  s.phase = 'TURN';
  s.turnIndex = index;
  s.turnStartedAt = now;
  s.turnDeadline = now + turnMs(s);
  s.attemptsThisTurn = 0;
  events.push({
    type: 'turn',
    playerId: s.order[index]!,
    deadline: s.turnDeadline,
    turnMs: turnMs(s),
    finalDuel: s.finalDuel,
  });
}

function nextAliveIndex(s: CsState, from: number): number {
  for (let k = 1; k <= s.order.length; k++) {
    const i = (from + k) % s.order.length;
    if (player(s, s.order[i]!)!.alive) return i;
  }
  return -1;
}

function placements(s: CsState): CsPlacement[] {
  const alivePlayers = alive(s);
  if (s.settings.outcome === 'FIRST_OUT' && s.settledReason === 'ELIMINATION') {
    return s.players.map((p) => ({ playerId: p.id, rank: p.alive ? 1 : 2, won: p.alive, accepted: p.accepted }));
  }
  // LAST_SURVIVOR (or a shared end): survivors share rank 1, then the eliminated in reverse elimination order.
  const out = s.players.filter((p) => !p.alive).sort((a, b) => b.eliminatedOrder! - a.eliminatedOrder!);
  const res: CsPlacement[] = alivePlayers.map((p) => ({ playerId: p.id, rank: 1, won: true, accepted: p.accepted }));
  out.forEach((p, i) =>
    res.push({ playerId: p.id, rank: alivePlayers.length + i + 1, won: false, accepted: p.accepted }),
  );
  return res;
}

function settle(s: CsState, reason: NonNullable<CsState['settledReason']>, events: CsEvent[]): void {
  s.phase = 'SETTLED';
  s.settledReason = reason;
  events.push({ type: 'settled', reason, placements: placements(s) });
}

function eliminate(s: CsState, id: string, reason: CsEliminationReason, now: number, events: CsEvent[]): void {
  const p = player(s, id);
  if (!p || !p.alive) return;
  const wasTurn = currentPlayerId(s) === id;
  p.alive = false;
  p.eliminatedReason = reason;
  p.eliminatedOrder = ++s.eliminations;
  events.push({ type: 'eliminated', playerId: id, reason });
  const left = alive(s);
  if (s.settings.outcome === 'FIRST_OUT') return settle(s, 'ELIMINATION', events);
  if (left.length <= 1) return settle(s, 'LAST_SURVIVOR', events);
  if (left.length === 2 && !s.finalDuel) {
    s.finalDuel = true;
    events.push({ type: 'final_duel', playerIds: [left[0]!.id, left[1]!.id] });
  }
  if (s.phase === 'TURN' && wasTurn) beginTurn(s, nextAliveIndex(s, s.turnIndex), now, events);
}

/** Advance the clock: end the reveal, or eliminate the current player when their timer has run out. */
export function tickCs(prev: CsState, now: number): CsStep {
  if (prev.phase === 'CATEGORY_REVEAL' && now >= prev.revealUntil) {
    const s = clone(prev);
    const events: CsEvent[] = [];
    if (s.settings.outcome === 'LAST_SURVIVOR' && alive(s).length === 2 && !s.finalDuel) {
      s.finalDuel = true;
      const finalists = alive(s);
      events.push({ type: 'final_duel', playerIds: [finalists[0]!.id, finalists[1]!.id] });
    }
    beginTurn(s, 0, now, events);
    return { state: s, events };
  }
  if (prev.phase === 'TURN' && now >= prev.turnDeadline) {
    const s = clone(prev);
    const events: CsEvent[] = [];
    // The next turn starts from the deadline, not from a late tick, so a slow alarm never steals time.
    eliminate(s, currentPlayerId(s)!, 'TIMEOUT', s.turnDeadline, events);
    return { state: s, events };
  }
  return { state: prev, events: [] };
}

/** A player submits an answer on their turn. Submissions at or after the deadline count as a timeout. */
export function submitCs(
  prev: CsState,
  playerId: string,
  raw: string,
  index: CategoryIndex,
  now: number,
  limits: CsLimits = DEFAULT_CS_LIMITS,
): CsStep {
  if (prev.phase === 'TURN' && now >= prev.turnDeadline) return tickCs(prev, now);
  if (prev.phase !== 'TURN') return { state: prev, events: [], refused: 'NOT_RUNNING' };
  if (currentPlayerId(prev) !== playerId) return { state: prev, events: [], refused: 'NOT_YOUR_TURN' };
  if (index.categoryId !== prev.categoryId || index.version !== prev.bankVersion)
    throw new Error('bank version mismatch');
  const last = prev.lastSubmitAt[playerId];
  if (last !== undefined && now - last < limits.minSubmitGapMs) return { state: prev, events: [], refused: 'TOO_FAST' };
  if (prev.attemptsThisTurn >= limits.maxAttemptsPerTurn)
    return { state: prev, events: [], refused: 'TOO_MANY_ATTEMPTS' };

  const s = clone(prev);
  const events: CsEvent[] = [];
  s.lastSubmitAt[playerId] = now;
  const judgement = judgeCategory(raw, index, new Set(s.usedAnswerIds));
  if (judgement.kind === 'VALID') {
    const tookMs = now - s.turnStartedAt;
    s.usedAnswerIds.push(judgement.answerId);
    s.accepted.push({ playerId, answerId: judgement.answerId, canonical: judgement.canonical, atMs: now, tookMs });
    player(s, playerId)!.accepted++;
    events.push({ type: 'accepted', playerId, answerId: judgement.answerId, canonical: judgement.canonical, tookMs });
    if (s.usedAnswerIds.length >= index.size) settle(s, 'BANK_EXHAUSTED', events);
    else if (s.usedAnswerIds.length >= limits.maxAcceptedAnswers) settle(s, 'ANSWER_CAP', events);
    else beginTurn(s, nextAliveIndex(s, s.turnIndex), now, events);
  } else {
    s.attemptsThisTurn++;
    events.push(
      judgement.kind === 'DUPLICATE'
        ? { type: 'rejected', playerId, result: 'DUPLICATE', canonical: judgement.canonical }
        : { type: 'rejected', playerId, result: 'INVALID', reason: judgement.reason },
    );
  }
  return { state: s, events, judgement };
}

/** The current player gives up their turn and is eliminated. */
export function passCs(prev: CsState, playerId: string, now: number): CsStep {
  if (prev.phase === 'TURN' && now >= prev.turnDeadline) return tickCs(prev, now);
  if (prev.phase !== 'TURN') return { state: prev, events: [], refused: 'NOT_RUNNING' };
  if (currentPlayerId(prev) !== playerId) return { state: prev, events: [], refused: 'NOT_YOUR_TURN' };
  const s = clone(prev);
  const events: CsEvent[] = [];
  eliminate(s, playerId, 'PASS', now, events);
  return { state: s, events };
}

/** A player leaves. Before start this only matters to the room; during play it eliminates them. */
export function leaveCs(prev: CsState, playerId: string, now: number): CsStep {
  if (prev.phase !== 'TURN' && prev.phase !== 'CATEGORY_REVEAL') return { state: prev, events: [] };
  if (!player(prev, playerId)?.alive) return { state: prev, events: [] };
  // A departure cannot change the first loser after an authoritative deadline has already expired.
  if (prev.phase === 'TURN' && now >= prev.turnDeadline) {
    const timed = tickCs(prev, now);
    const left = leaveCs(timed.state, playerId, now);
    return { state: left.state, events: [...timed.events, ...left.events] };
  }
  const s = clone(prev);
  const events: CsEvent[] = [];
  if (s.phase === 'CATEGORY_REVEAL') {
    // Leaving during the reveal still counts; the first turn starts with the next alive player.
    eliminate(s, playerId, 'LEFT', now, events);
    if (s.phase === 'CATEGORY_REVEAL' && s.order[0] === playerId) {
      const first = nextAliveIndex(s, 0);
      s.order = [...s.order.slice(first), ...s.order.slice(0, first)];
    }
    return { state: s, events };
  }
  eliminate(s, playerId, 'LEFT', now, events);
  return { state: s, events };
}

/** Cancel before the game settles (host cancelled in the lobby, or the start failed). */
export function cancelCs(prev: CsState): CsStep {
  if (prev.phase === 'SETTLED' || prev.phase === 'CANCELLED') return { state: prev, events: [] };
  const s = clone(prev);
  s.phase = 'CANCELLED';
  return { state: s, events: [{ type: 'cancelled' }] };
}

/** What a client may see. Never includes the bank, unused answers or other players' rejected text. */
export function publicCsView(s: CsState) {
  return {
    phase: s.phase,
    settings: s.settings,
    categoryId: s.categoryId,
    order: s.order,
    players: s.players,
    currentPlayerId: currentPlayerId(s),
    turnDeadline: s.phase === 'TURN' ? s.turnDeadline : null,
    revealUntil: s.phase === 'CATEGORY_REVEAL' ? s.revealUntil : null,
    accepted: s.accepted.map(({ playerId, canonical, tookMs }) => ({ playerId, canonical, tookMs })),
    finalDuel: s.finalDuel,
    settledReason: s.settledReason,
    placements: s.phase === 'SETTLED' ? placements(s) : null,
  };
}
