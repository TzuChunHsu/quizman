import { useQuery } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useSession } from '../state/session';
import { api } from './api';
import type { AnswerMode } from './types';

export function useRankedAvailability() {
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const me = useSession((s) => s.me);
  const enabled = focused && !!me && !me.isGuest;
  const result = useQuery({
    queryKey: ['ranked-availability', me?.userId],
    queryFn: ({ signal }) => api<Record<AnswerMode, boolean>>('/v1/ranked/availability', { signal }),
    enabled,
    staleTime: 15000,
    refetchInterval: enabled ? 60000 : false,
    retry: false,
  });
  return {
    availability: enabled && !result.isError ? result.data : undefined,
    unavailable: result.isError || me?.isGuest === true,
  };
}
