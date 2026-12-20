import { focusManager, InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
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

it('keeps previously loaded pages without replaying their requests on app focus', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const load = vi.fn(async (path: string) =>
    path.includes('runsBefore') ? empty : { ...empty, nextRunsCursor: 'next' },
  );
  client.mount();
  const observer = new InfiniteQueryObserver(client, historyPageOptions('SOLO', load));
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(observer.getCurrentResult().hasNextPage).toBe(true));
    await observer.fetchNextPage();
    expect(load).toHaveBeenCalledTimes(2);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(load).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data?.pages).toHaveLength(2);
    await observer.refetch();
    expect(load).toHaveBeenCalledTimes(4);
  } finally {
    stop();
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  }
});
