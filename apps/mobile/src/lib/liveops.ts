import { refreshGrant } from './reward-refresh';
import { authorizeLevelPlay, lpApp, lpUnit, playRewarded, rewardUnit } from './rewarded';
/** 2026Q4 live-ops calls: rewarded ads, 俱樂部月卡 daily gems, 每週補給 and the daily-plays rewards. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { nextRewardRefresh } from './liveops.logic';
import { ApiError, api, newKey, serverClock } from './api';
import type { AdPlacement, LiveOps } from './liveops.logic';
import { useSession } from '../state/session';
import { announceGain } from '../state/feedback';

export function useLiveOps() {
  const me = useSession((s) => s.me);
  return useQuery({
    queryKey: ['liveops', me?.userId],
    queryFn: () =>
      api<LiveOps>(lpApp && lpUnit ? '/v1/liveops?' + new URLSearchParams({ lpApp, lpUnit }) : '/v1/liveops'),
    enabled: !!me,
    staleTime: 30_000,
  });
}

// Mount once. Keep already-open screens current across midnight and a pass change.
export function RewardClock() {
  const qc = useQueryClient();
  const { data, dataUpdatedAt } = useLiveOps();
  const end = data?.clubPass?.active ? data.clubPass.endsAt : undefined;
  useEffect(() => {
    if (!dataUpdatedAt) return;
    const now = serverClock.now();
    const timer = setTimeout(
      () => {
        void refreshGrant(qc, 'clock');
      },
      // spread over twenty seconds, so every open app does not ask at the same moment of midnight
      nextRewardRefresh(now, end) - now + 250 + Math.random() * 20_000,
    );
    return () => clearTimeout(timer);
  }, [qc, dataUpdatedAt, end]);
  return null;
}

/** Refresh what a reward changes: the wallet, 靈感 and the live-ops status. */
export function useRefreshRewards(kind: 'liveops' | 'club' = 'liveops') {
  const qc = useQueryClient();
  return () => refreshGrant(qc, kind);
}

interface Started {
  sessionId: string;
  status: 'ISSUED' | 'VERIFIED';
  provider: string;
  allowedUnits?: string[];
  lpAlias?: string;
}
type AdOptions = { useTicket?: boolean; recoverOnly?: boolean; context?: Record<string, string | number> };
type AdStatus = 'ISSUED' | 'VERIFIED' | 'CLAIMED' | 'EXPIRED';

function pendingAdKey(userId: string, placement: AdPlacement, context?: AdOptions['context']) {
  const scope =
    placement === 'reviveClassic'
      ? context?.runId
      : placement === 'resultCoinsDouble'
        ? `${context?.kind ?? 'run'}:${context?.id ?? ''}`
        : '';
  return `quizman:pending-ad:${userId}:${placement}:${scope ?? ''}`;
}

async function clearPending(key: string, session: string) {
  if ((await AsyncStorage.getItem(key)) === session) await AsyncStorage.removeItem(key);
}

export async function clearPendingRevive(userId: string, runId: string, session: string) {
  await clearPending(pendingAdKey(userId, 'reviveClassic', { runId }), session).catch(() => undefined);
}

export function usePendingAd(placement: AdPlacement, context?: AdOptions['context'], enabled = true) {
  const userId = useSession((s) => s.me?.userId);
  const key = userId ? pendingAdKey(userId, placement, context) : undefined;
  return useQuery({
    queryKey: ['pending-ad', key],
    queryFn: () => AsyncStorage.getItem(key!),
    enabled: enabled && !!key,
  });
}

async function readAdStatus(id: string): Promise<AdStatus> {
  try {
    const result = await api<{ status: AdStatus }>(`/v1/ads/sessions/${id}`, { retries: 1 });
    return result.status;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'NOT_FOUND') return 'EXPIRED';
    throw error;
  }
}

const waiting = () => new Error('廣告獎勵還在驗證。稍後按「確認上次獎勵」即可繼續。');
const adAction = new Set<string>();
// Dynamic IDs belong to the SDK process. Concurrent placements must never overwrite one another.
let levelPlayBusy = false;

/**
 * Only the server can verify an ad. Keep one session per account and context before opening the ad so a late
 * callback can be recovered after restarting the app. Another tap checks the existing session first.
 */
export async function startVerifiedAd(placement: AdPlacement, opts: AdOptions = {}): Promise<string> {
  const userId = useSession.getState().me?.userId;
  if (!userId) throw new Error('請先登入再領取獎勵。');
  const key = pendingAdKey(userId, placement, opts.context);
  if (adAction.has(key)) throw new Error('廣告獎勵處理中。');
  adAction.add(key);
  let reserved = false;
  try {
    if (!opts.useTicket) {
      const existing = await AsyncStorage.getItem(key);
      if (existing) {
        const status = await readAdStatus(existing);
        if (status === 'VERIFIED' || status === 'CLAIMED') return existing;
        if (status === 'ISSUED') throw waiting();
        await clearPending(key, existing);
      }
    }
    if (opts.recoverOnly) throw new Error('這次廣告驗證已過期，可重新選擇觀看。');
    if (lpApp && !opts.useTicket) {
      if (levelPlayBusy) throw new Error('廣告獎勵處理中。');
      reserved = true;
      levelPlayBusy = true;
      await authorizeLevelPlay(userId);
    }
    if (useSession.getState().me?.userId !== userId) throw new Error('帳號已切換');
    const s = await api<Started>('/v1/ads/sessions', {
      method: 'POST',
      body: {
        placement,
        ...(lpApp && !opts.useTicket ? { lpApp } : {}),
        useTicket: opts.useTicket || undefined,
        context: opts.context,
      },
      idempotencyKey: newKey(),
    });
    if (s.status === 'VERIFIED') return s.sessionId;
    if (s.provider === 'mock' && __DEV__) {
      await api(`/v1/ads/sessions/${s.sessionId}/mock-complete`, { method: 'POST' });
      return s.sessionId;
    }
    if (s.provider !== (lpApp ? 'levelplay' : 'admob') || (lpApp && !s.lpAlias)) throw new Error('廣告獎勵尚未開放');
    const unit = rewardUnit(placement);
    if (!unit || !s.allowedUnits?.includes(unit.split('/')[1]!)) throw new Error('廣告獎勵尚未開放');
    await AsyncStorage.setItem(key, s.sessionId);
    try {
      if (useSession.getState().me?.userId !== userId)
        throw Object.assign(new Error('帳號已切換'), { name: 'RewardedAdIncomplete' });
      await playRewarded(placement, s.sessionId, s.lpAlias, userId);
    } catch (error) {
      // Even a native interruption can race a valid callback. Retain the session if its outcome is ambiguous.
      if (error instanceof Error && error.name === 'RewardedAdIncomplete')
        await clearPending(key, s.sessionId).catch(() => undefined);
      throw error;
    }
    // Check immediately for the common case. Bound late callbacks with backoff and manual recovery.
    for (const delay of [0, 1000, 3000, 7000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (useSession.getState().me?.userId !== userId) throw new Error('帳號已切換，請回原帳號領獎。');
      const status = await readAdStatus(s.sessionId);
      if (status === 'VERIFIED' || status === 'CLAIMED') return s.sessionId;
      if (status === 'EXPIRED') {
        await clearPending(key, s.sessionId);
        throw new Error('本次廣告驗證已過期，請再試一次。');
      }
    }
    throw waiting();
  } finally {
    if (reserved) levelPlayBusy = false;
    adAction.delete(key);
  }
}

/** Watch, use a ticket or resume a prior session, then claim. A revive is consumed by the run endpoint. */
export async function watchAndClaim(placement: Exclude<AdPlacement, 'reviveClassic'>, opts: AdOptions = {}) {
  const userId = useSession.getState().me?.userId;
  const id = await startVerifiedAd(placement, opts);
  if (!userId || useSession.getState().me?.userId !== userId) throw new Error('帳號已切換，請回原帳號領獎。');
  const receipt = await api<{ reward: Record<string, unknown>; replayed: boolean }>(`/v1/ads/sessions/${id}/claim`, {
    method: 'POST',
    idempotencyKey: id,
  });
  await clearPending(pendingAdKey(userId, placement, opts.context), id).catch(() => undefined);
  return receipt;
}

export const claimClubDaily = () =>
  api<{ gems: number; coins: number; replayed: boolean }>('/v1/club/daily', {
    method: 'POST',
    idempotencyKey: newKey(),
  });
/** Claim today's 每週補給 and show the "+N" in the HUD once, keyed by the supply cycle and day. */
export async function claimSupply() {
  const r = await api<{ day: number; cycle: number; reward: { coins?: number; gems?: number; credits?: number } }>(
    '/v1/supply/claim',
    { method: 'POST', idempotencyKey: newKey() },
  );
  const userId = useSession.getState().me?.userId;
  if (userId && r?.reward)
    for (const kind of ['coins', 'gems', 'credits'] as const) {
      const amount = r.reward[kind] ?? 0;
      if (amount > 0) announceGain({ txId: `supply:${r.cycle}:${r.day}:${kind}`, userId, kind, amount });
    }
  return r;
}
export const claimDailyPlays = (plays: number) =>
  api<{ coins: number; credits: number }>('/v1/daily-plays/claim', {
    method: 'POST',
    body: { plays },
    idempotencyKey: newKey(),
  });
