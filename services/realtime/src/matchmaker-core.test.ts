import { compatible, DEFAULT_MATCHMAKING_RULES, type MatchmakingRules } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';
import {
  dequeue,
  emptyQueue,
  enqueue,
  LAST_OPPONENT_LIMIT,
  matchTick,
  needsRttSample,
  nextQueueAlarm,
  recordRtt,
  rememberPair,
  RTT_SAMPLES,
  type QueueState,
  type QueueTicket,
} from './matchmaker-core';

const R = DEFAULT_MATCHMAKING_RULES;

/** The original every-pair comparison, kept as the reference the faster search must agree with exactly. */
function referencePairs(rules: MatchmakingRules, s: QueueState, now: number) {
  const pool = [...s.tickets].sort((x, y) => x.joinedAt - y.joinedAt);
  const used = new Set<string>();
  const pairs: [string, string][] = [];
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
      const score = (s.lastOpponent[a.userId] === b.userId ? 1_000_000 : 0) + Math.abs(a.rating - b.rating);
      if (score < bestScore) {
        best = b;
        bestScore = score;
      }
    }
    if (best) {
      used.add(a.userId);
      used.add(best.userId);
      pairs.push([a.userId, best.userId]);
    }
  }
  return pairs;
}

/** Small deterministic PRNG for the property test (test data only). */
function lcg(seed: number) {
  let x = seed >>> 0;
  return () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
const t = (userId: string, rating: number, joinedAt = 0) => ({
  userId,
  nickname: userId,
  rating,
  seasonId: 's',
  releaseId: 'release-test',
  lockId: `lock-${userId}`,
  sessionId: `session-${userId}`,
  joinedAt,
});

describe('matchmaker', () => {
  it('pairs within ±rangeStart immediately and prefers the closest rating', () => {
    let q = emptyQueue('MULTIPLE_CHOICE');
    q = enqueue(q, t('a', 1000));
    q = enqueue(q, t('b', 1090));
    q = enqueue(q, t('c', 1010));
    const r = matchTick(R, q, 0);
    expect(r.pairs).toHaveLength(1);
    expect([r.pairs[0]!.a.userId, r.pairs[0]!.b.userId]).toEqual(['a', 'c']);
    expect(r.state.tickets.map((x) => x.userId)).toEqual(['b']);
  });

  it('widens by rangeStep every interval up to rangeMax', () => {
    let q = emptyQueue('MULTIPLE_CHOICE');
    q = enqueue(q, t('a', 1000));
    q = enqueue(q, t('b', 1250));
    expect(matchTick(R, q, 0).pairs).toHaveLength(0);
    expect(matchTick(R, q, R.stepIntervalMs).pairs).toHaveLength(0); // ±200
    expect(matchTick(R, q, 2 * R.stepIntervalMs).pairs).toHaveLength(1); // ±300
    let far = emptyQueue('MULTIPLE_CHOICE');
    far = enqueue(far, t('a', 1000));
    far = enqueue(far, t('z', 1500));
    expect(matchTick(R, far, 3_600_000).pairs).toHaveLength(0); // never beyond rangeMax 400
  });

  it('both windows must accept: a fresh ticket does not match a far waiting one', () => {
    let q = emptyQueue('MULTIPLE_CHOICE');
    q = enqueue(q, t('old', 1000, 0));
    q = enqueue(q, t('new', 1300, 60_000));
    expect(matchTick(R, q, 60_000).pairs).toHaveLength(0);
  });

  it('prompts once after promptAfterMs; leaving removes the ticket; alarms are scheduled', () => {
    let q = enqueue(emptyQueue('TEXT_ENTRY'), t('a', 1000));
    const r = matchTick(R, q, R.promptAfterMs);
    expect(r.prompts.map((p) => p.userId)).toEqual(['a']);
    expect(matchTick(R, r.state, R.promptAfterMs + 1).prompts).toHaveLength(0);
    expect(nextQueueAlarm(R, q, 0)).toBe(R.stepIntervalMs);
    q = dequeue(q, 'a');
    expect(nextQueueAlarm(R, q, 0)).toBeNull();
  });

  it('avoids an immediate rematch when another opponent is compatible', () => {
    let q = emptyQueue('MULTIPLE_CHOICE');
    q = { ...q, lastOpponent: { a: 'b', b: 'a' } };
    q = enqueue(q, t('a', 1000));
    q = enqueue(q, t('b', 1000));
    q = enqueue(q, t('c', 1050));
    const r = matchTick(R, q, 0);
    expect(r.pairs.map((p) => [p.a.userId, p.b.userId].sort().join())).toEqual(['a,c']);
  });

  it('pairs only compatible tickets from the same season', () => {
    let q = enqueue(emptyQueue('TEXT_ENTRY'), t('a', 1000));
    q = enqueue(q, { ...t('b', 1000), seasonId: 'next' });
    q = enqueue(q, t('c', 1040));
    const result = matchTick(R, q, 0);
    expect(result.pairs.map(({ a, b }) => [a.userId, b.userId])).toEqual([['a', 'c']]);
    expect(result.state.tickets.map(({ userId }) => userId)).toEqual(['b']);
  });

  it('preserves widening for a reconnect but resets a new season or lock', () => {
    const joined = { ...t('a', 1000, 10), lockId: 'a-lock' };
    const q = enqueue(emptyQueue('TEXT_ENTRY'), joined);
    expect(enqueue(q, { ...joined, joinedAt: 20 }).tickets[0]?.joinedAt).toBe(10);
    expect(enqueue(q, { ...joined, joinedAt: 25, seasonId: 'next' }).tickets[0]?.joinedAt).toBe(25);
    expect(enqueue(q, { ...joined, joinedAt: 30, lockId: 'new-lock' }).tickets[0]?.joinedAt).toBe(30);
  });

  it('remembers only the most recent opponents, so the stored queue cannot grow without bound', () => {
    const map: Record<string, string> = {};
    for (let i = 0; i < 3000; i++) rememberPair(map, `u${i}`, `v${i}`);
    expect(Object.keys(map)).toHaveLength(LAST_OPPONENT_LIMIT);
    expect(map['u2999']).toBe('v2999');
    expect(map['u0']).toBeUndefined();
    expect(JSON.stringify(map).length).toBeLessThan(200_000);
    // a rematch moves the pair to the newest end instead of being dropped first
    rememberPair(map, 'u2600', 'v2600');
    for (let i = 0; i < LAST_OPPONENT_LIMIT / 2 - 1; i++) rememberPair(map, `w${i}`, `x${i}`);
    expect(map['u2600']).toBe('v2600');
    expect(map['u2700']).toBeUndefined();
  });

  it('pairs exactly like comparing every pair, on thousands of random queues', () => {
    const rand = lcg(20261211);
    for (let round = 0; round < 3000; round++) {
      const n = 1 + Math.floor(rand() * 40);
      const now = 200_000;
      const tickets: QueueTicket[] = [];
      for (let i = 0; i < n; i++)
        tickets.push({
          ...t(`u${i}`, 800 + Math.floor(rand() * 12) * (rand() < 0.5 ? 25 : 60), now - Math.floor(rand() * 60_000)),
          seasonId: rand() < 0.9 ? 's' : 's2',
          releaseId: rand() < 0.9 ? 'release-test' : 'release-old',
          prompted: false,
        });
      const lastOpponent: Record<string, string> = {};
      for (let i = 0; i + 1 < n; i += 2)
        if (rand() < 0.4) Object.assign(lastOpponent, { [`u${i}`]: `u${i + 1}`, [`u${i + 1}`]: `u${i}` });
      const q: QueueState = { answerMode: 'MULTIPLE_CHOICE', tickets, lastOpponent };
      const fast = matchTick(R, q, now).pairs.map((p) => [p.a.userId, p.b.userId]);
      expect(fast, `round ${round}`).toEqual(referencePairs(R, q, now));
    }
  });
});

describe('network-quality limit (ADR 0025)', () => {
  const t = (userId: string, rating: number, rttMs?: number[]) => ({
    userId,
    nickname: userId,
    rating,
    seasonId: 's',
    releaseId: 'r',
    lockId: `${userId}-lock`,
    sessionId: `${userId}-session`,
    joinedAt: 0,
    ...(rttMs ? { rttMs } : {}),
  });
  const queue = (...tickets: ReturnType<typeof t>[]) => tickets.reduce(enqueue, emptyQueue('MULTIPLE_CHOICE'));

  it('changes nothing while off (the default)', () => {
    expect(R.maxRttMs).toBe(0);
    expect(matchTick(R, queue(t('a', 1000), t('b', 1000, [900])), 0).pairs).toHaveLength(1);
    expect(needsRttSample(R, {})).toBe(false);
  });

  it('keeps the newest samples only', () => {
    let s = queue(t('a', 1000));
    for (const ms of [10, 20, 30, 40.4]) s = recordRtt(s, 'a-lock', ms);
    expect(s.tickets[0]!.rttMs).toEqual([20, 30, 40]);
    expect(RTT_SAMPLES).toBe(3);
  });

  it('pairs within the limit, waits for unmeasured players and reports a slow one once', () => {
    const rules = { ...R, maxRttMs: 300 };
    const s = queue(
      t('a', 1000, [100, 110, 120]),
      t('b', 1000),
      t('c', 1000, [400, 420, 100]),
      t('d', 1000, [290, 310, 300]),
    );
    const first = matchTick(rules, s, 0);
    expect(first.pairs.map((p) => [p.a.userId, p.b.userId])).toEqual([['a', 'd']]);
    expect(first.slow).toEqual([{ userId: 'c', rttMs: 400, limitMs: 300 }]);
    expect(first.state.tickets.map((x) => x.userId)).toEqual(['b', 'c']);
    expect(matchTick(rules, first.state, 0).slow).toEqual([]);
    expect(needsRttSample(rules, { rttMs: [1, 2] })).toBe(true);
    expect(needsRttSample(rules, { rttMs: [1, 2, 3] })).toBe(false);
  });
});
