import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { ConditionalValue } from './request-optimizer';

type Representation = ConditionalValue<{ config: unknown }>;
type ConfigLoader = (previous: Representation | undefined, signal: AbortSignal) => Promise<Representation>;

export const publicConfigKey = (appVersion: string, protocol: number) =>
  ['public-config', appVersion, protocol] as const;

/** TanStack owns the representation, its ETag and every refetch; there is no transport cache. */
export function publicConfigOptions(
  client: QueryClient,
  appVersion: string,
  protocol: number,
  load: ConfigLoader,
  active: boolean,
  lowData: boolean,
) {
  const queryKey = publicConfigKey(appVersion, protocol);
  return queryOptions({
    queryKey,
    queryFn: ({ signal }) => load(client.getQueryData<Representation>(queryKey), signal),
    enabled: active,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    // Even low-data clients need a bounded safety/maintenance refresh while active.
    refetchInterval: lowData ? 120_000 : 60_000,
    refetchIntervalInBackground: false,
  });
}
