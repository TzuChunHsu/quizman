import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { createContext, useContext, useEffect, useMemo } from 'react';
import { useSession } from '../state/session';
import { api } from './api';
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

/** What to draw instead of the worn outfit: a look being tried on in a preview (item-scene.tsx). */
export const OutfitPreview = createContext<EquipmentArt | null>(null);

export function useCosmeticEquipment() {
  const preview = useContext(OutfitPreview);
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
  return preview ? { ...q, data: preview } : q;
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
