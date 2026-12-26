/**
 * Category Survival (逛三園) client helpers. Everything here formats what the server sent (CS_UPDATE, SNAPSHOT.survival,
 * MATCH_END); the client never judges answers, keeps the bank or decides who is out. Pure, so it is unit tested.
 */

export type CsOutcome = 'FIRST_OUT' | 'LAST_SURVIVOR';
export type CsEliminationReason = 'TIMEOUT' | 'PASS' | 'LEFT';
export type CsSettledReason = 'ELIMINATION' | 'LAST_SURVIVOR' | 'BANK_EXHAUSTED' | 'ANSWER_CAP' | 'DISPUTE_DRAW';

export interface CsPlayerView {
  id: string;
  alive: boolean;
  eliminatedReason: CsEliminationReason | null;
  eliminatedOrder: number | null;
  accepted: number;
}

export interface CsPlacementView {
  playerId: string;
  rank: number;
  won: boolean;
  accepted: number;
}

/** publicCsView in packages/game-engine/src/category-survival.ts */
export interface CsView {
  phase: 'LOBBY' | 'TOPIC_VOTE' | 'CATEGORY_REVEAL' | 'TURN' | 'CHALLENGE' | 'VOTING' | 'SETTLED' | 'CANCELLED';
  rev?: number;
  settings: {
    categoryId: string;
    outcome: CsOutcome;
    maxPlayers: number;
    turnSeconds: number;
    allowSpectators: boolean;
    validationMode?: CsValidationMode;
    customCategory?: { title: string; rules?: string };
  };
  categoryId: string | null;
  order: string[];
  players: CsPlayerView[];
  currentPlayerId: string | null;
  turnDeadline: number | null;
  revealUntil: number | null;
  accepted: {
    playerId: string;
    canonical: string;
    tookMs: number;
    viaConsensus?: boolean;
    evidence?: 'UNCHALLENGED' | 'MAJORITY' | 'UNANIMOUS';
  }[];
  pausedRemainingMs?: number | null;
  activeVote?: {
    voteId: string;
    submitterId: string;
    candidateText: string;
    deadline: number;
    eligibleVoterIds: string[];
    votedCount: number;
    totalEligible: number;
    policy?: 'MAJORITY' | 'UNANIMOUS';
    threshold?: number;
  } | null;
  /** V7 Challenge mode: an answer waiting out its challenge window. Only counts and ids are public. */
  pending?: {
    pendingId: string;
    submitterId: string;
    candidateText: string;
    deadline: number;
    eligibleVoterIds: string[];
    acceptedBy: string[];
    totalEligible: number;
  } | null;
  disputeSkips?: Record<string, number>;
  wordChainNextEdge?: string | null;
  twoPlayerVetoWarning?: boolean;
  finalDuel: boolean;
  settledReason: CsSettledReason | null;
  placements: CsPlacementView[] | null;
}

export type CsEventView =
  | { type: 'category_reveal'; categoryId: string; revealUntil: number; order: string[] }
  | { type: 'turn'; playerId: string; deadline: number; turnMs: number; finalDuel: boolean }
  | { type: 'accepted'; playerId: string; canonical: string; tookMs: number }
  | { type: 'rejected'; playerId: string; result: 'DUPLICATE' | 'INVALID'; reason?: string; canonical?: string }
  | { type: 'eliminated'; playerId: string; reason: CsEliminationReason }
  | { type: 'final_duel'; playerIds: [string, string] }
  | { type: 'challenge_started'; pendingId: string; submitterId: string; candidateText: string; deadline: number }
  | {
      type: 'challenge_completed';
      pendingId: string;
      outcome: 'UNCHALLENGED' | 'ACCEPTED_BY_ALL' | 'CHALLENGED' | 'SUBMITTER_LEFT';
    }
  | { type: 'dispute_skip'; playerId: string; candidateText: string; skipsLeft: number }
  | { type: 'settled'; reason: CsSettledReason; placements: CsPlacementView[] }
  | { type: 'cancelled' };

/** One category as GET /v1/survival/categories lists it (no answers are ever sent). */
export interface CsCategory {
  id: string;
  nameZhTW: string;
  nameEn: string;
  difficulty: string;
  ageRating: string;
  coverAssetId: string | null;
  iconAssetId: string | null;
  maxPlayers: number;
}

export type CsValidationMode = 'SYSTEM_STRICT' | 'SYSTEM_CONSENSUS' | 'SYSTEM_CHALLENGE' | 'CUSTOM_CATEGORY';

/** Player-facing names of the judging modes (V7 §6). */
export const validationModeLabel: Record<CsValidationMode, string> = {
  SYSTEM_STRICT: '嚴格模式',
  SYSTEM_CONSENSUS: '共識模式',
  SYSTEM_CHALLENGE: '挑戰模式',
  CUSTOM_CATEGORY: '自訂分類',
};

export const validationModeHint: Record<CsValidationMode, string> = {
  SYSTEM_STRICT: '只算題庫裡的答案。',
  SYSTEM_CONSENSUS: '題庫外的答案由其他玩家投票，過半同意就算數。',
  SYSTEM_CHALLENGE: '題庫外的答案先算數，4 秒內有人挑戰才進入投票。',
  CUSTOM_CATEGORY: '自己出分類，答案由大家判斷；兩人對戰時爭議會跳過該回合。',
};

export interface CsCatalog {
  enabled: boolean;
  turnSecondsOptions: number[];
  defaultTurnSeconds: number;
  categories: CsCategory[];
  consensusEnabled?: boolean;
  customEnabled?: boolean;
  challengeEnabled?: boolean;
  defaultValidationMode?: CsValidationMode;
}

/** MATCH_END standings for a survival room (survivalStandings in services/realtime/src/room-core.ts). */
export interface CsStanding {
  userId: string;
  nickname: string;
  rank: number;
  won: boolean;
  accepted: number;
  eliminatedReason: CsEliminationReason | null;
  abandoned: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Reads a server view defensively: anything malformed is dropped rather than half-rendered. */
export function parseCsView(v: unknown): CsView | null {
  if (!isObj(v) || typeof v.phase !== 'string' || !Array.isArray(v.order) || !Array.isArray(v.players)) return null;
  if (!isObj(v.settings) || !Array.isArray(v.accepted)) return null;
  return v as unknown as CsView;
}

export function parseCsEvents(v: unknown): CsEventView[] {
  return Array.isArray(v) ? v.filter((e): e is CsEventView => isObj(e) && typeof e.type === 'string') : [];
}

/** Only the catalog's own enabled flag shows the mode; a missing or malformed catalog keeps it hidden. */
export function parseCatalog(v: unknown): CsCatalog | null {
  if (!isObj(v) || v.enabled !== true || !Array.isArray(v.categories) || !Array.isArray(v.turnSecondsOptions))
    return null;
  const options = v.turnSecondsOptions.filter((n): n is number => Number.isInteger(n) && (n as number) > 0);
  if (!options.length) return null;
  const categories = v.categories.filter(
    (c): c is CsCategory =>
      isObj(c) &&
      typeof c.id === 'string' &&
      typeof c.nameZhTW === 'string' &&
      Number.isInteger(c.maxPlayers) &&
      Number(c.maxPlayers) >= 2,
  );
  const def = Number(v.defaultTurnSeconds);
  return {
    enabled: true,
    turnSecondsOptions: options,
    defaultTurnSeconds: options.includes(def) ? def : options[0]!,
    categories,
    consensusEnabled: v.consensusEnabled === true,
    customEnabled: v.customEnabled === true,
    challengeEnabled: v.challengeEnabled === true,
    defaultValidationMode:
      v.defaultValidationMode === 'SYSTEM_CONSENSUS' || v.defaultValidationMode === 'SYSTEM_CHALLENGE'
        ? v.defaultValidationMode
        : 'SYSTEM_STRICT',
  };
}

/** Modes the room creator can pick, in display order; system modes require a published category. */
export function availableModes(cs: CsCatalog | null): CsValidationMode[] {
  if (!cs) return [];
  if (!cs.categories.length) return cs.customEnabled ? ['CUSTOM_CATEGORY'] : [];
  return [
    'SYSTEM_STRICT',
    ...(cs.challengeEnabled ? (['SYSTEM_CHALLENGE'] as const) : []),
    ...(cs.consensusEnabled ? (['SYSTEM_CONSENSUS'] as const) : []),
    ...(cs.customEnabled ? (['CUSTOM_CATEGORY'] as const) : []),
  ];
}

/**
 * Local duplicate hint for the answer wall (V7 §6): compares a typed guess with what the wall already shows, after the
 * same light folding the player would expect (width, case, spaces). Advisory only: the server still judges.
 */
export function foldForWall(t: string): string {
  return t
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function localDuplicate(accepted: readonly { canonical: string }[], typed: string): string | null {
  const k = foldForWall(typed);
  if (!k) return null;
  return accepted.find((a) => foldForWall(a.canonical) === k)?.canonical ?? null;
}

/** Whether I may challenge or accept the open pending answer (not my own, I am an eligible voter). */
export function canChallenge(view: CsView | null, meId: string | undefined): boolean {
  const p = view?.pending;
  if (!view || !meId || view.phase !== 'CHALLENGE' || !p) return false;
  if (p.submitterId === meId) return false;
  return p.eligibleVoterIds.includes(meId) && !p.acceptedBy.includes(meId);
}

export function buildCsChallengePayload(pendingId: string, action: 'CHALLENGE' | 'ACCEPT') {
  return { pendingId, action };
}

/** Text for the vote rule under the ballot. */
export function voteRuleText(v: NonNullable<CsView['activeVote']>): string {
  if (v.policy === 'UNANIMOUS') return '所有具資格玩家皆須同意';
  const need = v.threshold ?? Math.floor(v.totalEligible / 2) + 1;
  return `需 ${need} 票同意（過半）`;
}

// Random play must fit at least one of the published banks.
export function randomCategoryLimit(categories: CsCategory[]) {
  return categories.reduce((cap, c) => Math.max(cap, c.maxPlayers), 0);
}

/** Seats to offer for a category: 2 up to the smallest of the room cap and the category's own cap. */
export function survivalSeatSteps(roomMax: number, category?: Pick<CsCategory, 'maxPlayers'> | null): number[] {
  const top = Math.max(2, Math.min(8, Math.floor(roomMax), Math.floor(category?.maxPlayers ?? 8)));
  const out: number[] = [];
  for (let n = 2; n <= top; n++) out.push(n);
  return out;
}

export const outcomeLabel = (o: CsOutcome) => (o === 'FIRST_OUT' ? '最先出局者輸' : '最後存活者贏');
export const outcomeHint = (o: CsOutcome) =>
  o === 'FIRST_OUT' ? '第一位答不出來的人出局，這局就結束。' : '答不出來就出局，留到最後的人獲勝。';

export const eliminationText: Record<CsEliminationReason, string> = {
  TIMEOUT: '時間到',
  PASS: '放棄',
  LEFT: '離開',
};

export function categoryName(
  view: (Pick<CsView, 'categoryId'> & Partial<Pick<CsView, 'settings'>>) | null,
  categories: readonly CsCategory[],
): string {
  if (view?.settings?.customCategory) return view.settings.customCategory.title;
  const id = view?.categoryId;
  if (!id) return '分類揭曉中…';
  return categories.find((c) => c.id === id)?.nameZhTW ?? id;
}

export const isMyTurn = (view: CsView | null, me: string | undefined) =>
  !!view && !!me && view.phase === 'TURN' && view.currentPlayerId === me;

/** Who answers now and the two after them, as the plates of the page show it. */
export function turnLine(view: CsView): { now: string; next: string | null; after: string | null } {
  const alive = new Set(view.players.filter((p) => p.alive).map((p) => p.id));
  const now = view.currentPlayerId ?? view.order.find((id) => alive.has(id)) ?? view.order[0] ?? '';
  const from = view.order.indexOf(now);
  // the ones behind the current player first, then around the table
  const line = [...view.order.slice(from + 1), ...view.order.slice(0, Math.max(0, from))].filter((id) => alive.has(id));
  return { now, next: line[0] ?? null, after: line[1] ?? (alive.has(now) ? now : (line[0] ?? null)) };
}

export type CsCue =
  | 'cs_category_reveal'
  | 'cs_your_turn'
  | 'cs_spotlight'
  | 'cs_valid'
  | 'cs_duplicate'
  | 'cs_invalid'
  | 'cs_eliminated'
  | 'cs_final_duel'
  | 'cs_survivor'
  | 'cs_first_out';

/**
 * Sounds for one CS_UPDATE. Other players' rejected guesses make no sound (spec: rejected text stays private, and a
 * stream of buzzers for someone else's turn is noise). One cue per kind per update.
 */
export function cuesFor(events: readonly CsEventView[], me: string | undefined, hideOthers = false): CsCue[] {
  const out: CsCue[] = [];
  const add = (c: CsCue) => {
    if (!out.includes(c)) out.push(c);
  };
  for (const e of events) {
    switch (e.type) {
      case 'category_reveal':
        add('cs_category_reveal');
        break;
      case 'turn':
        if (e.playerId === me) add('cs_your_turn');
        else if (!hideOthers) add('cs_spotlight');
        break;
      case 'accepted':
        if (e.playerId === me || !hideOthers) add('cs_valid');
        break;
      case 'rejected':
        if (e.playerId === me) add(e.result === 'DUPLICATE' ? 'cs_duplicate' : 'cs_invalid');
        break;
      case 'eliminated':
        add('cs_eliminated');
        break;
      case 'final_duel':
        add('cs_final_duel');
        break;
      case 'settled': {
        const mine = e.placements.find((p) => p.playerId === me);
        if (mine) add(mine.won ? 'cs_survivor' : 'cs_first_out');
        break;
      }
    }
  }
  return out;
}

/** The line shown to me after my own guess was refused by the judge. Never shows another player's guess. */
export function myRejection(events: readonly CsEventView[], me: string | undefined): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.type === 'rejected' && e.playerId === me)
      return e.result === 'DUPLICATE'
        ? `「${e.canonical ?? '這個答案'}」已經有人說過了，再想一個。`
        : '這個答案不在本分類裡，再想一個。';
  }
  return null;
}

/** A short line for the event ticker, from the viewer's side. */
export function eventLine(e: CsEventView, me: string | undefined, name: (id: string) => string): string | null {
  const who = (id: string) => (id === me ? '你' : name(id));
  switch (e.type) {
    case 'turn':
      return e.playerId === me ? '輪到你了！' : `輪到 ${name(e.playerId)}`;
    case 'accepted':
      return `${who(e.playerId)}：${e.canonical} ✓`;
    case 'eliminated':
      return `${who(e.playerId)} 出局（${eliminationText[e.reason]}）`;
    case 'final_duel':
      return `最終對決：${who(e.playerIds[0])} vs ${who(e.playerIds[1])}`;
    case 'cancelled':
      return '這一局已取消';
    case 'challenge_started':
      return `${who(e.submitterId)} 提出「${e.candidateText}」，可以挑戰`;
    case 'challenge_completed':
      return e.outcome === 'CHALLENGED' ? '有人挑戰，進入投票' : null;
    case 'dispute_skip':
      return `「${e.candidateText}」有爭議，${who(e.playerId)} 跳過本回合`;
    default:
      return null;
  }
}

export function settledText(reason: CsSettledReason | null): string {
  switch (reason) {
    case 'BANK_EXHAUSTED':
      return '本分類的答案都被說完了，存活的人一起獲勝。';
    case 'ANSWER_CAP':
      return '答案數到達上限，存活的人一起獲勝。';
    case 'ELIMINATION':
      return '有人出局，這一局結束。';
    case 'LAST_SURVIVOR':
      return '只剩一人存活，這一局結束。';
    case 'DISPUTE_DRAW':
      return '爭議太多，這一局以平手結束。';
    default:
      return '';
  }
}

export function parseStandings(v: unknown): CsStanding[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((s): s is Record<string, unknown> => isObj(s) && typeof s.userId === 'string')
    .map(
      (s): CsStanding => ({
        userId: String(s.userId),
        nickname: typeof s.nickname === 'string' ? s.nickname : '',
        rank: Number.isInteger(s.rank) ? Number(s.rank) : 0,
        won: s.won === true,
        accepted: Number.isInteger(s.accepted) ? Number(s.accepted) : 0,
        eliminatedReason:
          s.eliminatedReason === 'TIMEOUT' || s.eliminatedReason === 'PASS' || s.eliminatedReason === 'LEFT'
            ? s.eliminatedReason
            : null,
        abandoned: s.abandoned === true,
      }),
    )
    .sort((a, b) => (a.rank || 99) - (b.rank || 99));
}

/** Request body for POST /v1/rooms (CreateSurvivalRoomReqZ). */
export function survivalRoomRequest(input: {
  categoryId: string;
  outcome: CsOutcome;
  turnSeconds: number;
  maxPlayers: number;
  validationMode?: CsValidationMode;
  customCategory?: { title: string; rules?: string };
}) {
  return {
    mode: 'CATEGORY_SURVIVAL' as const,
    categoryId: input.categoryId,
    outcome: input.outcome,
    turnSeconds: input.turnSeconds,
    maxPlayers: input.maxPlayers,
    ...(input.validationMode ? { validationMode: input.validationMode } : {}),
    ...(input.customCategory ? { customCategory: input.customCategory } : {}),
  };
}

/** Rules card in the lobby of a survival room, from the room's own settings. */
export function survivalLobbyLines(
  s: {
    categoryId: string;
    outcome: CsOutcome;
    turnSeconds: number;
    customCategory?: { title: string; rules?: string };
  },
  categories: readonly Pick<CsCategory, 'id' | 'nameZhTW'>[],
): string[] {
  const cat =
    s.customCategory?.title ??
    (s.categoryId === 'random'
      ? '開局時隨機揭曉'
      : (categories.find((c) => c.id === s.categoryId)?.nameZhTW ?? s.categoryId));
  return [
    `分類：${cat}`,
    ...(s.customCategory?.rules ? [s.customCategory.rules] : []),
    `${outcomeLabel(s.outcome)}：${outcomeHint(s.outcome)}`,
    `每回合 ${s.turnSeconds} 秒，說過的答案不能重複；答錯可以再試，時間到或放棄就出局。`,
    '開局順序由伺服器隨機決定，剩兩人時進入最終對決。',
  ];
}

/** V5 Answer Wall search filter (A06): filters already-accepted answers client-side without exposing any bank. */
export function filterAcceptedAnswers<T extends { canonical: string }>(accepted: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...accepted];
  return accepted.filter((a) => a.canonical.toLowerCase().includes(q));
}

/** Whether the local player can vote on the currently active consensus vote (A05). */
export function canVoteInActiveVote(view: CsView | null, meId: string | undefined): boolean {
  if (!view || !meId || view.phase !== 'VOTING' || !view.activeVote) return false;
  if (view.activeVote.submitterId === meId) return false;
  return view.activeVote.eligibleVoterIds.includes(meId);
}

/**
 * Apply a compact CS_DELTA payload onto the local CsView (G02).
 * Detects revision gaps (`needsResync: true`) so the client requests a fresh SNAPSHOT if any frame was missed.
 */
export function applyCsDelta(
  prev: CsView,
  delta: {
    rev: number;
    phase: CsView['phase'];
    currentPlayerId: string | null;
    turnDeadline: number | null;
    pausedRemainingMs?: number | null;
    pending?: CsView['pending'];
    acceptedCount: number;
    wordChainNextEdge?: string | null;
    finalDuel: boolean;
    players?: CsView['players'];
    activeVote?: CsView['activeVote'];
    events: CsEventView[];
  },
): { view: CsView; needsResync: boolean } {
  const prevRev = prev.rev ?? 0;
  // Ignore duplicate or stale out-of-order revisions without rolling back state or duplicating answers
  if (prevRev > 0 && delta.rev <= prevRev) {
    return { view: prev, needsResync: false };
  }
  if (prevRev > 0 && delta.rev > prevRev + 1) {
    return { view: prev, needsResync: true };
  }
  const accepted = [...prev.accepted];
  const existingKeys = new Set(accepted.map((a) => `${a.playerId}:${a.canonical}:${a.tookMs}`));
  for (const ev of delta.events) {
    if (ev.type === 'accepted') {
      const k = `${ev.playerId}:${ev.canonical}:${ev.tookMs}`;
      if (!existingKeys.has(k)) {
        existingKeys.add(k);
        accepted.push({ playerId: ev.playerId, canonical: ev.canonical, tookMs: ev.tookMs });
      }
    }
  }
  const needsResync = accepted.length !== delta.acceptedCount;
  return {
    view: {
      ...prev,
      rev: delta.rev,
      phase: delta.phase,
      currentPlayerId: delta.currentPlayerId,
      turnDeadline: delta.turnDeadline,
      pausedRemainingMs: delta.pausedRemainingMs ?? null,
      wordChainNextEdge: delta.wordChainNextEdge ?? prev.wordChainNextEdge,
      finalDuel: delta.finalDuel,
      players: delta.players ?? prev.players,
      activeVote: delta.phase === 'VOTING' ? (delta.activeVote ?? prev.activeVote ?? null) : null,
      pending: delta.phase === 'CHALLENGE' ? (delta.pending ?? prev.pending ?? null) : null,
      accepted,
    },
    needsResync,
  };
}

/** Keep the mobile callback and strict WebSocket payload in agreement. */
export function buildCsVotePayload(voteId: string, choice: 'ACCEPT' | 'REJECT' | 'UNSURE') {
  return { voteId, choice };
}

/** Categories the room form lists for a search text; the chosen one stays visible, first, when the search hides it. */
export function pickerCategories(all: readonly CsCategory[], query: string, chosen: string): CsCategory[] {
  const fold = (s: string) => s.normalize('NFKC').toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  const found = all.filter((c) => words.every((w) => fold(c.nameZhTW).includes(w)));
  const hidden = found.some((c) => c.id === chosen) ? undefined : all.find((c) => c.id === chosen);
  return hidden ? [hidden, ...found] : found;
}

export type HostPose = 'listen' | 'cheer' | 'puzzled';

/** What the host corgi does: a counted answer comes first, then a refused one or the last seconds of a turn. */
export function hostPose(x: { cheering: boolean; refused: boolean; left: number | null }): HostPose {
  if (x.cheering) return 'cheer';
  return x.refused || (x.left !== null && x.left <= 5000) ? 'puzzled' : 'listen';
}

/** The host's share of the answer wall: what the words leave free, but never so much that the newest rows go. */
export function hostSize(room: number, words: number): number {
  if (room < 170) return 0;
  return Math.round(Math.max(84, Math.min(200, room - words - 12)));
}
