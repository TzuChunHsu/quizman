import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { shopCatalogOptions, type Shop } from './shop-catalog-query';

const empty: Shop = { items: [], types: [], purchasesEnabled: false, nextCursor: null };

describe('shop catalog query', () => {
  it('cancels the obsolete category and does not request inventory before identity is known', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    let obsolete: AbortSignal | undefined;
    const load = vi.fn((path: string, signal: AbortSignal): Promise<Shop> => {
      if (path.endsWith('type=avatar')) {
        obsolete = signal;
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        );
      }
      return Promise.resolve(empty);
    });
    const observer = new InfiniteQueryObserver(client, shopCatalogOptions(undefined, 'avatar', load));
    const stop = observer.subscribe(() => {});
    try {
      expect(load).not.toHaveBeenCalled();
      observer.setOptions(shopCatalogOptions('user-a', 'avatar', load));
      await vi.waitFor(() => expect(obsolete?.aborted).toBe(false));
      observer.setOptions(shopCatalogOptions('user-a', 'frame', load));
      await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
      expect(obsolete?.aborted).toBe(true);
      expect(load.mock.calls.map(([path]) => path)).toEqual([
        '/v1/shop/catalog?type=avatar',
        '/v1/shop/catalog?type=frame',
      ]);
    } finally {
      stop();
      client.clear();
    }
  });

  it('preserves the release-bound cursor when loading another page', async () => {
    const client = new QueryClient();
    const nextCursor = { releaseId: 'release.test', sort: -5, itemId: 'frame_z' };
    const load = vi.fn(async () => empty).mockResolvedValueOnce({ ...empty, nextCursor });
    const observer = new InfiniteQueryObserver(client, shopCatalogOptions('user-a', 'frame', load));
    const stop = observer.subscribe(() => {});
    try {
      await vi.waitFor(() => expect(observer.getCurrentResult().hasNextPage).toBe(true));
      await observer.fetchNextPage();
      expect(load.mock.calls[1]).toEqual([
        '/v1/shop/catalog?type=frame&releaseId=release.test&sort=-5&itemId=frame_z',
        expect.any(AbortSignal),
      ]);
    } finally {
      stop();
      client.clear();
    }
  });
});
