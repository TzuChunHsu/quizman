import { infiniteQueryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';

interface CatalogCursor {
  releaseId: string;
  sort: number;
  itemId: string;
}

export interface Shop {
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
  }[];
  types: string[];
  nextCursor: CatalogCursor | null;
}

export function shopCatalogOptions(
  userId: string | undefined,
  type: string | null,
  load: (path: string, signal: AbortSignal) => Promise<Shop>,
) {
  const queryKey = ['shop', 'catalog', userId, type] as const;
  return infiniteQueryOptions({
    queryKey,
    enabled: !!userId,
    initialPageParam: null as CatalogCursor | null,
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams();
      if (type) q.set('type', type);
      if (pageParam) {
        q.set('releaseId', pageParam.releaseId);
        q.set('sort', String(pageParam.sort));
        q.set('itemId', pageParam.itemId);
      }
      return load(`/v1/shop/catalog?${q}`, signal);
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
          items: page.items.map((item) => (!item.owned && ids.has(item.itemId) ? { ...item, owned: true } : item)),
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
