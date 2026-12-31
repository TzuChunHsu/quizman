/**
 * Asks for what the other tabs show while the player is still on the home page, so a tab opens with its content instead
 * of a loading picture. One request at a time, once for each player and app start, and never in 省流量模式.
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, privatePage, type PageTag } from './api';
import type { StatsView } from './record.logic';
import { shopCatalogOptions, type Shop } from './shop-catalog-query';
import { TOPIC_CATALOG_KEY } from './topic-catalog-query';
import type { TopicCatalog } from './topics.logic';

const SETTLE_MS = 1_500;
const FRESH_MS = 30_000;
const warmed = new Set<string>();

function pages(client: QueryClient, userId: string): (() => Promise<unknown>)[] {
  return [
    () =>
      client.prefetchQuery({
        queryKey: TOPIC_CATALOG_KEY,
        queryFn: ({ signal }) => api<TopicCatalog>('/v1/topics', { signal }),
        staleTime: 10 * 60_000,
      }),
    () =>
      client.prefetchQuery({
        queryKey: ['shop', 'rotation', userId],
        queryFn: ({ signal }) => api('/v1/shop/rotation', { signal }),
        staleTime: 60_000,
      }),
    () =>
      client.prefetchInfiniteQuery({
        ...shopCatalogOptions(userId, null, (path, signal, previous) => privatePage<Shop>(path, signal, previous)),
        staleTime: FRESH_MS,
      }),
    () =>
      client.prefetchQuery({
        queryKey: ['me', 'stats'],
        queryFn: ({ signal }) => api<StatsView>('/v1/me/stats', { signal }),
        staleTime: FRESH_MS,
      }),
    () =>
      client.prefetchQuery({
        queryKey: ['wardrobe', userId],
        queryFn: ({ signal }) => privatePage<PageTag>('/v1/me/wardrobe', signal),
        staleTime: FRESH_MS,
      }),
  ];
}

export function useWarmPages(userId: string | undefined, allowed: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!userId || !allowed || warmed.has(userId)) return;
    let stopped = false;
    const timer = setTimeout(() => {
      warmed.add(userId);
      void (async () => {
        // a failed one is asked for again by its own page
        for (const load of pages(client, userId)) if (!stopped) await load();
      })();
    }, SETTLE_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [allowed, client, userId]);
}
