/** ADR 0029: the shop.iap.provider switch. Pure checks, no database. */
import { DEFAULT_CONFIG, type GameConfig } from '@ka/shared';
import { describe, expect, it } from 'vitest';
import { syntheticManifest } from '../src/dev/synthetic';
import { iapProviderErrors, NATIVE_IAP_AVAILABLE, purchasesOpen } from '../src/services/iap-provider';
import { validateManifest } from '../src/services/releases';

const cfg = (provider: GameConfig['shop']['iap']['provider'], purchases = true): GameConfig => {
  const c = structuredClone(DEFAULT_CONFIG) as GameConfig;
  c.shop.iap.provider = provider;
  c.flags.purchases = purchases;
  return c;
};

describe('IAP provider switch (ADR 0029)', () => {
  it('the native path is not available in this build', () => {
    expect(NATIVE_IAP_AVAILABLE).toBe(false);
  });

  it('revenuecat keeps today’s behaviour; flags.purchases=false stops new purchases', () => {
    expect(purchasesOpen(cfg('revenuecat'))).toBe(true);
    expect(purchasesOpen(cfg('revenuecat', false))).toBe(false);
  });

  it('native keeps the shop closed while it is not built, and cannot be published', () => {
    expect(purchasesOpen(cfg('native'))).toBe(false);
    expect(iapProviderErrors(cfg('native'))).toEqual([
      'shop.iap.provider: "native" is not available in this build (ADR 0029); use "revenuecat"',
    ]);
    expect(iapProviderErrors(cfg('revenuecat'))).toEqual([]);
  });

  it('release validation refuses a release that selects native, in every environment', async () => {
    type M = Parameters<typeof validateManifest>[0];
    const m = structuredClone(syntheticManifest({ releaseId: 'r-iap-native', seq: 1 })) as M;
    const patch = m.config as { shop?: Record<string, unknown> };
    patch.shop = { ...patch.shop, iap: { provider: 'native' } };
    for (const gate of ['enforce', 'warn'] as const) {
      const report = await validateManifest(m, gate);
      expect(report.ok).toBe(false);
      expect(report.errors.filter((e) => e.startsWith('shop.iap.provider'))).toHaveLength(1);
    }
    const okRelease = syntheticManifest({ releaseId: 'r-iap-rc', seq: 1 }) as M;
    const report = await validateManifest(okRelease, 'warn');
    expect(report.errors.filter((e) => e.startsWith('shop.iap.provider'))).toEqual([]);
  });

  it('a stored release without the key still sells through RevenueCat', async () => {
    type M = Parameters<typeof validateManifest>[0];
    const m = syntheticManifest({ releaseId: 'r-iap-old', seq: 1 }) as M;
    expect((m.config as { shop?: { iap?: unknown } }).shop?.iap).toBeUndefined();
    const report = await validateManifest(m, 'warn');
    expect(report.errors.filter((e) => e.startsWith('shop.iap.provider') || e.startsWith('config:'))).toEqual([]);
  });
});
