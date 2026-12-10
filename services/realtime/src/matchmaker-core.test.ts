import { DEFAULT_MATCHMAKING_RULES } from '@ka/game-engine';
import { describe, expect, it } from 'vitest';
import { dequeue, emptyQueue, enqueue, matchTick, nextQueueAlarm } from './matchmaker-core';

const R = DEFAULT_MATCHMAKING_RULES;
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
});
