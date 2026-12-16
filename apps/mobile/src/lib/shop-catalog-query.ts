import { infiniteQueryOptions } from '@tanstack/react-query';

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
