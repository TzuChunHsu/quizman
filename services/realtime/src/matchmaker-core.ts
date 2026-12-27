/**
 * Pure ranked matchmaking queue (plan §03.3 排位配對, T05-01). Consumer of config.matchmaking:
 * window starts at ±rangeStart, widens by rangeStep every stepIntervalMs up to rangeMax; both tickets must accept
 * each other's current window. Oldest ticket is served first; ties broken by smallest rating gap then join order.
 * After promptAfterMs a waiting player gets a QUEUE_STATUS prompt (e.g. suggest the other answer mode / a room).
 */
import type { PlayerLooks } from '@ka/shared';
import { medianRtt, networkVerdict, RANKED_RTT_SAMPLES, searchRange, type MatchmakingRules } from '@ka/game-engine';

export interface QueueTicket {
  userId: string;
  nickname: string;
  /** public cosmetics from the queue ticket, forwarded into the room ticket at handoff */
  looks?: PlayerLooks;
  rating: number;
  seasonId: string;
  releaseId: string;
  lockId: string;
  sessionId: string;
  joinedAt: number;
  allowRival?: 'ranked';
  rivalAt?: number;
  prompted: boolean;
  /** Recent round trips the queue measured itself (newest last, at most RTT_SAMPLES); never a client-reported value. */
  rttMs?: number[];
  /** The player was told once that their network is over the ranked limit. */
  slowNotified?: boolean;
}

export const RTT_SAMPLES = RANKED_RTT_SAMPLES;

/** Record one measured round trip on a ticket, keeping the newest RTT_SAMPLES. */
export function recordRtt(s: QueueState, lockId: string, rttMs: number): QueueState {
  return {
    ...s,
    tickets: s.tickets.map((t) =>
      t.lockId === lockId
        ? { ...t, rttMs: [...(t.rttMs ?? []), Math.max(0, Math.round(rttMs))].slice(-RTT_SAMPLES) }
        : t,
    ),
  };
}

/** True while the ticket still needs more round-trip samples (the limit is on and fewer than RTT_SAMPLES exist). */
export const needsRttSample = (rules: MatchmakingRules, t: Pick<QueueTicket, 'rttMs'>) =>
  rules.maxRttMs > 0 && (t.rttMs?.length ?? 0) < RTT_SAMPLES;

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

/**
 * How many players' last opponents the queue remembers. The queue state is one Durable Object storage value that is
 * rewritten on every save, so an ever-growing map would make every save slower and, at about 13,000 matches, pass the
 * 2 MB value limit and stop the queue. Only the most recent pairs matter for "no immediate rematch"; when many players
 * are matching, other compatible opponents are almost always available anyway.
 */
export const LAST_OPPONENT_LIMIT = 1000;

/** Remember finished pairings in place, keeping only the most recent `limit` players (insertion order). */
export function rememberPairs(map: Record<string, string>, pairs: [string, string][], limit = LAST_OPPONENT_LIMIT) {
  for (const [a, b] of pairs) {
    delete map[a];
    delete map[b];
    map[a] = b;
    map[b] = a;
  }
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length - limit; i++) delete map[keys[i]!];
  return map;
}

export const rememberPair = (map: Record<string, string>, a: string, b: string, limit = LAST_OPPONENT_LIMIT) =>
  rememberPairs(map, [[a, b]], limit);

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
    tickets: [
      ...others,
      {
        ...t,
        ...(prior?.rivalAt && t.allowRival ? { rivalAt: prior.rivalAt } : {}),
        joinedAt: prior?.joinedAt ?? t.joinedAt,
        prompted: prior?.prompted ?? false,
      },
    ].sort((x, y) => x.joinedAt - y.joinedAt),
  };
}

export function dequeue(s: QueueState, userId: string): QueueState {
  return { ...s, tickets: s.tickets.filter((t) => t.userId !== userId) };
}

/**
 * Best partner for every ticket, in queue order. Same result as comparing every pair (oldest ticket first; smallest
 * rating gap; equal gaps go to the earlier ticket; the last opponent only when nobody else is compatible), but each
 * ticket only looks outward from its own rating until the gap passes its window, and paired tickets are unlinked.
 * A queue of 2,000 took about 100 ms per tick when every pair was compared (docs/PERFORMANCE_BENCHMARK.md).
 */
function findPairs(rules: MatchmakingRules, pool: QueueTicket[], last: Record<string, string>, now: number) {
  const pairs: Pairing[] = [];
  const range = pool.map((t) => searchRange(rules, now - t.joinedAt));
  // one rating-sorted, doubly linked list per season and release (only those can meet)
  const groups = new Map<string, number[]>();
  pool.forEach((t, i) => {
    const k = `${t.seasonId}\u0000${t.releaseId}`;
    const g = groups.get(k);
    if (g) g.push(i);
    else groups.set(k, [i]);
  });
  const prev = new Int32Array(pool.length).fill(-1);
  const next = new Int32Array(pool.length).fill(-1);
  for (const g of groups.values()) {
    g.sort((x, y) => pool[x]!.rating - pool[y]!.rating || x - y);
    for (let k = 0; k < g.length; k++) {
      prev[g[k]!] = k > 0 ? g[k - 1]! : -1;
      next[g[k]!] = k < g.length - 1 ? g[k + 1]! : -1;
    }
  }
  const used = new Uint8Array(pool.length);
  const unlink = (i: number) => {
    used[i] = 1;
    if (prev[i]! >= 0) next[prev[i]!] = next[i]!;
    if (next[i]! >= 0) prev[next[i]!] = prev[i]!;
  };
  for (let ai = 0; ai < pool.length; ai++) {
    if (used[ai]) continue;
    const a = pool[ai]!;
    const max = range[ai]!;
    let l = prev[ai]!;
    let r = next[ai]!;
    let best = -1;
    let rematch = -1;
    while (best < 0) {
      const gl = l >= 0 ? a.rating - pool[l]!.rating : Infinity;
      const gr = r >= 0 ? pool[r]!.rating - a.rating : Infinity;
      const gap = Math.min(gl, gr);
      if (!(gap <= max)) break;
      // every ticket at exactly this gap, from both sides; the earliest compatible one wins
      while (l >= 0 && a.rating - pool[l]!.rating === gap) {
        const bi = l;
        l = prev[l]!;
        if (pool[bi]!.userId === a.userId || gap > range[bi]!) continue;
        if (last[a.userId] === pool[bi]!.userId) rematch = rematch < 0 ? bi : rematch;
        else if (best < 0 || bi < best) best = bi;
      }
      while (r >= 0 && pool[r]!.rating - a.rating === gap) {
        const bi = r;
        r = next[r]!;
        if (pool[bi]!.userId === a.userId || gap > range[bi]!) continue;
        if (last[a.userId] === pool[bi]!.userId) rematch = rematch < 0 ? bi : rematch;
        else if (best < 0 || bi < best) best = bi;
      }
    }
    const pick = best >= 0 ? best : rematch;
    if (pick < 0) continue;
    unlink(ai);
    unlink(pick);
    pairs.push({ a, b: pool[pick]! });
  }
  return { pairs, used: new Set(pairs.flatMap((p) => [p.a.userId, p.b.userId])) };
}

/** Form as many pairs as possible at `now`. Returns the remaining queue, pairs, and users to prompt. */
export function matchTick(
  rules: MatchmakingRules,
  s: QueueState,
  now: number,
): {
  state: QueueState;
  pairs: Pairing[];
  prompts: { userId: string; waitedMs: number; range: number }[];
  slow: { userId: string; rttMs: number; limitMs: number }[];
} {
  // Network-quality limit (ADR 0025): off by default; when on, only measured tickets within the limit can pair.
  const pool = [...s.tickets]
    .filter((t) => networkVerdict(rules, t.rttMs) === 'ok')
    .sort((x, y) => x.joinedAt - y.joinedAt);
  const { pairs, used } = findPairs(rules, pool, s.lastOpponent, now);
  const slow: { userId: string; rttMs: number; limitMs: number }[] = [];
  const lastOpponent = { ...s.lastOpponent };
  rememberPairs(
    lastOpponent,
    pairs.map((p) => [p.a.userId, p.b.userId]),
  );
  const prompts: { userId: string; waitedMs: number; range: number }[] = [];
  const tickets = s.tickets
    .filter((t) => !used.has(t.userId))
    .map((t) => {
      const waited = now - t.joinedAt;
      const verdict = networkVerdict(rules, t.rttMs);
      if (verdict === 'slow' && !t.slowNotified) {
        slow.push({ userId: t.userId, rttMs: medianRtt(t.rttMs)!, limitMs: rules.maxRttMs });
        return { ...t, slowNotified: true };
      }
      const current = verdict === 'ok' && t.slowNotified ? { ...t, slowNotified: false } : t;
      if (!current.prompted && waited >= rules.promptAfterMs) {
        prompts.push({ userId: t.userId, waitedMs: waited, range: searchRange(rules, waited) });
        return { ...current, prompted: true };
      }
      return current;
    });
  return { state: { ...s, tickets, lastOpponent }, pairs, prompts, slow };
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
