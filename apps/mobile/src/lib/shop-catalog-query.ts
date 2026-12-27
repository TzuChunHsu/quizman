import type { PageTag } from './api';
import { infiniteQueryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import type { CosmeticArt } from './cosmetics.logic';

interface CatalogCursor {
  releaseId: string;
  sort: number;
  itemId: string;
}

/** One item inside a set, enough to show it. */
export interface SetItem {
  itemId: string;
  type: string;
  name: string;
  assetId?: string;
  owned: boolean;
  art?: CosmeticArt;
}

export interface Shop extends PageTag {
  purchasesEnabled: boolean;
  items: {
    itemId: string;
    assetId?: string;
    type: string;
    name: string;
    rarity: string;
    currency: 'coins' | 'gems' | null;
    price: number | null;
    owned: boolean;
    isDefault: boolean;
    /** list pictures (ASSET-09); absent when the item has no art the app may show */
    art?: CosmeticArt;
    /** what is in a set (組合包); absent from older servers and on single items */
    contents?: SetItem[];
    /** operations-ready §5/§6; absent from older servers */
    unlockOnly?: boolean;
    acquisition?: string[] | null;
    shopSection?: 'PERMANENT' | 'ROTATION' | 'EVENT' | 'BUNDLE' | null;
  }[];
  types: string[];
  nextCursor: CatalogCursor | null;
  /** CDN base for `art`, sent once per page when any item has art */
  cdn?: string;
  /** published cosmetics.prefetchNextPage */
  prefetchNextPage?: boolean;
}

/** The query string of a catalog page, shared by the shelf and the next-page prefetch. */
export function catalogPath(
  type: string | null,
  cursor: CatalogCursor | null,
  currency: 'coins' | 'gems' | null = null,
) {
  // the shop shows what it sells; gifts, achievements and pack items are in the wardrobe
  const q = new URLSearchParams({ sale: '1' });
  if (type) q.set('type', type);
  if (currency) q.set('currency', currency);
  if (cursor) {
    q.set('releaseId', cursor.releaseId);
    q.set('sort', String(cursor.sort));
    q.set('itemId', cursor.itemId);
  }
  return `/v1/shop/catalog?${q}`;
}

export function shopCatalogOptions(
  userId: string | undefined,
  type: string | null,
  load: (path: string, signal: AbortSignal, previous?: Shop) => Promise<Shop>,
  currency: 'coins' | 'gems' | null = null,
) {
  const queryKey = ['shop', 'catalog', userId, type, currency] as const;
  return infiniteQueryOptions({
    queryKey,
    enabled: !!userId,
    initialPageParam: null as CatalogCursor | null,
    queryFn: ({ client, pageParam, signal }) => {
      const path = catalogPath(type, pageParam, currency);
      const previous = client.getQueryData<InfiniteData<Shop>>(queryKey)?.pages.find((p) => p.validator?.path === path);
      return previous ? load(path, signal, previous) : load(path, signal);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Apply the server-confirmed grants to the buyer's existing shelves, then refresh just those shelves and wallet. */
export async function applyShopPurchase(client: QueryClient, userId: string, granted: readonly string[]) {
  const catalog = { queryKey: ['shop', 'catalog', userId] };
  const ids = new Set(granted);
  client.setQueriesData<InfiniteData<Shop>>(
    catalog,
    (previous) =>
      previous && {
        ...previous,
        pages: previous.pages.map((page) => ({
          ...page,
          validator: undefined,
          items: page.items.map((item) => {
            if (item.type !== 'bundle' || !item.contents?.length)
              return !item.owned && ids.has(item.itemId) ? { ...item, owned: true } : item;
            const contents = item.contents.map((part) => (ids.has(part.itemId) ? { ...part, owned: true } : part));
            return {
              ...item,
              contents,
              owned: item.owned || ids.has(item.itemId) || contents.every((part) => part.owned),
            };
          }),
        })),
      },
  );
  await Promise.all([
    client.invalidateQueries(catalog),
    client.invalidateQueries({
      queryKey: ['me'],
      exact: true,
      predicate: (query) => {
        const profile = query.state.data as { userId?: string } | undefined;
        return !profile || profile.userId === userId;
      },
    }),
  ]);
}
