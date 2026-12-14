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
    enabled: !!userId && !!cosmeticCdnRoot,
    staleTime: 300_000,
  });
}
