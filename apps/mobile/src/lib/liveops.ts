import { playRewarded, rewardUnit } from './rewarded';
/** 2026Q4 live-ops calls: rewarded ads, 俱樂部月卡 daily gems, 每週補給 and the daily-plays rewards. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, newKey } from './api';
import type { AdPlacement, LiveOps } from './liveops.logic';
import { useSession } from '../state/session';

export function useLiveOps() {
  const me = useSession((s) => s.me);
  return useQuery({
    queryKey: ['liveops'],
    queryFn: () => api<LiveOps>('/v1/liveops'),
    enabled: !!me,
    staleTime: 30_000,
  });
}

/** Refresh what a reward changes: the wallet, 靈感 and the live-ops status. */
export function useRefreshRewards() {
  const qc = useQueryClient();
  return async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['me'] }),
      qc.invalidateQueries({ queryKey: ['liveops'] }),
      qc.invalidateQueries({ queryKey: ['credits'] }),
    ]);
  };
}

interface Started {
  sessionId: string;
  status: 'ISSUED' | 'VERIFIED';
  provider: string;
  allowedUnits?: string[];
}

/**
 * Start an ad session and get it verified. A club ticket comes back VERIFIED at once. The mock provider is finished
 * by the development server. An AdMob reward waits for the signed provider callback.
 * Each call uses fresh idempotency keys: one press is one session.
 */
export async function startVerifiedAd(
  placement: AdPlacement,
  opts: { useTicket?: boolean; context?: Record<string, string | number> } = {},
): Promise<string> {
  const s = await api<Started>('/v1/ads/sessions', {
    method: 'POST',
    body: { placement, useTicket: opts.useTicket || undefined, context: opts.context },
    idempotencyKey: newKey(),
  });
  if (s.status === 'VERIFIED') return s.sessionId;
  if (s.provider === 'mock' && __DEV__) {
    await api(`/v1/ads/sessions/${s.sessionId}/mock-complete`, { method: 'POST' });
    return s.sessionId;
  }
  if (s.provider === 'admob') {
    const unit = rewardUnit(placement);
    if (!unit || !s.allowedUnits?.includes(unit.split('/')[1]!)) throw new Error('廣告獎勵尚未開放');
    await playRewarded(placement, s.sessionId);
    for (const delay of [0, 500, 1000, 2000, 3000, 5000, 8000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const check = await api<{ status: string }>(`/v1/ads/sessions/${s.sessionId}`, { retries: 1 });
      if (check.status === 'VERIFIED') return s.sessionId;
      if (check.status !== 'ISSUED') break;
    }
    throw new Error('尚未收到廣告驗證，請稍後再試。');
  }
  throw new Error('廣告獎勵尚未開放');
}

/** Watch (or use a ticket) and claim the reward in one go. Not for reviveClassic: the revive call consumes that one. */
export async function watchAndClaim(
  placement: Exclude<AdPlacement, 'reviveClassic'>,
  opts: { useTicket?: boolean; context?: Record<string, string | number> } = {},
) {
  const id = await startVerifiedAd(placement, opts);
  return api<{ reward: Record<string, unknown>; replayed: boolean }>(`/v1/ads/sessions/${id}/claim`, {
    method: 'POST',
    idempotencyKey: newKey(),
  });
}

export const claimClubDaily = () => api('/v1/club/daily', { method: 'POST', idempotencyKey: newKey() });
export const claimSupply = () => api('/v1/supply/claim', { method: 'POST', idempotencyKey: newKey() });
export const claimDailyPlays = (plays: number) =>
  api('/v1/daily-plays/claim', { method: 'POST', body: { plays }, idempotencyKey: newKey() });
