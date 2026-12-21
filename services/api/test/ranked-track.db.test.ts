import { expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '@ka/shared';
import { rankedGrant, rankedView } from '../src/services/ranked-track';
import { setup, uid } from './helpers';
it('pays every tier with coins, limits repeat opponents and carries excess across weeks', async () => {
  const h = await setup('ranktrack');
  try {
    const u = uid(),
      o = uid(),
      p = DEFAULT_CONFIG.rewards.rankedChests!;
    const day = '2026-12-21';
    const grant = (id: string, d = day) => h.api.begin((tx) => rankedGrant(tx, p, u, id, d, uid(), 'WIN'));
    expect(await grant(o)).toMatchObject({ first: true, coins: 50 });
    await grant(o);
    await grant(o);
    expect(await grant(o)).toBeNull();
    expect(await grant(uid())).toMatchObject({ chest: 'bronze', coins: 100, gems: 5 });
    for (let i = 5; i <= 21; i++) {
      const r = await grant(uid());
      if (i === 9) expect(r).toMatchObject({ chest: 'silver', coins: 200, gems: 10 });
      if (i === 17) expect(r).toMatchObject({ chest: 'gold', coins: 300, gems: 15 });
      if (i === 20) expect(r).toMatchObject({ chest: 'repeat', coins: 50, gems: 3 });
    }
    expect(await rankedView(h.api, p, u, day)).toMatchObject({ weekly: 63, remaining: 7 });
    const next = '2026-12-28';
    for (let i = 1; i <= 17; i++) await grant(uid(), next);
    expect(await rankedView(h.api, p, u, next)).toMatchObject({ weekly: 51, remaining: 6 });
    await grant(uid(), next);
    await h.api.begin((tx) => rankedGrant(tx, p, u, uid(), next, uid(), 'DRAW'));
    const last = '2027-01-04';
    for (let i = 1; i <= 16; i++) await grant(uid(), last);
    expect(await grant(uid(), last)).toMatchObject({ both: true, chest: 'gold', coins: 350, gems: 18, remaining: 10 });
  } finally {
    await h.close();
  }
}, 60000);
