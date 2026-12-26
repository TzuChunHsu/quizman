import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { refreshGrant } from './reward-refresh';

async function starts(source: Parameters<typeof refreshGrant>[1], withItems = false) {
  const client = new QueryClient();
  const requests: string[] = [];
  const keys = [
    'me',
    'liveops/a',
    'credits',
    'me/stats',
    'me/achievements',
    'me/level-rewards/a/2',
    'me/season-rewards/a',
    'wardrobe/a',
    'shop/catalog/a',
    'shop/rotation/a',
    'mail',
    'mail-count',
    'missions',
    'me/ranked-track',
    'me/history/MATCH',
  ];
  const stops = keys.map((key) => {
    const queryKey = key.split('/');
    client.setQueryData(queryKey, {});
    return new QueryObserver(client, {
      queryKey,
      staleTime: 60_000,
      queryFn: async ({ signal }) => {
        signal.throwIfAborted();
        requests.push(key);
        return {};
      },
    }).subscribe(() => {});
  });
  await refreshGrant(client, source, withItems);
  stops.forEach((stop) => stop());
  client.clear();
  return requests.sort();
}
it('refetches only the wallet and the claimed benefit once', async () => {
  expect(await starts('club')).toEqual(['liveops/a', 'me']);
  expect(await starts('level-rewards')).toEqual(['me', 'me/level-rewards/a/2']);
  expect(await starts('season-rewards')).toEqual(['me', 'me/season-rewards/a']);
});
it('refreshes inventory only for item grants and never reloads the wallet on read or archive', async () => {
  expect(await starts('season-rewards', true)).toEqual([
    'me',
    'me/season-rewards/a',
    'me/stats',
    'shop/catalog/a',
    'shop/rotation/a',
    'wardrobe/a',
  ]);
  expect(await starts('inbox')).toEqual(['mail', 'mail-count']);
  expect(await starts('clock')).toEqual(['credits', 'liveops/a', 'me', 'missions']);
  expect(await starts('missions')).toEqual(['credits', 'me', 'me/achievements', 'missions']);
});

it('does not replay other game modes or full history after match payouts', async () => {
  expect(await starts('match')).toEqual(['me', 'me/achievements', 'me/stats']);
  expect(await starts('ranked')).toEqual([
    'me',
    'me/achievements',
    'me/ranked-track',
    'me/season-rewards/a',
    'me/stats',
  ]);
});
