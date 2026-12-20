import type { QueryClient } from '@tanstack/react-query';

export const TOPIC_CATALOG_KEY = ['topics'] as const;

/** Restore post-run stars/progress on screen return without refetching on every navigation. */
export function refreshInvalidatedTopicCatalog(client: QueryClient) {
  if (!client.getQueryState(TOPIC_CATALOG_KEY)?.isInvalidated) return;
  // Another observer may already be refreshing the same query; keep that request in flight.
  return client.refetchQueries({ queryKey: TOPIC_CATALOG_KEY, exact: true, type: 'active' }, { cancelRefetch: false });
}
