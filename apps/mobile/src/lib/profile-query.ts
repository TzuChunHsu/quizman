import { queryOptions, type QueryClient } from '@tanstack/react-query';

export function profileQueryOptions<T>(load: (signal: AbortSignal) => Promise<T>) {
  return queryOptions({
    queryKey: ['me'] as const,
    queryFn: ({ signal }) => load(signal),
  });
}

/** Join the profile observers' in-flight request while retaining an explicit fresh read on same-user auth events. */
export function bootstrapProfile<T>(
  client: QueryClient,
  load: (signal: AbortSignal) => Promise<T>,
  fresh: boolean,
): Promise<T> {
  return client.fetchQuery({ ...profileQueryOptions(load), retry: false, ...(fresh ? { staleTime: 0 } : {}) });
}
