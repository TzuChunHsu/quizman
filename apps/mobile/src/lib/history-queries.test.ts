import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import type { HistoryPage } from './history.logic';
import { historyPageOptions } from './history-queries';

const empty: HistoryPage = { runs: [], matches: [], nextRunsCursor: null, nextMatchesCursor: null };

it('cancels an obsolete history view and preserves the survival mode and match cursor', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  let old: AbortSignal | undefined;
  const load = vi.fn((path: string, signal: AbortSignal): Promise<HistoryPage> => {
    if (path.includes('type=SOLO')) {
      old = signal;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
    return Promise.resolve(path.includes('matchesBefore') ? empty : { ...empty, nextMatchesCursor: 'match=25' });
  });
  const observer = new InfiniteQueryObserver(client, historyPageOptions('SOLO', load));
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(old?.aborted).toBe(false));
    observer.setOptions(historyPageOptions('SURVIVAL', load));
    await vi.waitFor(() => expect(observer.getCurrentResult().hasNextPage).toBe(true));
    expect(old?.aborted).toBe(true);
    await observer.fetchNextPage();
    expect(load.mock.calls.map(([path]) => path)).toEqual([
      '/v1/me/history?type=SOLO&limit=20',
      '/v1/me/history?type=MATCH&limit=20&mode=CATEGORY_SURVIVAL',
      '/v1/me/history?type=MATCH&limit=20&mode=CATEGORY_SURVIVAL&matchesBefore=match%3D25',
    ]);
  } finally {
    stop();
    client.clear();
  }
});
