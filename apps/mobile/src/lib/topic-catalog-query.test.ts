import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { topicLabels, roomChoices, refreshInvalidatedTopicCatalog, TOPIC_CATALOG_KEY } from './topic-catalog-query';

it('refreshes the invalidated topic catalogue once across focused observers', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, gcTime: 0 } } });
  const fetcher = vi.fn().mockResolvedValueOnce({ stars: 1 }).mockResolvedValueOnce({ stars: 2 });
  const options = { queryKey: TOPIC_CATALOG_KEY, queryFn: fetcher };
  await client.fetchQuery(options);
  const list = new QueryObserver(client, options).subscribe(() => {});
  const detail = new QueryObserver(client, options).subscribe(() => {});
  try {
    await refreshInvalidatedTopicCatalog(client);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await client.invalidateQueries({ queryKey: ['topics'], refetchType: 'none' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await Promise.all([refreshInvalidatedTopicCatalog(client), refreshInvalidatedTopicCatalog(client)]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(TOPIC_CATALOG_KEY)).toEqual({ stars: 2 });
    await refreshInvalidatedTopicCatalog(client);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    detail();
    list();
    client.clear();
  }
});

it('shares fresh topic labels and picker modes without leaking progress or renewing the timestamp', async () => {
  const client = new QueryClient();
  const updatedAt = Date.now() - 2000;
  const entry = { topicId: 'one', name: 'title', category: 'cat', tags: [], supportedAnswerModes: ['TEXT_ENTRY'] };
  client.setQueryData(TOPIC_CATALOG_KEY, { topics: [{ ...entry, tiers: [{ stars: 3 }] }] }, { updatedAt });
  expect(roomChoices(client).initialData()).toEqual({ topics: [entry] });
  expect(roomChoices(client).initialDataUpdatedAt()).toEqual(updatedAt);
  expect(topicLabels(client).initialData()?.topics).toEqual([{ topicId: 'one', name: 'title' }]);
  await client.invalidateQueries({ queryKey: TOPIC_CATALOG_KEY, exact: true });
  expect(topicLabels(client).initialData()).toBeUndefined();
  client.clear();
});
