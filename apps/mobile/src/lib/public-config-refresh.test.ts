import { environmentManager, focusManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG_POLL_MS, publicConfigOptions } from './public-config-refresh';

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

it('asks rarely while the app is open, every minute during maintenance, and never in the background', () => {
  const client = new QueryClient();
  const load = vi.fn();
  expect(publicConfigOptions(client, '1', 1, load, true, false)).toMatchObject({
    staleTime: 60_000,
    refetchInterval: CONFIG_POLL_MS,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
  });
  expect(publicConfigOptions(client, '1', 1, load, true, true).refetchInterval).toBe(60_000);
  expect(publicConfigOptions(client, '1', 1, load, false, false)).toMatchObject({ enabled: false });
});

it('revalidates a stale foreground representation with its ETag and deduplicates a simultaneous manual refresh', async () => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  const old = { data: { config: { maintenance: false } }, etag: 'original' };
  const next = { data: { config: { maintenance: true } }, etag: 'runtime-override' };
  let complete!: (value: typeof next) => void;
  const load = vi
    .fn()
    .mockResolvedValueOnce(old)
    .mockImplementationOnce(
      () =>
        new Promise<typeof next>((resolve) => {
          complete = resolve;
        }),
    );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.mount();
  const options = (active: boolean) => publicConfigOptions(client, '1', 1, load, active, false);
  const observer = new QueryObserver(client, options(true));
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    focusManager.setFocused(false);
    observer.setOptions(options(false));
    await vi.advanceTimersByTimeAsync(90_000);
    expect(load).toHaveBeenCalledTimes(1);
    focusManager.setFocused(true);
    observer.setOptions(options(true));
    const manual = client.refetchQueries({ queryKey: options(true).queryKey, exact: true }, { cancelRefetch: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(2);
    expect(load.mock.calls[1]?.[0]).toEqual(old);
    complete(next);
    await manual;
    expect(client.getQueryData(options(true).queryKey)).toEqual(next);
  } finally {
    unsubscribe();
    client.unmount();
    client.clear();
  }
});

it.each([false, true])('runs the active polling timer at its interval (maintenance: %s)', async (maintenance) => {
  const every = maintenance ? 60_000 : CONFIG_POLL_MS;
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  vi.useFakeTimers();
  focusManager.setFocused(true);
  const load = vi.fn(async () => ({ data: { config: 'active' }, etag: 'one' }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.mount();
  const active = publicConfigOptions(client, '1', 1, load, true, maintenance);
  const observer = new QueryObserver(client, active);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(every - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    focusManager.setFocused(false);
    // A change event and the React update need not execute in the same tick.
    await vi.advanceTimersByTimeAsync(every * 2);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    client.unmount();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
  }
});
