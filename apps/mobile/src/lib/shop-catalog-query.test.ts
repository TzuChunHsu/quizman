import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { applyShopPurchase, shopCatalogOptions, type Shop } from './shop-catalog-query';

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
        '/v1/shop/catalog?sale=1&type=avatar',
        '/v1/shop/catalog?sale=1&type=frame',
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
        '/v1/shop/catalog?sale=1&type=frame&releaseId=release.test&sort=-5&itemId=frame_z',
        expect.any(AbortSignal),
      ]);
    } finally {
      stop();
      client.clear();
    }
  });
});

it('marks a confirmed purchase in all of this player’s cached shelves without touching other accounts', async () => {
  const client = new QueryClient();
  const item = {
    itemId: 'frozen-lobby',
    assetId: 'frozen-lobby-v2',
    type: 'title',
    name: 'Frozen Lobby',
    rarity: 'common',
    currency: 'coins' as const,
    price: 10,
    owned: false,
    isDefault: false,
  };
  const data = {
    pages: [{ ...empty, validator: { account: 'a', path: '/v1/shop/catalog?sale=1', etag: 'old' }, items: [item] }],
    pageParams: [null],
  };
  const a = ['shop', 'catalog', 'a', null];
  const aTheme = ['shop', 'catalog', 'a', 'title'];
  const b = ['shop', 'catalog', 'b', null];
  for (const key of [a, aTheme, b]) client.setQueryData(key, data);
  client.setQueryData(['me'], { userId: 'a', wallet: { coins: 50 } });
  client.setQueryData(['me', 'stats'], { plays: 5 });

  await applyShopPurchase(client, 'a', ['frozen-lobby']);
  for (const key of [a, aTheme]) {
    expect(client.getQueryData<typeof data>(key)?.pages[0]?.items[0]?.owned).toBe(true);
    expect(client.getQueryData<typeof data>(key)?.pages[0]?.validator).toBeUndefined();
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  }
  expect(client.getQueryData(b)).toBe(data);
  expect(client.getQueryState(b)?.isInvalidated).toBe(false);
  expect(client.getQueryState(['me'])?.isInvalidated).toBe(true);
  expect(client.getQueryState(['me', 'stats'])?.isInvalidated).toBe(false);
  client.clear();
});

it('passes the previous representation only for the matching account and filter', async () => {
  const client = new QueryClient();
  const tags: (string | undefined)[] = [];
  const load = async (path: string, _signal: AbortSignal, previous?: Shop) => {
    tags.push(previous?.validator?.etag);
    return { ...empty, validator: { path, account: 'a', etag: 'first' } };
  };
  const options = shopCatalogOptions('a', 'frame', load);
  await client.fetchInfiniteQuery(options);
  await client.fetchInfiniteQuery(options);
  await client.fetchInfiniteQuery(shopCatalogOptions('a', 'frame', load, 'coins'));
  await client.fetchInfiniteQuery(shopCatalogOptions('b', 'frame', load));
  expect(tags).toEqual([undefined, 'first', undefined, undefined]);
  client.clear();
});

it('refreshes only confirmed bundle parts and recognises a completed set even if a refetch goes offline', async () => {
  const client = new QueryClient();
  const key = ['shop', 'catalog', 'a', null];
  const contents = ['frame', 'avatar'].map((type) => ({ type, name: type, itemId: type, owned: false }));
  const bundle = {
    type: 'bundle',
    name: 'set',
    itemId: 'set',
    rarity: 'rare',
    currency: 'coins' as const,
    price: 300,
    owned: false,
    isDefault: false,
    contents,
  };
  const data = { pages: [{ ...empty, items: [bundle] }], pageParams: [null] };
  client.setQueryData(key, data);
  const current = () => client.getQueryData<typeof data>(key)?.pages[0]?.items[0];
  await applyShopPurchase(client, 'a', ['frame']);
  expect(current()?.contents.map((item) => item.owned)).toEqual([true, false]);
  expect(current()?.owned).toBe(false);
  await applyShopPurchase(client, 'a', ['avatar']);
  expect(current()?.owned).toBe(true);
  client.clear();
});
