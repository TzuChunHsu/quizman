/**
 * Category Survival (逛三園) V2 game state machine (Owner spec §23 + V5 Part A).
 * Pure and deterministic: the realtime Durable Object owns one state, feeds it player actions and clock ticks,
 * and broadcasts the returned events. Clients never judge.
 *
 * V5 additions:
 * - Three validation modes: SYSTEM_STRICT, SYSTEM_CONSENSUS, CUSTOM_CATEGORY (A02)
 * - Category types: CLOSED (no consensus expansion), OPEN (consensus allowed), CUSTOM (ephemeral, no outbox) (A03)
 * - Consensus Voting State Machine: 8s vote window, pauses turn timer, fixed eligibleVoterIds snapshot,
 *   unanimous explicit ACCEPT required, max 2 votes/turn, hidden choices until reveal, never resets turn clock (A05)
 * - Persistent Candidate Outbox generation ONLY for eligible OPEN SYSTEM_CONSENSUS answers (A07)
 * - Sub-modes: CLASSIC, SPEED, COOP (team target), WORD_CHAIN (zh/en separated), plus room topic voting & highlights (A11)
 * - Monotonic state revision (`rev`) and delta view (`publicCsDelta`) to avoid resending Answer Wall every turn (G02)
 */
import {
  categoryKey,
  extractWordChainEdges,
  isContentSafeAnswer,
  judgeCategory,
  type CategoryIndex,
  type CategoryJudgement,
  type CategoryType,
} from './category-bank';
import { shuffled, type Rng } from './rng';

export type CsOutcomeMode = 'FIRST_OUT' | 'LAST_SURVIVOR';
export type CsValidationMode = 'SYSTEM_STRICT' | 'SYSTEM_CONSENSUS' | 'CUSTOM_CATEGORY';
export type CsSubMode = 'CLASSIC' | 'SPEED' | 'COOP' | 'WORD_CHAIN';
export type CsPhase = 'LOBBY' | 'TOPIC_VOTE' | 'CATEGORY_REVEAL' | 'TURN' | 'VOTING' | 'SETTLED' | 'CANCELLED';
export type CsEliminationReason = 'TIMEOUT' | 'PASS' | 'LEFT';
export type CsVoteChoice = 'ACCEPT' | 'REJECT' | 'UNSURE';

export const CS_TURN_SECONDS = [10, 15, 20, 30] as const;
export type CsTurnSeconds = (typeof CS_TURN_SECONDS)[number];

export interface CsCustomCategory {
  title: string;
  rules?: string;
}

export interface CsSettings {
  /** A specific category id, or 'random' to let the server pick from playable banks. */
  categoryId: string;
  outcome: CsOutcomeMode;
  maxPlayers: number;
  turnSeconds: CsTurnSeconds;
  allowSpectators: boolean;
  /** V5 validation mode (defaults to SYSTEM_STRICT when omitted for backward compatibility). */
  validationMode?: CsValidationMode;
  /** V5 sub-mode (defaults to CLASSIC when omitted). */
  subMode?: CsSubMode;
  /** V5 custom category metadata (ephemeral to room lifetime, never sent to official outbox). */
  customCategory?: CsCustomCategory;
  /** V5 cooperative mode target accepted count (e.g., 30, 50, 100). */
  coopTarget?: number;
  /** V5 word chain language rule ('zh' or 'en'). */
  wordChainLang?: 'zh' | 'en';
  /** V5 speed-mode turn duration in seconds (default 6). */
  speedTurnSeconds?: number;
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
  /** V5 consensus vote window in ms (default 8000). */
  voteMs?: number;
  /** V5 max consensus votes per turn (default 2). */
  maxVotesPerTurn?: number;
  /** V5 hard max match duration in ms so open-set games never run indefinitely (default 15 min). */
  maxMatchMs?: number;
}

export const DEFAULT_CS_LIMITS: CsLimits = {
  minPlayers: 2,
  maxPlayers: 8,
  revealMs: 3000,
  maxAttemptsPerTurn: 12,
  minSubmitGapMs: 250,
  maxAcceptedAnswers: 400,
  voteMs: 8000,
  maxVotesPerTurn: 2,
  maxMatchMs: 900_000,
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
  viaConsensus?: boolean;
}

export interface CsActiveVote {
  voteId: string;
  submitterId: string;
  rawText: string;
  normalizedKey: string;
  startedAt: number;
  deadline: number;
  /** Exact remaining turn ms captured when voting started; restored on rejection (never resets clock). */
  pausedRemainingMs: number;
  /** Fixed snapshot of alive players (excluding submitter) at vote start; leaving does NOT reduce threshold. */
  eligibleVoterIds: string[];
  votes: Record<string, CsVoteChoice>;
}

export interface CsCandidateOutboxItem {
  receiptKey: string;
  categoryId: string;
  normalizedAnswer: string;
  displayAnswer: string;
  bankVersion: number;
  normalizationVersion: string;
  acceptedAtMs: number;
}

export interface CsTopicVoteState {
  options: string[];
  deadline: number;
  votes: Record<string, string>;
}

export interface CsHighlights {
  totalAccepted: number;
  consensusAccepted: number;
  fastestAnswer: { playerId: string; canonical: string; tookMs: number } | null;
  topContributor: { playerId: string; accepted: number } | null;
}

export interface CsState {
  phase: CsPhase;
  rev: number;
  settings: CsSettings;
  categoryId: string | null;
  categoryType: CategoryType;
  bankVersion: number | null;
  normalizationProfile: string;
  /** Turn order of player ids, fixed at start. */
  order: string[];
  players: CsPlayer[];
  turnIndex: number;
  turnStartedAt: number;
  turnDeadline: number;
  matchStartedAt: number;
  matchDeadline: number;
  revealUntil: number;
  attemptsThisTurn: number;
  votesThisTurn: number;
  voteSeq: number;
  lastSubmitAt: Record<string, number>;
  usedAnswerIds: string[];
  /** Normalized keys of all accepted answers (including consensus/custom answers) to prevent duplicate reuse. */
  usedNormalizedKeys: string[];
  accepted: CsAcceptedAnswer[];
  activeVote: CsActiveVote | null;
  topicVote: CsTopicVoteState | null;
  /** Persistent outbox of eligible OPEN SYSTEM_CONSENSUS answers ready for batch submission. */
  candidateOutbox: CsCandidateOutboxItem[];
  /** Required starting character/letter for WORD_CHAIN sub-mode. */
  wordChainNextEdge: string | null;
  finalDuel: boolean;
  eliminations: number;
  settledReason:
    | 'ELIMINATION'
    | 'LAST_SURVIVOR'
    | 'BANK_EXHAUSTED'
    | 'ANSWER_CAP'
    | 'COOP_TARGET_REACHED'
    | 'MATCH_TIME_LIMIT'
    | null;
}

export type CsEvent =
  | { type: 'topic_vote_started'; options: string[]; deadline: number }
  | { type: 'category_reveal'; categoryId: string; revealUntil: number; order: string[] }
  | {
      type: 'turn';
      playerId: string;
      deadline: number;
      turnMs: number;
      finalDuel: boolean;
      wordChainNextEdge?: string | null;
    }
  | { type: 'accepted'; playerId: string; answerId: string; canonical: string; tookMs: number; viaConsensus?: boolean }
  | { type: 'rejected'; playerId: string; result: 'DUPLICATE' | 'INVALID'; reason?: string; canonical?: string }
  | {
      type: 'vote_started';
      voteId: string;
      submitterId: string;
      candidateText: string;
      deadline: number;
      pausedRemainingMs: number;
      eligibleCount: number;
    }
  | {
      type: 'vote_completed';
      voteId: string;
      approved: boolean;
      candidateText: string;
      reason: 'UNANIMOUS_ACCEPT' | 'REJECTED' | 'TIMEOUT' | 'SUBMITTER_LEFT' | 'NO_ELIGIBLE_VOTERS';
      tally: { accept: number; reject: number; unsure: number; missing: number };
    }
  | { type: 'eliminated'; playerId: string; reason: CsEliminationReason }
  | { type: 'final_duel'; playerIds: [string, string] }
  | {
      type: 'settled';
      reason: NonNullable<CsState['settledReason']>;
      placements: CsPlacement[];
      highlights?: CsHighlights;
    }
  | { type: 'cancelled' };

export interface CsPlacement {
  playerId: string;
  /** 1 = best. Tied players share a rank. */
  rank: number;
  won: boolean;
  accepted: number;
}

export type CsSubmitRefusal =
  | 'NOT_RUNNING'
  | 'NOT_YOUR_TURN'
  | 'TOO_FAST'
  | 'TOO_MANY_ATTEMPTS'
  | 'VOTE_IN_PROGRESS'
  | 'VOTE_LIMIT_REACHED'
  | 'NOT_ELIGIBLE_VOTER'
  | 'ALREADY_VOTED'
  | 'VOTE_NOT_FOUND';

export interface CsStep {
  state: CsState;
  events: CsEvent[];
  /** Present when a submission or vote was refused before judging; nothing changed. */
  refused?: CsSubmitRefusal;
  judgement?: CategoryJudgement;
}

export function validateCsSettings(s: CsSettings, limits: CsLimits = DEFAULT_CS_LIMITS): string[] {
  const errs: string[] = [];
  const mode = s.validationMode ?? 'SYSTEM_STRICT';
  if (mode === 'CUSTOM_CATEGORY') {
    if (!s.customCategory?.title?.trim() || s.customCategory.title.trim().length > 48) {
      errs.push('customCategory.title must be 1–48 characters');
    }
  } else if (!/^(random|[a-z0-9][a-z0-9-]{0,47})$/.test(s.categoryId)) {
    errs.push('categoryId must be a slug or "random"');
  }
  if (s.outcome !== 'FIRST_OUT' && s.outcome !== 'LAST_SURVIVOR')
    errs.push('outcome must be FIRST_OUT or LAST_SURVIVOR');
  if (!Number.isInteger(s.maxPlayers) || s.maxPlayers < limits.minPlayers || s.maxPlayers > limits.maxPlayers)
    errs.push(`maxPlayers must be ${limits.minPlayers}–${limits.maxPlayers}`);
  if (!(CS_TURN_SECONDS as readonly number[]).includes(s.turnSeconds))
    errs.push('turnSeconds must be 10, 15, 20 or 30');
  if (typeof s.allowSpectators !== 'boolean') errs.push('allowSpectators must be boolean');
  if (
    s.subMode === 'COOP' &&
    s.coopTarget !== undefined &&
    (!Number.isInteger(s.coopTarget) || s.coopTarget < 5 || s.coopTarget > 300)
  ) {
    errs.push('coopTarget must be 5–300');
  }
  if (s.subMode === 'WORD_CHAIN' && s.wordChainLang !== 'zh' && s.wordChainLang !== 'en') {
    errs.push('wordChainLang must be zh or en');
  }
  return errs;
}

export function createCsState(settings: CsSettings): CsState {
  return {
    phase: 'LOBBY',
    rev: 0,
    settings,
    categoryId: null,
    categoryType: settings.validationMode === 'CUSTOM_CATEGORY' ? 'CUSTOM' : 'OPEN',
    bankVersion: null,
    normalizationProfile: 'default-v1',
    order: [],
    players: [],
    turnIndex: 0,
    turnStartedAt: 0,
    turnDeadline: 0,
    matchStartedAt: 0,
    matchDeadline: 0,
    revealUntil: 0,
    attemptsThisTurn: 0,
    votesThisTurn: 0,
    voteSeq: 0,
    lastSubmitAt: {},
    usedAnswerIds: [],
    usedNormalizedKeys: [],
    accepted: [],
    activeVote: null,
    topicVote: null,
    candidateOutbox: [],
    wordChainNextEdge: null,
    finalDuel: false,
    eliminations: 0,
    settledReason: null,
  };
}

const clone = (s: CsState): CsState => structuredClone(s);
const effectiveTurnMs = (s: CsState) =>
  (s.settings.subMode === 'SPEED' ? (s.settings.speedTurnSeconds ?? 6) : s.settings.turnSeconds) * 1000;
const alive = (s: CsState) => s.players.filter((p) => p.alive);
const player = (s: CsState, id: string) => s.players.find((p) => p.id === id);
export const currentPlayerId = (s: CsState): string | null =>
  s.phase === 'TURN' || s.phase === 'VOTING' ? (s.order[s.turnIndex] ?? null) : null;

export function computeCsHighlights(s: CsState): CsHighlights {
  let fastest: CsHighlights['fastestAnswer'] = null;
  let consensusAccepted = 0;
  for (const a of s.accepted) {
    if (a.viaConsensus) consensusAccepted++;
    if (!fastest || a.tookMs < fastest.tookMs) {
      fastest = { playerId: a.playerId, canonical: a.canonical, tookMs: a.tookMs };
    }
  }
  let top: CsHighlights['topContributor'] = null;
  for (const p of s.players) {
    if (p.accepted > 0 && (!top || p.accepted > top.accepted)) {
      top = { playerId: p.id, accepted: p.accepted };
    }
  }
  return {
    totalAccepted: s.accepted.length,
    consensusAccepted,
    fastestAnswer: fastest,
    topContributor: top,
  };
}

/** Start a room topic vote before category reveal (A11). */
export function startCsTopicVote(prev: CsState, options: string[], now: number, voteMs = 10_000): CsStep {
  if (prev.phase !== 'LOBBY') throw new Error('topic vote only allowed in lobby');
  const uniqueOpts = [...new Set(options)].slice(0, 6);
  if (uniqueOpts.length < 2) throw new Error('at least 2 topic options required');
  const s = clone(prev);
  s.rev++;
  s.phase = 'TOPIC_VOTE';
  s.topicVote = { options: uniqueOpts, deadline: now + voteMs, votes: {} };
  return { state: s, events: [{ type: 'topic_vote_started', options: uniqueOpts, deadline: s.topicVote.deadline }] };
}

/** Cast a room topic vote (idempotent per player; changing vote before deadline is allowed). */
export function castCsTopicVote(prev: CsState, playerId: string, categoryId: string): CsStep {
  if (prev.phase !== 'TOPIC_VOTE' || !prev.topicVote) return { state: prev, events: [], refused: 'NOT_RUNNING' };
  if (!prev.topicVote.options.includes(categoryId)) return { state: prev, events: [], refused: 'VOTE_NOT_FOUND' };
  const s = clone(prev);
  s.rev++;
  s.topicVote!.votes[playerId] = categoryId;
  return { state: s, events: [] };
}

/** Resolve the winning category id from a room topic vote (ties broken fairly via server RNG). */
export function resolveCsTopicVoteWinner(state: CsState, rng: Rng): string | null {
  if (!state.topicVote || !state.topicVote.options.length) return null;
  const counts = new Map<string, number>();
  for (const opt of state.topicVote.options) counts.set(opt, 0);
  for (const choice of Object.values(state.topicVote.votes)) {
    if (counts.has(choice)) counts.set(choice, counts.get(choice)! + 1);
  }
  let best = -1;
  let winners: string[] = [];
  for (const [opt, c] of counts) {
    if (c > best) {
      best = c;
      winners = [opt];
    } else if (c === best) {
      winners.push(opt);
    }
  }
  return shuffled(rng, winners)[0] ?? state.topicVote.options[0]!;
}

/** Start the game: fix the turn order and pin the bank version. */
export function startCs(
  prev: CsState,
  playerIds: string[],
  index: CategoryIndex,
  now: number,
  rng: Rng,
  limits: CsLimits = DEFAULT_CS_LIMITS,
): CsStep {
  if (prev.phase !== 'LOBBY' && prev.phase !== 'TOPIC_VOTE') throw new Error('game already started');
  const errors = validateCsSettings(prev.settings, limits);
  if (errors.length) throw new Error(errors.join(', '));
  const validationMode = prev.settings.validationMode ?? 'SYSTEM_STRICT';
  if (validationMode !== 'CUSTOM_CATEGORY') {
    if (!index.size || (prev.settings.categoryId !== 'random' && prev.settings.categoryId !== index.categoryId))
      throw new Error('invalid category index');
  }
  const unique = [...new Set(playerIds)];
  if (unique.length !== playerIds.length || unique.some((id) => !id.trim())) throw new Error('invalid player IDs');
  if (unique.length < limits.minPlayers || unique.length > Math.min(prev.settings.maxPlayers, limits.maxPlayers))
    throw new Error('player count out of range');
  const s = clone(prev);
  s.rev++;
  s.topicVote = null;
  s.order = shuffled(rng, unique);
  s.players = s.order.map((id) => ({ id, alive: true, eliminatedReason: null, eliminatedOrder: null, accepted: 0 }));
  s.categoryId = validationMode === 'CUSTOM_CATEGORY' ? 'custom' : index.categoryId;
  s.categoryType = validationMode === 'CUSTOM_CATEGORY' ? 'CUSTOM' : index.categoryType;
  s.bankVersion = index.version;
  s.normalizationProfile = index.profile;
  s.phase = 'CATEGORY_REVEAL';
  s.matchStartedAt = now;
  s.matchDeadline = now + (limits.maxMatchMs ?? DEFAULT_CS_LIMITS.maxMatchMs!);
  s.revealUntil = now + limits.revealMs;
  return {
    state: s,
    events: [{ type: 'category_reveal', categoryId: s.categoryId, revealUntil: s.revealUntil, order: s.order }],
  };
}

function beginTurn(s: CsState, index: number, now: number, events: CsEvent[]): void {
  s.phase = 'TURN';
  s.activeVote = null;
  s.turnIndex = index;
  s.turnStartedAt = now;
  const ms = effectiveTurnMs(s);
  s.turnDeadline = now + ms;
  s.attemptsThisTurn = 0;
  s.votesThisTurn = 0;
  events.push({
    type: 'turn',
    playerId: s.order[index]!,
    deadline: s.turnDeadline,
    turnMs: ms,
    finalDuel: s.finalDuel,
    ...(s.settings.subMode === 'WORD_CHAIN' ? { wordChainNextEdge: s.wordChainNextEdge } : {}),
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
  if (s.settings.subMode === 'COOP') {
    const won = s.settledReason === 'COOP_TARGET_REACHED' || s.settledReason === 'ANSWER_CAP';
    return s.players.map((p) => ({ playerId: p.id, rank: 1, won, accepted: p.accepted }));
  }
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
  s.activeVote = null;
  s.settledReason = reason;
  events.push({ type: 'settled', reason, placements: placements(s), highlights: computeCsHighlights(s) });
}

function eliminate(s: CsState, id: string, reason: CsEliminationReason, now: number, events: CsEvent[]): void {
  const p = player(s, id);
  if (!p || !p.alive) return;
  const wasTurn = currentPlayerId(s) === id;
  // In COOP mode, timeout/pass skips turn rather than eliminating the player (A11: not sole failure condition)
  if (s.settings.subMode === 'COOP' && reason !== 'LEFT') {
    if (s.phase === 'TURN' && wasTurn) {
      beginTurn(s, nextAliveIndex(s, s.turnIndex), now, events);
    }
    return;
  }
  p.alive = false;
  p.eliminatedReason = reason;
  p.eliminatedOrder = ++s.eliminations;
  events.push({ type: 'eliminated', playerId: id, reason });
  const left = alive(s);
  if (s.settings.subMode === 'COOP') {
    if (left.length === 0) return settle(s, 'ELIMINATION', events);
    if (s.phase === 'TURN' && wasTurn) beginTurn(s, nextAliveIndex(s, s.turnIndex), now, events);
    return;
  }
  if (s.settings.outcome === 'FIRST_OUT') return settle(s, 'ELIMINATION', events);
  if (left.length <= 1) return settle(s, 'LAST_SURVIVOR', events);
  if (left.length === 2 && !s.finalDuel) {
    s.finalDuel = true;
    events.push({ type: 'final_duel', playerIds: [left[0]!.id, left[1]!.id] });
  }
  if (s.phase === 'TURN' && wasTurn) beginTurn(s, nextAliveIndex(s, s.turnIndex), now, events);
}

function recordAcceptedAnswer(
  s: CsState,
  playerId: string,
  answerId: string,
  canonical: string,
  normalizedKey: string,
  now: number,
  indexSize: number,
  limits: CsLimits,
  events: CsEvent[],
  viaConsensus: boolean,
): void {
  const tookMs = Math.max(0, now - s.turnStartedAt);
  s.usedAnswerIds.push(answerId);
  if (!s.usedNormalizedKeys.includes(normalizedKey)) s.usedNormalizedKeys.push(normalizedKey);
  s.accepted.push({
    playerId,
    answerId,
    canonical,
    atMs: now,
    tookMs,
    ...(viaConsensus ? { viaConsensus: true } : {}),
  });
  player(s, playerId)!.accepted++;
  if (s.settings.subMode === 'WORD_CHAIN' && s.settings.wordChainLang) {
    const edges = extractWordChainEdges(canonical, s.settings.wordChainLang);
    if (edges) s.wordChainNextEdge = edges.tail;
  }
  events.push({
    type: 'accepted',
    playerId,
    answerId,
    canonical,
    tookMs,
    ...(viaConsensus ? { viaConsensus: true } : {}),
  });

  // Check cooperative target first (A11)
  if (s.settings.subMode === 'COOP' && s.settings.coopTarget && s.accepted.length >= s.settings.coopTarget) {
    settle(s, 'COOP_TARGET_REACHED', events);
    return;
  }
  // Open-set consensus/custom modes must NOT prematurely settle just because official bank size is reached (A11)
  const validationMode = s.settings.validationMode ?? 'SYSTEM_STRICT';
  const canExhaustBank = validationMode === 'SYSTEM_STRICT' || s.categoryType === 'CLOSED';
  if (canExhaustBank && indexSize > 0 && s.usedAnswerIds.length >= indexSize) {
    settle(s, 'BANK_EXHAUSTED', events);
  } else if (s.accepted.length >= limits.maxAcceptedAnswers) {
    settle(s, 'ANSWER_CAP', events);
  } else {
    beginTurn(s, nextAliveIndex(s, s.turnIndex), now, events);
  }
}

function tallyVote(v: CsActiveVote) {
  let accept = 0;
  let reject = 0;
  let unsure = 0;
  for (const id of v.eligibleVoterIds) {
    const c = v.votes[id];
    if (c === 'ACCEPT') accept++;
    else if (c === 'REJECT') reject++;
    else if (c === 'UNSURE') unsure++;
  }
  const missing = v.eligibleVoterIds.length - accept - reject - unsure;
  return { accept, reject, unsure, missing };
}

function resumeTurnAfterFailedVote(s: CsState, vote: CsActiveVote, now: number, events: CsEvent[]): void {
  s.activeVote = null;
  s.phase = 'TURN';
  s.attemptsThisTurn++;
  // Restore exact remaining time; never reset the turn clock (A05)
  s.turnDeadline = now + vote.pausedRemainingMs;
  if (vote.pausedRemainingMs <= 0) {
    eliminate(s, vote.submitterId, 'TIMEOUT', now, events);
  }
}

/** Advance the clock: end reveal, resolve expired vote, enforce max match time, or eliminate on turn timeout. */
export function tickCs(prev: CsState, now: number): CsStep {
  if (prev.phase === 'SETTLED' || prev.phase === 'CANCELLED' || prev.phase === 'LOBBY') {
    return { state: prev, events: [] };
  }
  // Hard maximum match duration guard (A11)
  if (prev.matchDeadline > 0 && now >= prev.matchDeadline && prev.phase !== 'TOPIC_VOTE') {
    const s = clone(prev);
    s.rev++;
    const events: CsEvent[] = [];
    settle(s, 'MATCH_TIME_LIMIT', events);
    return { state: s, events };
  }
  if (prev.phase === 'CATEGORY_REVEAL' && now >= prev.revealUntil) {
    const s = clone(prev);
    s.rev++;
    const events: CsEvent[] = [];
    if (
      s.settings.subMode !== 'COOP' &&
      s.settings.outcome === 'LAST_SURVIVOR' &&
      alive(s).length === 2 &&
      !s.finalDuel
    ) {
      s.finalDuel = true;
      const finalists = alive(s);
      events.push({ type: 'final_duel', playerIds: [finalists[0]!.id, finalists[1]!.id] });
    }
    beginTurn(s, 0, now, events);
    return { state: s, events };
  }
  if (prev.phase === 'VOTING' && prev.activeVote && now >= prev.activeVote.deadline) {
    const s = clone(prev);
    s.rev++;
    const events: CsEvent[] = [];
    const vote = s.activeVote!;
    // Missing vote !== accept (A05): timeout always rejects unless everyone accepted earlier
    events.push({
      type: 'vote_completed',
      voteId: vote.voteId,
      approved: false,
      candidateText: vote.rawText,
      reason: 'TIMEOUT',
      tally: tallyVote(vote),
    });
    resumeTurnAfterFailedVote(s, vote, vote.deadline, events);
    return { state: s, events };
  }
  if (prev.phase === 'TURN' && now >= prev.turnDeadline) {
    const s = clone(prev);
    s.rev++;
    const events: CsEvent[] = [];
    // The next turn starts from the deadline, not from a late tick, so a slow alarm never steals time.
    eliminate(s, currentPlayerId(s)!, 'TIMEOUT', s.turnDeadline, events);
    return { state: s, events };
  }
  return { state: prev, events: [] };
}

/** A player submits an answer on their turn. Implements the full server validation pipeline (A04, A05). */
export function submitCs(
  prev: CsState,
  playerId: string,
  raw: string,
  index: CategoryIndex,
  now: number,
  limits: CsLimits = DEFAULT_CS_LIMITS,
): CsStep {
  if (prev.phase === 'VOTING') return { state: prev, events: [], refused: 'VOTE_IN_PROGRESS' };
  if (prev.phase === 'TURN' && now >= prev.turnDeadline) return tickCs(prev, now);
  if (prev.phase !== 'TURN') return { state: prev, events: [], refused: 'NOT_RUNNING' };
  if (currentPlayerId(prev) !== playerId) return { state: prev, events: [], refused: 'NOT_YOUR_TURN' };
  const validationMode = prev.settings.validationMode ?? 'SYSTEM_STRICT';
  if (
    validationMode !== 'CUSTOM_CATEGORY' &&
    (index.categoryId !== prev.categoryId || index.version !== prev.bankVersion)
  ) {
    throw new Error('bank version mismatch');
  }
  const last = prev.lastSubmitAt[playerId];
  if (last !== undefined && now - last < limits.minSubmitGapMs) return { state: prev, events: [], refused: 'TOO_FAST' };
  if (prev.attemptsThisTurn >= limits.maxAttemptsPerTurn)
    return { state: prev, events: [], refused: 'TOO_MANY_ATTEMPTS' };

  const s = clone(prev);
  s.rev++;
  const events: CsEvent[] = [];
  s.lastSubmitAt[playerId] = now;

  // Word Chain deterministic prefix check (A11)
  if (s.settings.subMode === 'WORD_CHAIN' && s.settings.wordChainLang && s.wordChainNextEdge) {
    const edges = extractWordChainEdges(raw, s.settings.wordChainLang);
    if (!edges || edges.head !== s.wordChainNextEdge) {
      s.attemptsThisTurn++;
      events.push({ type: 'rejected', playerId, result: 'INVALID', reason: 'WORD_CHAIN_MISMATCH' });
      return { state: s, events, judgement: { kind: 'INVALID', reason: 'NOT_IN_CATEGORY' } };
    }
  }

  // Step 3–8: Normalize & check already-used normalized keys (covers consensus & custom answers too)
  const normKey = categoryKey(raw, index.profile);
  if (normKey && s.usedNormalizedKeys.includes(normKey)) {
    s.attemptsThisTurn++;
    events.push({ type: 'rejected', playerId, result: 'DUPLICATE', canonical: raw.trim() });
    return { state: s, events, judgement: { kind: 'DUPLICATE', answerId: `norm:${normKey}`, canonical: raw.trim() } };
  }

  const judgement = judgeCategory(raw, index, new Set(s.usedAnswerIds));

  // Step 8: Official known answer accepted immediately
  if (judgement.kind === 'VALID') {
    recordAcceptedAnswer(
      s,
      playerId,
      judgement.answerId,
      judgement.canonical,
      normKey,
      now,
      index.size,
      limits,
      events,
      false,
    );
    return { state: s, events, judgement };
  }

  // Step 9: Known duplicate, banned, confusable, empty, or malformed rejected immediately
  if (judgement.kind === 'DUPLICATE') {
    s.attemptsThisTurn++;
    events.push({ type: 'rejected', playerId, result: 'DUPLICATE', canonical: judgement.canonical });
    return { state: s, events, judgement };
  }

  const eligibleForConsensus =
    judgement.reason === 'NOT_IN_CATEGORY' &&
    ((validationMode === 'SYSTEM_CONSENSUS' && s.categoryType === 'OPEN') || validationMode === 'CUSTOM_CATEGORY');

  if (!eligibleForConsensus) {
    s.attemptsThisTurn++;
    events.push({ type: 'rejected', playerId, result: 'INVALID', reason: judgement.reason });
    return { state: s, events, judgement };
  }

  // Step 10: Open/Custom unknown answer -> initiate Consensus Vote (A05)
  const maxVotes = limits.maxVotesPerTurn ?? DEFAULT_CS_LIMITS.maxVotesPerTurn!;
  if (s.votesThisTurn >= maxVotes) {
    return { state: prev, events: [], refused: 'VOTE_LIMIT_REACHED' };
  }
  const eligibleVoterIds = s.players.filter((p) => p.alive && p.id !== playerId).map((p) => p.id);
  if (eligibleVoterIds.length === 0) {
    s.attemptsThisTurn++;
    events.push({ type: 'rejected', playerId, result: 'INVALID', reason: 'NO_ELIGIBLE_VOTERS' });
    return { state: s, events, judgement };
  }

  const voteMs = limits.voteMs ?? DEFAULT_CS_LIMITS.voteMs!;
  const pausedRemainingMs = Math.max(0, s.turnDeadline - now);
  const voteId = `v-${++s.voteSeq}-${now}`;
  s.votesThisTurn++;
  s.phase = 'VOTING';
  s.activeVote = {
    voteId,
    submitterId: playerId,
    rawText: raw.trim(),
    normalizedKey: normKey,
    startedAt: now,
    deadline: now + voteMs,
    pausedRemainingMs,
    eligibleVoterIds,
    votes: {},
  };
  events.push({
    type: 'vote_started',
    voteId,
    submitterId: playerId,
    candidateText: s.activeVote.rawText,
    deadline: s.activeVote.deadline,
    pausedRemainingMs,
    eligibleCount: eligibleVoterIds.length,
  });
  return { state: s, events, judgement };
}

/** Cast a consensus vote on the active unknown answer (A05). */
export function castCsVote(
  prev: CsState,
  voterId: string,
  voteId: string,
  choice: CsVoteChoice,
  now: number,
  limits: CsLimits = DEFAULT_CS_LIMITS,
): CsStep {
  if (prev.phase !== 'VOTING' || !prev.activeVote) return { state: prev, events: [], refused: 'NOT_RUNNING' };
  if (now >= prev.activeVote.deadline) return tickCs(prev, now);
  if (prev.activeVote.voteId !== voteId) return { state: prev, events: [], refused: 'VOTE_NOT_FOUND' };
  if (voterId === prev.activeVote.submitterId || !prev.activeVote.eligibleVoterIds.includes(voterId)) {
    return { state: prev, events: [], refused: 'NOT_ELIGIBLE_VOTER' };
  }
  // Prevent double voting or changing vote after reconnect (A05)
  if (voterId in prev.activeVote.votes) {
    return { state: prev, events: [], refused: 'ALREADY_VOTED' };
  }

  const s = clone(prev);
  s.rev++;
  const events: CsEvent[] = [];
  const vote = s.activeVote!;
  vote.votes[voterId] = choice;

  // Any REJECT or UNSURE fails unanimity immediately (A05: Unsure !== Accept)
  if (choice !== 'ACCEPT') {
    events.push({
      type: 'vote_completed',
      voteId: vote.voteId,
      approved: false,
      candidateText: vote.rawText,
      reason: 'REJECTED',
      tally: tallyVote(vote),
    });
    resumeTurnAfterFailedVote(s, vote, now, events);
    return { state: s, events };
  }

  const tally = tallyVote(vote);
  if (tally.accept === vote.eligibleVoterIds.length) {
    // Unanimous explicit ACCEPT!
    events.push({
      type: 'vote_completed',
      voteId: vote.voteId,
      approved: true,
      candidateText: vote.rawText,
      reason: 'UNANIMOUS_ACCEPT',
      tally,
    });
    const answerId = `consensus:${vote.normalizedKey}`;
    // Queue eligible OPEN SYSTEM_CONSENSUS answer to persistent candidate outbox (A07)
    // NEVER queue CUSTOM categories or CLOSED categories or unsafe text!
    const validationMode = s.settings.validationMode ?? 'SYSTEM_STRICT';
    if (
      validationMode === 'SYSTEM_CONSENSUS' &&
      s.categoryType === 'OPEN' &&
      s.categoryId &&
      isContentSafeAnswer(vote.rawText) &&
      s.candidateOutbox.length < 200
    ) {
      s.candidateOutbox.push({
        receiptKey: `${s.categoryId}:${vote.normalizedKey}:${vote.voteId}`,
        categoryId: s.categoryId,
        normalizedAnswer: vote.normalizedKey,
        displayAnswer: vote.rawText,
        bankVersion: s.bankVersion ?? 1,
        normalizationVersion: s.normalizationProfile,
        acceptedAtMs: now,
      });
    }
    s.activeVote = null;
    recordAcceptedAnswer(s, vote.submitterId, answerId, vote.rawText, vote.normalizedKey, now, 0, limits, events, true);
  }
  return { state: s, events };
}

/** The current player gives up their turn and is eliminated (or skips turn in COOP). */
export function passCs(prev: CsState, playerId: string, now: number): CsStep {
  if (prev.phase === 'VOTING') return { state: prev, events: [], refused: 'VOTE_IN_PROGRESS' };
  if (prev.phase === 'TURN' && now >= prev.turnDeadline) return tickCs(prev, now);
  if (prev.phase !== 'TURN') return { state: prev, events: [], refused: 'NOT_RUNNING' };
  if (currentPlayerId(prev) !== playerId) return { state: prev, events: [], refused: 'NOT_YOUR_TURN' };
  const s = clone(prev);
  s.rev++;
  const events: CsEvent[] = [];
  eliminate(s, playerId, 'PASS', now, events);
  return { state: s, events };
}

/** A player leaves. Before start this only matters to the room; during play it eliminates them. */
export function leaveCs(prev: CsState, playerId: string, now: number): CsStep {
  if (prev.phase !== 'TURN' && prev.phase !== 'CATEGORY_REVEAL' && prev.phase !== 'VOTING') {
    return { state: prev, events: [] };
  }
  if (!player(prev, playerId)?.alive) return { state: prev, events: [] };
  if (prev.phase === 'TURN' && now >= prev.turnDeadline) {
    const timed = tickCs(prev, now);
    const left = leaveCs(timed.state, playerId, now);
    return { state: left.state, events: [...timed.events, ...left.events] };
  }
  const s = clone(prev);
  s.rev++;
  const events: CsEvent[] = [];
  if (s.phase === 'VOTING' && s.activeVote) {
    const vote = s.activeVote;
    if (vote.submitterId === playerId) {
      // Submitter left during vote -> cancel vote and eliminate submitter
      events.push({
        type: 'vote_completed',
        voteId: vote.voteId,
        approved: false,
        candidateText: vote.rawText,
        reason: 'SUBMITTER_LEFT',
        tally: tallyVote(vote),
      });
      s.activeVote = null;
      s.phase = 'TURN';
      eliminate(s, playerId, 'LEFT', now, events);
      return { state: s, events };
    }
    // An eligible voter leaving CANNOT lower the fixed eligibleVoterIds threshold (A05):
    // if they had not already voted ACCEPT, unanimity is now impossible -> fail vote cleanly!
    if (vote.eligibleVoterIds.includes(playerId) && vote.votes[playerId] !== 'ACCEPT') {
      events.push({
        type: 'vote_completed',
        voteId: vote.voteId,
        approved: false,
        candidateText: vote.rawText,
        reason: 'REJECTED',
        tally: tallyVote(vote),
      });
      resumeTurnAfterFailedVote(s, vote, now, events);
    }
    eliminate(s, playerId, 'LEFT', now, events);
    return { state: s, events };
  }
  if (s.phase === 'CATEGORY_REVEAL') {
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
  s.rev++;
  s.phase = 'CANCELLED';
  s.activeVote = null;
  return { state: s, events: [{ type: 'cancelled' }] };
}

/**
 * Full public view for initial join or resync (`SNAPSHOT` / `CS_UPDATE`).
 * Never includes the answer bank, unused answers, other players' rejected text, or individual in-progress vote choices.
 */
export function publicCsView(s: CsState) {
  const validationMode = s.settings.validationMode ?? 'SYSTEM_STRICT';
  return {
    rev: s.rev,
    phase: s.phase,
    settings: s.settings,
    categoryId: s.categoryId,
    categoryType: s.categoryType,
    order: s.order,
    players: s.players,
    currentPlayerId: currentPlayerId(s),
    turnDeadline: s.phase === 'TURN' ? s.turnDeadline : null,
    pausedRemainingMs: s.phase === 'VOTING' && s.activeVote ? s.activeVote.pausedRemainingMs : null,
    matchDeadline: s.matchDeadline > 0 ? s.matchDeadline : null,
    revealUntil: s.phase === 'CATEGORY_REVEAL' ? s.revealUntil : null,
    accepted: s.accepted.map(({ playerId, canonical, tookMs, viaConsensus }) => ({
      playerId,
      canonical,
      tookMs,
      ...(viaConsensus ? { viaConsensus } : {}),
    })),
    activeVote: s.activeVote
      ? {
          voteId: s.activeVote.voteId,
          submitterId: s.activeVote.submitterId,
          candidateText: s.activeVote.rawText,
          deadline: s.activeVote.deadline,
          eligibleVoterIds: s.activeVote.eligibleVoterIds,
          votedCount: Object.keys(s.activeVote.votes).length,
          totalEligible: s.activeVote.eligibleVoterIds.length,
        }
      : null,
    topicVote: s.topicVote
      ? {
          options: s.topicVote.options,
          deadline: s.topicVote.deadline,
          votedCount: Object.keys(s.topicVote.votes).length,
        }
      : null,
    wordChainNextEdge: s.wordChainNextEdge,
    twoPlayerVetoWarning: s.players.length === 2 && validationMode !== 'SYSTEM_STRICT',
    finalDuel: s.finalDuel,
    settledReason: s.settledReason,
    placements: s.phase === 'SETTLED' ? placements(s) : null,
    highlights: s.phase === 'SETTLED' ? computeCsHighlights(s) : null,
  };
}

/**
 * Compact delta view for normal gameplay transitions (G02): omits the full `accepted` Answer Wall so bandwidth
 * stays O(1) per turn regardless of how many answers have been accepted.
 */
export function publicCsDelta(s: CsState, events: CsEvent[]) {
  return {
    rev: s.rev,
    phase: s.phase,
    currentPlayerId: currentPlayerId(s),
    turnDeadline: s.phase === 'TURN' ? s.turnDeadline : null,
    pausedRemainingMs: s.phase === 'VOTING' && s.activeVote ? s.activeVote.pausedRemainingMs : null,
    acceptedCount: s.accepted.length,
    wordChainNextEdge: s.wordChainNextEdge,
    finalDuel: s.finalDuel,
    players: s.players,
    activeVote:
      s.phase === 'VOTING' && s.activeVote
        ? {
            voteId: s.activeVote.voteId,
            submitterId: s.activeVote.submitterId,
            candidateText: s.activeVote.rawText,
            deadline: s.activeVote.deadline,
            eligibleVoterIds: [...s.activeVote.eligibleVoterIds],
            votedCount: Object.keys(s.activeVote.votes).length,
            totalEligible: s.activeVote.eligibleVoterIds.length,
          }
        : null,
    topicVote:
      s.phase === 'TOPIC_VOTE' && s.topicVote
        ? {
            options: [...s.topicVote.options],
            deadline: s.topicVote.deadline,
            votedCount: Object.keys(s.topicVote.votes).length,
          }
        : null,
    coopTarget: s.settings.subMode === 'COOP' ? (s.settings.coopTarget ?? null) : null,
    events,
  };
}
