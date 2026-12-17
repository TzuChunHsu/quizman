/** ADR 0030: the global shop switch, the top-up switch and the provider. Pure checks, no database. */
import { DEFAULT_CONFIG, validateStoredConfig, type GameConfig } from '@ka/shared';
import { describe, expect, it } from 'vitest';
import { syntheticManifest } from '../src/dev/synthetic';
import {
  cosmeticPurchasesOpen,
  iapProviderAvailable,
  iapProviderErrors,
  NATIVE_IAP_AVAILABLE,
  topUpsOpen,
} from '../src/services/iap-provider';
import { validateManifest } from '../src/services/releases';

const cfg = (
  purchases: boolean,
  enabled: boolean,
  provider: GameConfig['shop']['iap']['provider'] = 'revenuecat',
): GameConfig => {
  const c = structuredClone(DEFAULT_CONFIG) as GameConfig;
  c.flags.purchases = purchases;
  c.shop.iap = { enabled, provider };
  return c;
};

type M = Parameters<typeof validateManifest>[0];
const release = (id: string, iap?: unknown): M => {
  const m = structuredClone(syntheticManifest({ releaseId: id, seq: 1 })) as M;
  if (iap !== undefined) {
    const patch = m.config as { shop?: Record<string, unknown> };
    patch.shop = { ...patch.shop, iap };
  }
  return m;
};
const iapErrors = (r: { errors: string[] }) =>
  r.errors.filter((e) => e.startsWith('shop.iap') || e.startsWith('config:') || e.includes('shop.iap'));

describe('store top-up controls (ADR 0030)', () => {
  it('the native path is not available in this build', () => {
    expect(NATIVE_IAP_AVAILABLE).toBe(false);
    expect(iapProviderAvailable('native')).toBe(false);
    expect(iapProviderAvailable('revenuecat')).toBe(true);
  });

  it('RevenueCat with both switches on is the default', () => {
    expect(DEFAULT_CONFIG.flags.purchases).toBe(true);
    expect(DEFAULT_CONFIG.shop.iap).toEqual({ enabled: true, provider: 'revenuecat' });
    expect(topUpsOpen(DEFAULT_CONFIG)).toBe(true);
    expect(cosmeticPurchasesOpen(DEFAULT_CONFIG)).toBe(true);
  });

  // the approved behaviour matrix (IAP-01 review §3)
  it.each([
    [true, true, 'revenuecat', true, true],
    [true, false, 'revenuecat', true, false],
    [false, true, 'revenuecat', false, false],
    [false, false, 'revenuecat', false, false],
    [true, true, 'native', true, false],
    [true, false, 'native', true, false],
    [false, true, 'native', false, false],
  ] as const)(
    'shop %s, top-ups %s, provider %s: 造型館 %s, top-ups %s',
    (purchases, enabled, provider, cosmetic, topUps) => {
      const c = cfg(purchases, enabled, provider);
      expect(cosmeticPurchasesOpen(c)).toBe(cosmetic);
      expect(topUpsOpen(c)).toBe(topUps);
    },
  );

  it('the 造型館 never reads the top-up switch', () => {
    for (const enabled of [true, false])
      for (const provider of ['revenuecat', 'native'] as const)
        expect(cosmeticPurchasesOpen(cfg(true, enabled, provider))).toBe(true);
  });

  it('a malformed or unknown configuration fails closed', () => {
    const base = cfg(true, true);
    const bad = (iap: unknown, flags: unknown = base.flags) =>
      topUpsOpen({ flags, shop: { iap } } as unknown as GameConfig);
    expect(bad({ enabled: true, provider: 'disabled' })).toBe(false);
    expect(bad({ enabled: true, provider: 'REVENUECAT' })).toBe(false);
    expect(bad({ enabled: true })).toBe(false);
    expect(bad({ enabled: 'true', provider: 'revenuecat' })).toBe(false);
    expect(bad({ enabled: 1, provider: 'revenuecat' })).toBe(false);
    expect(bad(undefined)).toBe(false);
    expect(bad(null)).toBe(false);
    expect(bad({ enabled: true, provider: 'revenuecat' }, { ...base.flags, purchases: 'yes' })).toBe(false);
    expect(bad({ enabled: true, provider: 'revenuecat' }, null)).toBe(false);
    expect(cosmeticPurchasesOpen({ flags: undefined } as unknown as GameConfig)).toBe(false);
  });

  it('native and unsupported providers cannot be published', () => {
    expect(iapProviderErrors(cfg(true, true, 'native'))).toEqual([
      'shop.iap.provider: "native" is not available in this build (ADR 0030); use "revenuecat"',
    ]);
    expect(iapProviderErrors(cfg(true, false, 'native'))).toHaveLength(1);
    expect(iapProviderErrors(cfg(true, true))).toEqual([]);
    expect(
      iapProviderErrors({ flags: DEFAULT_CONFIG.flags, shop: { iap: { enabled: true, provider: 'x' } } } as never),
    ).toEqual(['shop.iap.provider: unsupported value "x"; use "revenuecat"']);
  });

  it('release validation refuses a release that selects native, in every environment, even with top-ups off', async () => {
    for (const iap of [{ provider: 'native' }, { enabled: false, provider: 'native' }])
      for (const gate of ['enforce', 'warn'] as const) {
        const report = await validateManifest(release('r-iap-native', iap), gate);
        expect(report.ok).toBe(false);
        expect(report.errors.filter((e) => e.startsWith('shop.iap.provider'))).toHaveLength(1);
      }
  });

  it('release validation refuses an unsupported provider and a non-boolean switch through the schema', async () => {
    for (const iap of [
      { enabled: true, provider: 'disabled' },
      { enabled: 'off', provider: 'revenuecat' },
      { enabled: true, provider: 'revenuecat', bypass: true },
    ]) {
      const report = await validateManifest(release('r-iap-bad', iap), 'warn');
      expect(report.ok).toBe(false);
      expect(report.errors.some((e) => e.includes('shop') && e.includes('iap'))).toBe(true);
    }
  });

  it('a release that turns top-ups off validates and keeps the 造型館 open', async () => {
    const report = await validateManifest(release('r-iap-off', { enabled: false }), 'warn');
    expect(iapErrors(report)).toEqual([]);
  });

  it('a stored release from before these keys keeps its old behaviour', async () => {
    const m = release('r-iap-old');
    expect((m.config as { shop?: { iap?: unknown } }).shop?.iap).toBeUndefined();
    const report = await validateManifest(m, 'warn');
    expect(iapErrors(report)).toEqual([]);

    // a whole config stored before shop.iap existed: RevenueCat, top-ups follow flags.purchases as before
    const old = structuredClone(DEFAULT_CONFIG) as unknown as {
      shop: Record<string, unknown>;
      flags: { purchases: boolean };
    };
    delete old.shop.iap;
    for (const purchases of [true, false]) {
      old.flags.purchases = purchases;
      const r = validateStoredConfig(old);
      expect(r.shop.iap).toEqual({ enabled: true, provider: 'revenuecat' });
      expect(topUpsOpen(r)).toBe(purchases);
    }
    // a config stored with the provider only (before shop.iap.enabled) keeps selling
    const providerOnly = structuredClone(DEFAULT_CONFIG) as unknown as { shop: { iap: Record<string, unknown> } };
    providerOnly.shop.iap = { provider: 'revenuecat' };
    expect(validateStoredConfig(providerOnly).shop.iap).toEqual({ enabled: true, provider: 'revenuecat' });
    // a stored "off" is never turned back on by the fill
    const off = structuredClone(DEFAULT_CONFIG) as GameConfig;
    off.shop.iap = { enabled: false, provider: 'revenuecat' };
    expect(topUpsOpen(validateStoredConfig(off))).toBe(false);
  });
});
