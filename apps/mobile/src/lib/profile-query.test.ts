import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { bootstrapProfile } from './profile-query';

it('shares one profile request between session startup and the home observer', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 20_000, gcTime: 0 } } });
  let complete!: (profile: { userId: string }) => void;
  const load = vi.fn((_signal: AbortSignal) => new Promise<{ userId: string }>((resolve) => (complete = resolve)));
  const observer = new QueryObserver(client, { queryKey: ['me'], queryFn: ({ signal }) => load(signal) });
  const stop = observer.subscribe(() => {});
  try {
    const bootstrap = bootstrapProfile(client, load, false);
    expect(load).toHaveBeenCalledTimes(1);
    complete({ userId: 'first' });
    await expect(bootstrap).resolves.toEqual({ userId: 'first' });
    await expect(bootstrapProfile(client, load, false)).resolves.toEqual({ userId: 'first' });
    expect(load).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    client.clear();
  }
});

it('forces same-account auth refresh and propagates cancellation for an obsolete account', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 20_000 } } });
  client.setQueryData(['me'], { userId: 'old' });
  const load = vi.fn((signal: AbortSignal) => {
    return new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  const pending = bootstrapProfile(client, load, true);
  const settled = pending.catch(() => undefined);
  try {
    expect(load).toHaveBeenCalledTimes(1);
    await client.cancelQueries({ queryKey: ['me'], exact: true });
    expect(load.mock.calls[0]?.[0].aborted).toBe(true);
    client.removeQueries({ queryKey: ['me'], exact: true });
    await settled; // TanStack can resolve the reverted cache on cancellation; AuthGate ignores outdated generations.
    expect(client.getQueryData(['me'])).toBeUndefined();
  } finally {
    client.clear();
  }
});
