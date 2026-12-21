import { describe, expect, it } from 'vitest';
import { computeRealProgress, resolveLoadingTier, transitionTransactionOnTimeout } from './loading.logic';
import { pickLoadingTrivia } from './loading-trivia';
import { QueryClient } from '@tanstack/react-query';
import { computeBackoffMs, parseRetryAfterMs, resolveConditionalValue } from './request-optimizer';
import {
  applyCsDelta,
  buildCsVotePayload,
  canVoteInActiveVote,
  filterAcceptedAnswers,
  type CsView,
} from './survival.logic';

describe('V5 Mobile Loading, Recovery & Network Optimizer (Parts E, F, H)', () => {
  it('transitions loading tiers accurately and prevents double-charge on IAP/SSV timeout', () => {
    expect(resolveLoadingTier(100)).toBe('IMMEDIATE');
    expect(resolveLoadingTier(500)).toBe('SUBTLE');
    expect(resolveLoadingTier(2000)).toBe('SKELETON');
    expect(resolveLoadingTier(5000)).toBe('STATUS');
    expect(resolveLoadingTier(12_000)).toBe('TIMEOUT_RECOVERY');

    expect(computeRealProgress(null, null)).toEqual({ indeterminate: true, ratio: null });
    expect(computeRealProgress(500, 1000)).toEqual({ indeterminate: false, ratio: 0.5 });

    const iapTimeout = transitionTransactionOnTimeout('SUBMITTING', 'IAP');
    expect(iapTimeout.nextState).toBe('PENDING_WEBHOOK');
    expect(iapTimeout.allowRetryCharge).toBe(false);

    const adTimeout = transitionTransactionOnTimeout('SUBMITTING', 'AD_SSV');
    expect(adTimeout.nextState).toBe('PENDING_AD_SSV');
    expect(pickLoadingTrivia(3).length).toBeGreaterThan(5);
  });

  it('uses React Query for GET deduplication and conditional revalidation', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = ['public-config'];
    let calls = 0;
    const queryFn = async () => {
      calls++;
      const previous = client.getQueryData<{ data: string; etag?: string }>(key);
      return previous
        ? resolveConditionalValue(304, 'v1', previous)
        : resolveConditionalValue(200, 'v1', undefined, 'config');
    };
    const [a, b] = await Promise.all([
      client.fetchQuery({ queryKey: key, queryFn }),
      client.fetchQuery({ queryKey: key, queryFn }),
    ]);
    expect(calls).toBe(1);
    expect(a).toEqual(b);
    expect(await client.fetchQuery({ queryKey: key, queryFn, staleTime: 0 })).toEqual(a);
    expect(calls).toBe(2);
    expect(() => resolveConditionalValue(304, undefined, undefined)).toThrow(/304/);
    expect(parseRetryAfterMs('2')).toBe(2000);
    expect(computeBackoffMs(2, 300, 5000, () => 0.5)).toBe(900);
    client.clear();
  });

  it('filters Answer Wall, checks vote eligibility, ignores duplicate/stale deltas, and detects revision gaps', () => {
    const view: CsView = {
      rev: 2,
      phase: 'VOTING',
      settings: {
        categoryId: 'fruits',
        outcome: 'LAST_SURVIVOR',
        maxPlayers: 4,
        turnSeconds: 15,
        allowSpectators: false,
      },
      categoryId: 'fruits',
      order: ['p1', 'p2', 'p3'],
      players: [
        { id: 'p1', alive: true, eliminatedReason: null, eliminatedOrder: null, accepted: 1 },
        { id: 'p2', alive: true, eliminatedReason: null, eliminatedOrder: null, accepted: 0 },
      ],
      currentPlayerId: 'p1',
      turnDeadline: null,
      revealUntil: null,
      accepted: [
        { playerId: 'p1', canonical: '蘋果', tookMs: 1200 },
        { playerId: 'p2', canonical: '香蕉', tookMs: 1500 },
      ],
      activeVote: {
        voteId: 'v-1',
        submitterId: 'p1',
        candidateText: '釋迦',
        deadline: 9000,
        eligibleVoterIds: ['p2', 'p3'],
        votedCount: 0,
        totalEligible: 2,
      },
      finalDuel: false,
      settledReason: null,
      placements: null,
    };

    expect(filterAcceptedAnswers(view.accepted, '蘋')).toHaveLength(1);
    expect(canVoteInActiveVote(view, 'p1')).toBe(false);
    expect(canVoteInActiveVote(view, 'p2')).toBe(true);

    // Duplicate/stale revision (rev 2 <= 2) must be ignored without duplicating answers or rolling back rev
    const dup = applyCsDelta(view, {
      rev: 2,
      phase: 'TURN',
      currentPlayerId: 'p2',
      turnDeadline: 20_000,
      acceptedCount: 3,
      finalDuel: false,
      events: [{ type: 'accepted', playerId: 'p1', canonical: '蘋果', tookMs: 1200 }],
    });
    expect(dup.needsResync).toBe(false);
    expect(dup.view.rev).toBe(2);
    expect(dup.view.accepted).toHaveLength(2);

    // Gap from rev 2 -> rev 5 triggers resync
    const gapped = applyCsDelta(view, {
      rev: 5,
      phase: 'TURN',
      currentPlayerId: 'p2',
      turnDeadline: 20_000,
      acceptedCount: 3,
      finalDuel: false,
      events: [],
    });
    expect(gapped.needsResync).toBe(true);
  });
});

it('sends the vote ID and choice as separate WebSocket fields', () => {
  for (const choice of ['ACCEPT', 'REJECT', 'UNSURE'] as const) {
    expect(buildCsVotePayload('vote-123', choice)).toEqual({ voteId: 'vote-123', choice });
  }
});

it('does not restore private React Query entries after logout during an in-flight request', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const key = ['me'];
  client.setQueryData(['public-config'], 'public');
  let finish!: (value: string) => void;
  const pending = client
    .fetchQuery({
      queryKey: key,
      queryFn: () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    })
    .catch(() => undefined);
  const privateQueries = { predicate: (q: { queryKey: readonly unknown[] }) => q.queryKey[0] !== 'public-config' };
  await client.cancelQueries(privateQueries);
  client.removeQueries(privateQueries);
  finish('old private data');
  await pending;
  expect(client.getQueryData(key)).toBeUndefined();
  expect(client.getQueryData(['public-config'])).toBe('public');
  client.clear();
});
