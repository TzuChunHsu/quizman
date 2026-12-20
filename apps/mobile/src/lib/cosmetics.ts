import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useEffect, useMemo } from 'react';
import { useSession } from '../state/session';
import { api, fetchPublicCatalog } from './api';
import { APP_CONFIG } from './config';
import type { ConditionalValue } from './request-optimizer';
import {
  equippedPrefetchUrls,
  listPrefetchUrls,
  lookItemIds,
  mayPrefetch,
  outfitsFromLooks,
  type CosmeticArt,
  type EquipmentArt,
  type LooksResponse,
  type PlayerLooks,
} from './cosmetics.logic';

/** The player's own switches that decide whether any picture is fetched ahead (§6.3). */
export function usePrefetchSettings() {
  const prefetchArt = useSession((s) => s.settings.prefetchArt === true);
  const lowDataMode = useSession((s) => s.settings.lowDataMode === true);
  return { prefetchArt, lowDataMode };
}

export function useCosmeticEquipment() {
  const userId = useSession((s) => s.me?.userId);
  const settings = usePrefetchSettings();
  const q = useQuery({
    queryKey: ['equipment', userId],
    queryFn: ({ signal }) => api<EquipmentArt>('/v1/me/equipment', { signal }),
    enabled: !!userId,
    staleTime: 300_000,
  });
  // launch: what the player wears (at most six files), only when they allow fetching ahead
  const urls = equippedPrefetchUrls(q.data).join(' ');
  useEffect(() => {
    if (!urls || !mayPrefetch({ serverAllows: true, ...settings })) return;
    void Image.prefetch(urls.split(' '), { cachePolicy: 'disk' }).catch(() => undefined);
  }, [urls, settings.prefetchArt, settings.lowDataMode]);
  return q;
}

/**
 * Other players' outfits in a room (opponent cosmetic sync). Asks only when the room's LOBBY view carries looks,
 * which the server sends only while flags.opponentCosmetics is on; any failure leaves everyone in the plain look.
 */
export function useOpponentOutfits(
  players: readonly { userId: string; looks?: PlayerLooks }[] | undefined,
  meId: string | undefined,
): ReadonlyMap<string, EquipmentArt> {
  const list = players ?? [];
  const key = lookItemIds(list, meId).join(',');
  const q = useQuery({
    queryKey: ['looks', key],
    queryFn: ({ signal }) => api<LooksResponse>(`/v1/cosmetics/looks?items=${encodeURIComponent(key)}`, { signal }),
    enabled: key.length > 0,
    staleTime: 300_000,
    retry: false,
  });
  return useMemo(() => outfitsFromLooks(list, key ? q.data : undefined, meId), [list, key, q.data, meId]);
}

/** Shop scrolling: list pictures of the next page only, when the server and the player allow it. */
export function prefetchListArt(
  items: { type: string; art?: CosmeticArt }[],
  cdn: string | undefined,
  allow: { serverAllows: boolean; prefetchArt: boolean; lowDataMode: boolean },
) {
  if (!mayPrefetch(allow)) return;
  const urls = listPrefetchUrls(items, cdn);
  if (urls.length) void Image.prefetch(urls, { cachePolicy: 'disk' }).catch(() => undefined);
}

export interface HomeTheme {
  assetId?: string;
  themeId: string;
  manifest: { fallback_theme_id: string; color_tokens: Record<string, string> };
}

type HomeThemeCatalog = { enabled: boolean; themes: HomeTheme[] };

export function useHomeThemes(enabled = true) {
  const client = useQueryClient();
  // React Query retains both the versioned representation and its validator; views only see the data.
  const queryKey = ['home-themes', APP_CONFIG.appVersion, APP_CONFIG.protocol] as const;
  return useQuery({
    queryKey,
    enabled,
    queryFn: ({ signal }) =>
      fetchPublicCatalog(client.getQueryData<ConditionalValue<HomeThemeCatalog>>(queryKey), signal),
    select: (representation) => representation.data,
    staleTime: 60_000,
  });
}

/** Detail and equipped pictures of one item, loaded when the player taps it (GET /v1/shop/items/:itemId/art). */
export function useItemArt(itemId: string | null | undefined, enabled = true) {
  const userId = useSession((s) => s.me?.userId);
  return useQuery({
    queryKey: ['item-art', userId, itemId],
    queryFn: ({ signal }) =>
      api<{ itemId: string; type: string; cdn?: string; art: CosmeticArt | null }>(
        `/v1/shop/items/${encodeURIComponent(itemId!)}/art`,
        { signal },
      ),
    enabled: !!userId && !!itemId && enabled,
    staleTime: 300_000,
  });
}
