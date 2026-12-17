import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '../state/session';
import { api, fetchPublicCatalog } from './api';
import { APP_CONFIG } from './config';
import type { ConditionalValue } from './request-optimizer';
import type { EquipmentArt } from './cosmetics.logic';

export const cosmeticCdnRoot = process.env.EXPO_PUBLIC_COSMETIC_CDN_URL;

export function useCosmeticEquipment() {
  const userId = useSession((s) => s.me?.userId);
  return useQuery({
    queryKey: ['equipment', userId],
    queryFn: ({ signal }) => api<EquipmentArt>('/v1/me/equipment', { signal }),
    enabled: !!userId,
    staleTime: 300_000,
  });
}

export interface HomeTheme {
  assetId?: string;
  themeId: string;
  manifest: { fallback_theme_id: string; color_tokens: Record<string, string> };
}

type HomeThemeCatalog = { enabled: boolean; themes: HomeTheme[] };

export function useHomeThemes() {
  const client = useQueryClient();
  // React Query retains both the versioned representation and its validator; views only see the data.
  const queryKey = ['home-themes', APP_CONFIG.appVersion, APP_CONFIG.protocol] as const;
  return useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      fetchPublicCatalog(client.getQueryData<ConditionalValue<HomeThemeCatalog>>(queryKey), signal),
    select: (representation) => representation.data,
    staleTime: 60_000,
  });
}
