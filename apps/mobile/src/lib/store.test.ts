import { describe, expect, it } from 'vitest';
import { gemsNow, passTotal, referencePrice, sortStore, type GemPackRow } from './store.logic';

const row = (product_id: string, gems: number, extras?: Partial<NonNullable<GemPackRow['extras']>>): GemPackRow => ({
  platform: 'app_store',
  product_id,
  gems,
  extras: extras ? { kind: 'GEM_PACK', label: product_id, credits: 0, itemIds: [], passDays: 0, ...extras } : undefined,
});
const rows: GemPackRow[] = [
  row('quizman.gems.1250', 1250, { bonusGems: 1250, refTwd: 330 }),
  row('quizman.gems.100', 100),
  row('quizman.pack.pals', 600, { kind: 'BUNDLE' }),
  row('quizman.starter.icebreaker', 150, { kind: 'STARTER', bonusGems: 150, refTwd: 33 }),
  row('quizman.club.30d', 100, { kind: 'CLUB_PASS', bonusGems: 200, passDays: 30 }),
  { platform: 'play_store', product_id: 'quizman.gems.100', gems: 100 },
];

describe('store page', () => {
  it('splits starter, club, limited packs and 汪鑽 for this platform, 汪鑽 ascending', () => {
    const s = sortStore(rows, 'app_store');
    expect(s.starter?.product_id).toBe('quizman.starter.icebreaker');
    expect(s.club?.product_id).toBe('quizman.club.30d');
    expect(s.bundles.map((p) => p.product_id)).toEqual(['quizman.pack.pals']);
    expect(s.packs.map((p) => p.gems)).toEqual([100, 1250]);
    expect(sortStore(rows, 'play_store').starter).toBeNull();
  });

  it('shows the reference price the CMS sent, or nothing', () => {
    expect(referencePrice(rows[0]!)).toBe('NT$330');
    expect(referencePrice(rows[1]!)).toBeNull();
  });

  it('adds up what a purchase and a whole pass pay', () => {
    expect(gemsNow(rows[0]!)).toBe(2500);
    expect(gemsNow(rows[1]!)).toBe(100);
    expect(passTotal(rows[4]!, { dailyGems: 30, dailyCoins: 100 })).toEqual({ gems: 1200, coins: 3000 });
  });
});
