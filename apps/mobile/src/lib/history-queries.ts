import { infiniteQueryOptions, type InfiniteData } from '@tanstack/react-query';
import type { HistoryPage } from './history.logic';

export type HistoryTab = 'SOLO' | 'MATCH' | 'SURVIVAL';

export function historyPageOptions(
  tab: HistoryTab,
  load: (path: string, signal: AbortSignal) => Promise<HistoryPage>,
  lowData = false,
) {
  const queryKey = ['me', 'history', tab] as const;
  return infiniteQueryOptions<
    HistoryPage,
    Error,
    InfiniteData<HistoryPage, string | null>,
    typeof queryKey,
    string | null
  >({
    queryKey,
    initialPageParam: null as string | null,
    // Infinite refetch replays the whole cursor chain. Keep the pages visible, but refresh a deep view only
    // on request. A short one-page view still refreshes automatically outside Low Data mode.
    refetchOnMount: (query) => !lowData && (query.state.data?.pages.length ?? 0) <= 1,
    refetchOnWindowFocus: (query) => !lowData && (query.state.data?.pages.length ?? 0) <= 1,
    refetchOnReconnect: (query) => !lowData && (query.state.data?.pages.length ?? 0) <= 1,
    queryFn: ({ pageParam, signal }) => {
      const qs = new URLSearchParams({ type: tab === 'SOLO' ? 'SOLO' : 'MATCH', limit: '20' });
      if (tab === 'SURVIVAL') qs.set('mode', 'CATEGORY_SURVIVAL');
      if (pageParam) qs.set(tab === 'SOLO' ? 'runsBefore' : 'matchesBefore', pageParam);
      return load(`/v1/me/history?${qs.toString()}`, signal);
    },
    getNextPageParam: (last) => (tab === 'SOLO' ? last.nextRunsCursor : last.nextMatchesCursor),
  });
}
