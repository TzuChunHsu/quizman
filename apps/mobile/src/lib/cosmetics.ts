import { useQuery } from '@tanstack/react-query';
import { useSession } from '../state/session';
import { api } from './api';
import type { EquipmentArt } from './cosmetics.logic';

export const cosmeticCdnRoot = process.env.EXPO_PUBLIC_COSMETIC_CDN_URL;

export function useCosmeticEquipment() {
  const userId = useSession((s) => s.me?.userId);
  return useQuery({
    queryKey: ['equipment', userId],
    queryFn: () => api<EquipmentArt>('/v1/me/equipment'),
    enabled: !!userId,
    staleTime: 300_000,
  });
}

export interface HomeTheme {
  assetId?: string;
  themeId: string;
  manifest: { fallback_theme_id: string; color_tokens: Record<string, string> };
}

export function useHomeThemes() {
  return useQuery({
    queryKey: ['home-themes'],
    queryFn: () => api<{ enabled: boolean; themes: HomeTheme[] }>('/v1/catalog/themes'),
    staleTime: 60_000,
  });
}
