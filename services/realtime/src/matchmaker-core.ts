/**
 * Pure ranked matchmaking queue (plan §03.3 排位配對, T05-01). Consumer of config.matchmaking:
 * window starts at ±rangeStart, widens by rangeStep every stepIntervalMs up to rangeMax; both tickets must accept
 * each other's current window. Oldest ticket is served first; ties broken by smallest rating gap then join order.
 * After promptAfterMs a waiting player gets a QUEUE_STATUS prompt (e.g. suggest the other answer mode / a room).
 */
import { compatible, searchRange, type MatchmakingRules } from '@ka/game-engine';

export interface QueueTicket {
  userId: string;
  nickname: string;
  rating: number;
  seasonId: string;
  releaseId: string;
  lockId: string;
  sessionId: string;
  joinedAt: number;
  prompted: boolean;
}

export interface QueueState {
  answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  tickets: QueueTicket[];
  /** last opponent per user: avoid immediate rematch while anyone else is compatible */
  lastOpponent: Record<string, string>;
}

export interface Pairing {
  a: QueueTicket;
  b: QueueTicket;
}

export function emptyQueue(answerMode: QueueState['answerMode']): QueueState {
  return { answerMode, tickets: [], lastOpponent: {} };
}

export function enqueue(s: QueueState, t: Omit<QueueTicket, 'prompted'>): QueueState {
  const others = s.tickets.filter((x) => x.userId !== t.userId);
  const prior = s.tickets.find(
    (x) => x.userId === t.userId && x.seasonId === t.seasonId && x.lockId === t.lockId && x.sessionId === t.sessionId,
  );
  // re-joining (reconnect) keeps the original position and widening window
  return {
    ...s,
    tickets: [...others, { ...t, joinedAt: prior?.joinedAt ?? t.joinedAt, prompted: prior?.prompted ?? false }].sort(
      (x, y) => x.joinedAt - y.joinedAt,
    ),
  };
}

export function dequeue(s: QueueState, userId: string): QueueState {
  return { ...s, tickets: s.tickets.filter((t) => t.userId !== userId) };
}

/** Form as many pairs as possible at `now`. Returns the remaining queue, pairs, and users to prompt. */
export function matchTick(
  rules: MatchmakingRules,
  s: QueueState,
  now: number,
): { state: QueueState; pairs: Pairing[]; prompts: { userId: string; waitedMs: number; range: number }[] } {
  const pool = [...s.tickets].sort((x, y) => x.joinedAt - y.joinedAt);
  const used = new Set<string>();
  const pairs: Pairing[] = [];
  for (const a of pool) {
    if (used.has(a.userId)) continue;
    let best: QueueTicket | null = null;
    let bestScore = Infinity;
    for (const b of pool) {
      if (b.userId === a.userId || used.has(b.userId) || b.seasonId !== a.seasonId || b.releaseId !== a.releaseId)
        continue;
      if (
        !compatible(
          rules,
          { rating: a.rating, waitedMs: now - a.joinedAt },
          { rating: b.rating, waitedMs: now - b.joinedAt },
        )
      )
        continue;
      const rematch = s.lastOpponent[a.userId] === b.userId ? 1_000_000 : 0;
      const score = rematch + Math.abs(a.rating - b.rating);
      if (score < bestScore) {
        best = b;
        bestScore = score;
      }
    }
    if (best) {
      // allow an immediate rematch only if nobody else was compatible
      used.add(a.userId);
      used.add(best.userId);
      pairs.push({ a, b: best });
    }
  }
  const lastOpponent = { ...s.lastOpponent };
  for (const p of pairs) {
    lastOpponent[p.a.userId] = p.b.userId;
    lastOpponent[p.b.userId] = p.a.userId;
  }
  const prompts: { userId: string; waitedMs: number; range: number }[] = [];
  const tickets = s.tickets
    .filter((t) => !used.has(t.userId))
    .map((t) => {
      const waited = now - t.joinedAt;
      if (!t.prompted && waited >= rules.promptAfterMs) {
        prompts.push({ userId: t.userId, waitedMs: waited, range: searchRange(rules, waited) });
        return { ...t, prompted: true };
      }
      return t;
    });
  return { state: { ...s, tickets, lastOpponent }, pairs, prompts };
}

/** Next instant the queue should be re-evaluated (window widening / prompt). */
export function nextQueueAlarm(rules: MatchmakingRules, s: QueueState, now: number): number | null {
  if (s.tickets.length === 0) return null;
  const times: number[] = [];
  for (const t of s.tickets) {
    const waited = now - t.joinedAt;
    if (searchRange(rules, waited) < rules.rangeMax)
      times.push(t.joinedAt + (Math.floor(waited / rules.stepIntervalMs) + 1) * rules.stepIntervalMs);
    if (!t.prompted) times.push(t.joinedAt + rules.promptAfterMs);
  }
  return times.length ? Math.max(now + 250, Math.min(...times)) : null;
}
