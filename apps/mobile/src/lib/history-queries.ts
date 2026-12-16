import { infiniteQueryOptions } from '@tanstack/react-query';
import type { HistoryPage } from './history.logic';

export type HistoryTab = 'SOLO' | 'MATCH' | 'SURVIVAL';

export function historyPageOptions(tab: HistoryTab, load: (path: string, signal: AbortSignal) => Promise<HistoryPage>) {
  return infiniteQueryOptions({
    queryKey: ['me', 'history', tab],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const qs = new URLSearchParams({ type: tab === 'SOLO' ? 'SOLO' : 'MATCH', limit: '20' });
      if (tab === 'SURVIVAL') qs.set('mode', 'CATEGORY_SURVIVAL');
      if (pageParam) qs.set(tab === 'SOLO' ? 'runsBefore' : 'matchesBefore', pageParam);
      return load(`/v1/me/history?${qs.toString()}`, signal);
    },
    getNextPageParam: (last) => (tab === 'SOLO' ? last.nextRunsCursor : last.nextMatchesCursor),
  });
}
