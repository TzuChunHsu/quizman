import type { Topic, TopicCatalog } from './topics.logic';
import type { QueryClient } from '@tanstack/react-query';

export const TOPIC_CATALOG_KEY = ['topics'] as const;

/** Restore post-run stars/progress on screen return without refetching on every navigation. */
export function refreshInvalidatedTopicCatalog(client: QueryClient) {
  if (!client.getQueryState(TOPIC_CATALOG_KEY)?.isInvalidated) return;
  // Another observer may already be refreshing the same query; keep that request in flight.
  return client.refetchQueries({ queryKey: TOPIC_CATALOG_KEY, exact: true, type: 'active' }, { cancelRefetch: false });
}

export type RoomChoice = Required<Pick<Topic, 'topicId' | 'name' | 'category' | 'tags' | 'supportedAnswerModes'>>;
type Labels = { topics: Pick<Topic, 'topicId' | 'name'>[] };
type Picker = { topics: RoomChoice[] };

// Compute once when a compact query is created, without copying player progress
// or extending the original ten-minute freshness window.
function seed<T>(client: QueryClient, select: (topics: Topic[]) => T | undefined) {
  return {
    initialData: () => {
      const full = client.getQueryState<TopicCatalog>(TOPIC_CATALOG_KEY);
      if (!full?.data || full.isInvalidated || Date.now() - full.dataUpdatedAt >= 600_000) return undefined;
      return select(full.data.topics);
    },
    initialDataUpdatedAt: () => client.getQueryState(TOPIC_CATALOG_KEY)?.dataUpdatedAt,
  };
}

export function topicLabels(client: QueryClient) {
  return seed<Labels>(client, (rows) => ({ topics: rows.map(({ topicId, name }) => ({ topicId, name })) }));
}

export function roomChoices(client: QueryClient) {
  return seed<Picker>(client, (rows) => {
    const topics: RoomChoice[] = [];
    for (const { topicId, name, category, tags, supportedAnswerModes } of rows) {
      if (!supportedAnswerModes) return undefined;
      topics.push({ topicId, name, category, tags, supportedAnswerModes });
    }
    return { topics };
  });
}
