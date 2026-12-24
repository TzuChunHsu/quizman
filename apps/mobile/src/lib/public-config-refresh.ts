import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { ConditionalValue } from './request-optimizer';

type Representation = ConditionalValue<{ config: unknown }>;
type ConfigLoader = (previous: Representation | undefined, signal: AbortSignal) => Promise<Representation>;

export const publicConfigKey = (appVersion: string, protocol: number) =>
  ['public-config', appVersion, protocol] as const;

export const CONFIG_POLL_MS = 5 * 60_000;

/** TanStack owns the representation, its ETag and every refetch; there is no transport cache. */
export function publicConfigOptions(
  client: QueryClient,
  appVersion: string,
  protocol: number,
  load: ConfigLoader,
  active: boolean,
  /** the maintenance page is up and waits for the end of it */
  maintenance: boolean,
) {
  const queryKey = publicConfigKey(appVersion, protocol);
  return queryOptions({
    queryKey,
    queryFn: ({ signal }) => load(client.getQueryData<Representation>(queryKey), signal),
    enabled: active,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    // Every open app asks, so it asks rarely: a server in maintenance says so in its answers anyway (service-gate.logic.ts),
    // and a feature that was switched off is refused by the server itself. Only the page that waits asks every minute.
    refetchInterval: maintenance ? 60_000 : CONFIG_POLL_MS,
    refetchIntervalInBackground: false,
  });
}
