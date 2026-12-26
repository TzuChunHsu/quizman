import type { QueryClient } from '@tanstack/react-query';

const changed = {
  match: [
    ['me', 'stats'],
    ['me', 'achievements'],
  ],
  ranked: [
    ['me', 'stats'],
    ['me', 'achievements'],
    ['me', 'ranked'],
    ['me', 'ranked-track'],
    ['me', 'season-rewards'],
  ],
  club: [['liveops']],
  liveops: [['liveops'], ['credits']],
  clock: [['liveops'], ['missions'], ['credits']],
  'level-rewards': [['me', 'level-rewards']],
  'season-rewards': [['me', 'season-rewards']],
  missions: [['missions'], ['credits'], ['me', 'achievements']],
  mail: [['mail'], ['mail-count'], ['credits']],
  redeem: [['redeem-history'], ['credits']],
  inbox: [['mail'], ['mail-count']],
} as const;

// The account summary shares its prefix with unrelated, independently fetched screens.
export async function refreshGrant(qc: QueryClient, source: keyof typeof changed, withItems = false) {
  const keys: (readonly string[])[] = [...changed[source]];
  if (source === 'match' || source === 'ranked') {
    // Do not replay an infinite history cursor chain in the background.
    void qc.invalidateQueries({ queryKey: ['me', 'history', 'MATCH'], refetchType: 'none' });
  }
  if (withItems) keys.push(['wardrobe'], ['shop', 'catalog'], ['shop', 'rotation'], ['me', 'stats']);
  await Promise.all([
    ...(source === 'inbox' ? [] : [qc.invalidateQueries({ queryKey: ['me'], exact: true })]),
    ...keys.map((queryKey) => qc.invalidateQueries({ queryKey })),
  ]);
}
