import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { api } from './api';
import { refreshInvalidatedTopicCatalog, TOPIC_CATALOG_KEY } from './topic-catalog-query';
import type { TopicCatalog } from './topics.logic';

export function useTopicCatalog() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: TOPIC_CATALOG_KEY,
    queryFn: ({ signal }) => api<TopicCatalog>('/v1/topics', { signal }),
    staleTime: 60_000,
  });
  useFocusEffect(
    useCallback(() => {
      void refreshInvalidatedTopicCatalog(client);
    }, [client]),
  );
  return query;
}
