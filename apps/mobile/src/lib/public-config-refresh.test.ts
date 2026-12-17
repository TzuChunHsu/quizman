import { environmentManager, focusManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { publicConfigOptions } from './public-config-refresh';

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

it('uses bounded foreground polling, including low-data safety checks, without background polling', () => {
  const client = new QueryClient();
  const load = vi.fn();
  expect(publicConfigOptions(client, '1', 1, load, true, false)).toMatchObject({
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
  });
  expect(publicConfigOptions(client, '1', 1, load, true, true).refetchInterval).toBe(120_000);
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
    await vi.advanceTimersByTimeAsync(30_000);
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

it.each([false, true])('runs the active polling timer at the configured interval (low data: %s)', async (lowData) => {
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  vi.useFakeTimers();
  focusManager.setFocused(true);
  const load = vi.fn(async () => ({ data: { config: 'active' }, etag: 'one' }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.mount();
  const active = publicConfigOptions(client, '1', 1, load, true, lowData);
  const observer = new QueryObserver(client, active);
  const unsubscribe = observer.subscribe(() => {});
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync((lowData ? 120_000 : 60_000) - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    focusManager.setFocused(false);
    // A change event and the React update need not execute in the same tick.
    await vi.advanceTimersByTimeAsync((lowData ? 120_000 : 60_000) * 2);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    client.unmount();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
  }
});
