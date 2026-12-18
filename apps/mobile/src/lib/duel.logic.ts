/**
 * 極限攻防 (Quiz Duel) view helpers. The server owns the clocks, the judging and the turn; the client only parses the
 * public view from DUEL_UPDATE / SNAPSHOT and draws it. Clocks arrive "as of clocksAt": the active clock keeps
 * running from turnStartedAt, so the running deadline is turnStartedAt + clock.
 */
import type { PublicQuestion } from './types';

export type DuelPhase = 'HANDOFF' | 'TURN' | 'LEG_BREAK' | 'SETTLED';

export interface DuelView {
  rev: number;
  phase: DuelPhase;
  leg: number;
  legs: number;
  coin?: 'HEADS' | 'TAILS';
  coinFlipMs?: number;
  active: string;
  phaseEndsAt: number | null;
  turnStartedAt: number | null;
  clocks: Record<string, number>;
  current: Record<string, number | null>;
  wrongOnCurrent: number;
  legWinners: (string | null)[];
  legsWon: Record<string, number>;
  rules: {
    legBreakMs?: number;
    initialMs: number;
    wrongPenaltyMs: number;
    skipPenaltyMs: number;
    maxWrongPerQuestion: number;
  };
  winner: string | null;
  endReason: 'LEGS' | 'FORFEIT' | 'OUT_OF_QUESTIONS' | null;
}

export type DuelEventView =
  | { type: 'TURN_START'; userId: string; leg: number }
  | { type: 'HANDOFF'; from: string | null; to: string }
  | { type: 'CORRECT'; userId: string; questionIndex: number; elapsedMs: number }
  | { type: 'WRONG'; userId: string; penaltyMs: number; attempts: number }
  | { type: 'SKIPPED'; userId: string; questionIndex: number; penaltyMs: number; reason: 'SKIP' | 'MAX_WRONG' }
  | { type: 'LEG_END'; leg: number; winner: string | null; reason: 'CLOCK' | 'FORFEIT' | 'POOL' }
  | { type: 'LEG_BREAK'; nextLeg: number; first: string }
  | { type: 'MATCH_END'; winner: string | null; reason: string };

export interface DuelUpdate {
  view: DuelView;
  events: DuelEventView[];
  questions: Record<string, PublicQuestion>;
  reveals: Record<string, string | null>;
}

const PHASES: readonly DuelPhase[] = ['HANDOFF', 'TURN', 'LEG_BREAK', 'SETTLED'];
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export function parseDuelView(raw: unknown): DuelView | null {
  const d = obj(raw);
  if (!PHASES.includes(d.phase as DuelPhase) || typeof d.active !== 'string') return null;
  const clocks: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(d.clocks))) clocks[k] = num(v);
  const current: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(obj(d.current))) current[k] = typeof v === 'number' ? v : null;
  const legsWon: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(d.legsWon))) legsWon[k] = num(v);
  const rules = obj(d.rules);
  return {
    rev: num(d.rev),
    phase: d.phase as DuelPhase,
    leg: num(d.leg),
    legs: num(d.legs, 2),
    ...(d.coin === 'HEADS' || d.coin === 'TAILS' ? { coin: d.coin, coinFlipMs: num(rules.coinFlipMs) } : {}),
    active: d.active,
    phaseEndsAt: typeof d.phaseEndsAt === 'number' ? d.phaseEndsAt : null,
    turnStartedAt: typeof d.turnStartedAt === 'number' ? d.turnStartedAt : null,
    clocks,
    current,
    wrongOnCurrent: num(d.wrongOnCurrent),
    legWinners: Array.isArray(d.legWinners) ? d.legWinners.map((w) => (typeof w === 'string' ? w : null)) : [],
    legsWon,
    rules: {
      legBreakMs: Math.max(num(rules.legBreakMs), num(rules.coinFlipMs)),
      initialMs: num(rules.initialMs, 60_000),
      wrongPenaltyMs: num(rules.wrongPenaltyMs),
      skipPenaltyMs: num(rules.skipPenaltyMs),
      maxWrongPerQuestion: num(rules.maxWrongPerQuestion, 3),
    },
    winner: typeof d.winner === 'string' ? d.winner : null,
    endReason: (d.endReason as DuelView['endReason']) ?? null,
  };
}

/** Parses a DUEL_UPDATE payload (or a snapshot's `duel` field); null when it is not a duel. */
export function parseDuelUpdate(raw: unknown): DuelUpdate | null {
  const p = obj(raw);
  const view = parseDuelView(p.duel);
  if (!view) return null;
  const events = (Array.isArray(p.events) ? p.events : []).filter(
    (e): e is DuelEventView => !!e && typeof e === 'object' && typeof (e as { type?: unknown }).type === 'string',
  );
  const questions: Record<string, PublicQuestion> = {};
  for (const [k, v] of Object.entries(obj(p.questions))) questions[k] = v as PublicQuestion;
  const reveals: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(obj(p.reveals))) {
    const c = obj(v).canonical;
    reveals[k] = typeof c === 'string' ? c : null;
  }
  return { view, events, questions, reveals };
}

/** When the running clock of `userId` reaches zero (only the active player in a turn has one). */
export function runningDeadline(v: DuelView, userId: string): number | null {
  if (v.phase !== 'TURN' || v.active !== userId || v.turnStartedAt === null) return null;
  return v.turnStartedAt + (v.clocks[userId] ?? 0);
}

/** Clock text such as 0:58 or 0:05.4 under ten seconds. */
export function clockText(ms: number): string {
  const left = Math.max(0, ms);
  if (left < 10_000) return `0:0${(Math.floor(left / 100) / 10).toFixed(1)}`;
  const s = Math.ceil(left / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const secs = (ms: number) => `${Math.round(ms / 100) / 10} 秒`;

/** One ticker line per event, in Traditional Chinese; null for events the screen already shows. */
export function duelEventLine(
  e: DuelEventView,
  meId: string | undefined,
  nameOf: (id: string) => string,
  reveals: Record<string, string | null> = {},
): string | null {
  const who = (id: string | null) => (id === null ? '' : id === meId ? '你' : nameOf(id));
  switch (e.type) {
    case 'CORRECT': {
      const a = reveals[String(e.questionIndex)];
      return `${who(e.userId)}答對了${a ? `「${a}」` : ''}，換人作答`;
    }
    case 'WRONG':
      return `${who(e.userId)}答錯，扣 ${secs(e.penaltyMs)}`;
    case 'SKIPPED': {
      const a = reveals[String(e.questionIndex)];
      const answer = a ? `（答案：${a}）` : '';
      return e.reason === 'MAX_WRONG'
        ? `${who(e.userId)}答錯太多次，系統換題${answer}`
        : `${who(e.userId)}跳過，扣 ${secs(e.penaltyMs)}${answer}`;
    }
    case 'LEG_END':
      if (e.winner === null) return `第 ${e.leg + 1} 局平手`;
      return e.reason === 'FORFEIT'
        ? `第 ${e.leg + 1} 局：${who(e.winner)}獲勝（對手離開）`
        : `第 ${e.leg + 1} 局：${who(e.winner)}獲勝`;
    case 'LEG_BREAK':
      return `第 ${e.nextLeg + 1} 局由${who(e.first)}先答`;
    default:
      return null;
  }
}

/** Cue to play for an event, from my point of view (the screen decides whether cues are on). */
export function duelCue(e: DuelEventView, meId: string | undefined) {
  if (e.type === 'CORRECT') return e.userId === meId ? ('correct' as const) : ('buzz_in' as const);
  if (e.type === 'WRONG' && e.userId === meId) return 'wrong' as const;
  if (e.type === 'TURN_START' && e.userId === meId) return 'question' as const;
  return null;
}

/** Big result line: legs won by me and by the opponent, and how the match ended. */
export function duelResultText(v: DuelView, meId: string | undefined) {
  const opp = Object.keys(v.legsWon).find((u) => u !== meId) ?? '';
  const mine = meId ? (v.legsWon[meId] ?? 0) : 0;
  const theirs = v.legsWon[opp] ?? 0;
  const outcome = v.winner === null ? 'draw' : v.winner === meId ? 'win' : 'lose';
  const reason =
    v.endReason === 'FORFEIT'
      ? '對手離開，剩下的局數判給留下的一方。'
      : v.endReason === 'OUT_OF_QUESTIONS'
        ? '本場題目用完，依剩餘時間判定。'
        : v.winner === null
          ? '局數相同為和局，不以毫秒分勝負。'
          : null;
  return { score: `${mine} : ${theirs}`, outcome, reason } as const;
}

/** The answer box only accepts what the server would: trimmed, not empty, within the release's length limit. */
export function canSendDuelAnswer(text: string, maxScalars = 64) {
  const t = text.trim();
  return t.length > 0 && [...t].length <= maxScalars;
}

// ------------------------------------------------------------------ ranked topic pick (ADR 0037)

export interface DuelTopicOption {
  topicId: string;
  name: string;
}

export interface DuelTopicPick {
  options: DuelTopicOption[];
  /** local time when the pick closes (the server sent the time left, so clock skew does not matter) */
  closesAt: number;
  myPick: string | null;
  picked: Record<string, boolean>;
  done: boolean;
}

export interface DuelLegTopic {
  topicId: string;
  name: string;
  ownerUserId: string | null;
}

/** DUEL_TOPICS payload (or SNAPSHOT.duelTopics); null when it is not well formed. */
export function parseDuelTopics(raw: unknown, receivedAt: number): DuelTopicPick | null {
  const d = obj(raw);
  if (!Array.isArray(d.options)) return null;
  const options = d.options
    .map(obj)
    .filter((o) => typeof o.topicId === 'string' && typeof o.name === 'string')
    .map((o) => ({ topicId: o.topicId as string, name: o.name as string }));
  if (!options.length) return null;
  const picked = Object.fromEntries(Object.entries(obj(d.picked)).map(([u, v]) => [u, v === true]));
  return {
    options,
    closesAt: receivedAt + Math.max(0, num(d.msLeft)),
    myPick: typeof d.myPick === 'string' ? d.myPick : null,
    picked,
    done: d.done === true,
  };
}

/** The legs of a topic-pick match (MATCH_START.duel.legs or SNAPSHOT.duelLegs); [] when absent. */
export function parseDuelLegs(raw: unknown): DuelLegTopic[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(obj)
    .filter((l) => typeof l.topicId === 'string' && typeof l.name === 'string')
    .map((l) => ({
      topicId: l.topicId as string,
      name: l.name as string,
      ownerUserId: typeof l.ownerUserId === 'string' ? l.ownerUserId : null,
    }));
}

/** 「第 1 局・水果（你選的）」 for the leg on screen; null when the match has no topic legs. */
export function legTopicText(
  legs: DuelLegTopic[],
  leg: number,
  meId: string | undefined,
  nameOf: (userId: string) => string,
): string | null {
  const l = legs[leg];
  if (!l) return null;
  const who = l.ownerUserId === null ? '隨機抽出' : l.ownerUserId === meId ? '你選的' : `${nameOf(l.ownerUserId)}選的`;
  return `${l.name}（${who}）`;
}

// ------------------------------------------------------------------ image-first layout

export interface DuelLayoutInput {
  /** height of the stage container as laid out (the window minus the header, footer and safe areas) */
  stageHeight: number;
  /** how much of the stage the keyboard covers (0 when it is hidden or the window already shrank) */
  keyboardOverlap: number;
  /** measured heights of the fixed parts: the clock board, the prompt line and the answer row */
  boardHeight: number;
  promptHeight: number;
  answerHeight: number;
  /** vertical gaps between the parts, in total */
  gaps: number;
}

/** The smallest the picture may get; below it the board turns compact first (DuelStage). */
export const DUEL_MIN_IMAGE = 120;

/**
 * Height of the picture so that it fills what is left above the keyboard and never disappears: the stage minus the
 * keyboard's overlap and the fixed parts, at least DUEL_MIN_IMAGE.
 */
export function duelImageHeight(p: DuelLayoutInput): number {
  const left = p.stageHeight - p.keyboardOverlap - p.boardHeight - p.promptHeight - p.answerHeight - p.gaps;
  return Math.max(DUEL_MIN_IMAGE, Math.floor(left));
}

/** How much of a view the keyboard covers: the part of [top, top + height] below the keyboard's top edge. */
export function keyboardOverlap(viewTop: number, viewHeight: number, keyboardTop: number | null): number {
  if (keyboardTop === null) return 0;
  return Math.max(0, Math.min(viewHeight, viewTop + viewHeight - keyboardTop));
}

/** A spoken answer as typed text: recogniser punctuation and spaces between CJK characters removed. */
export function spokenAnswer(transcript: string): string {
  return transcript
    .replace(/[。，、！？!?,.;；:：「」『』"']/g, '')
    .replace(/(?<=[\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, '')
    .trim();
}
