/** ADR 0030, ADR 0040: the global shop switch, the top-up switch and store readiness. Pure checks, no database. */
import { DEFAULT_CONFIG, type GameConfig } from '@ka/shared';
import { describe, expect, it } from 'vitest';
import { syntheticManifest } from '../src/dev/synthetic';
import { cosmeticPurchasesOpen, storeReady, topUpsOpen } from '../src/services/iap-provider';
import { validateManifest } from '../src/services/releases';

const cfg = (purchases: boolean, enabled: boolean): GameConfig => {
  const c = structuredClone(DEFAULT_CONFIG) as GameConfig;
  c.flags.purchases = purchases;
  c.shop.iap = { enabled };
  return c;
};

type M = Parameters<typeof validateManifest>[0];
const release = (iap: unknown): M => {
  const m = structuredClone(syntheticManifest({ releaseId: 'r-iap', seq: 1 })) as M;
  const patch = m.config as { shop?: Record<string, unknown> };
  patch.shop = { ...patch.shop, iap };
  return m;
};

describe('store top-up controls', () => {
  it('both switches are on by default', () => {
    expect(DEFAULT_CONFIG.shop.iap).toEqual({ enabled: true });
    expect(topUpsOpen(DEFAULT_CONFIG)).toBe(true);
    expect(cosmeticPurchasesOpen(DEFAULT_CONFIG)).toBe(true);
  });

  it.each([
    [true, true, true, true],
    [true, false, true, false],
    [false, true, false, false],
    [false, false, false, false],
  ])('shop %s, top-ups %s: 造型館 %s, top-ups %s', (purchases, enabled, cosmetic, topUps) => {
    const c = cfg(purchases, enabled);
    expect(cosmeticPurchasesOpen(c)).toBe(cosmetic);
    expect(topUpsOpen(c)).toBe(topUps);
  });

  it('a malformed configuration fails closed', () => {
    const base = cfg(true, true);
    const open = (iap: unknown, flags: unknown = base.flags) =>
      topUpsOpen({ flags, shop: { iap } } as unknown as GameConfig);
    for (const iap of [{ enabled: 'true' }, { enabled: 1 }, {}, undefined, null]) expect(open(iap)).toBe(false);
    expect(open({ enabled: true }, { ...base.flags, purchases: 'yes' })).toBe(false);
    expect(open({ enabled: true }, null)).toBe(false);
    expect(cosmeticPurchasesOpen({ flags: undefined } as unknown as GameConfig)).toBe(false);
  });

  it('each store is ready only when its purchases can be verified', () => {
    const apple = { appleVerifier: {} as never, playApi: null };
    const play = { appleVerifier: null, playApi: {} as never };
    expect([storeReady(apple, 'app_store'), storeReady(apple, 'play_store')]).toEqual([true, false]);
    expect([storeReady(play, 'app_store'), storeReady(play, 'play_store')]).toEqual([false, true]);
  });

  it('release validation accepts the switch off and refuses anything else', async () => {
    const errors = async (iap: unknown) =>
      (await validateManifest(release(iap), 'warn')).errors.filter((e) => e.includes('iap'));
    expect(await errors({ enabled: false })).toEqual([]);
    expect(await errors({ enabled: 'off' })).not.toEqual([]);
    expect(await errors({ enabled: true, provider: 'revenuecat' })).not.toEqual([]);
  });
});
