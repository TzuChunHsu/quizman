import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './schema';
import {
  ConfigValidationError,
  configHash,
  flattenKeys,
  publicConfig,
  resolveConfig,
  validateConfig,
  validateStoredConfig,
} from './resolve';
import { CONFIG_REGISTRY, groupFor } from './registry';
import { dayKey, inWindow, isQueueOpen } from '../time';
import { signRequest, signToken, verifySignedRequest, verifyToken } from '../crypto';

describe('config contract (T01-12)', () => {
  it('default seed validates', () => {
    expect(() => validateConfig(DEFAULT_CONFIG)).not.toThrow();
  });

  it('uses one Traditional Chinese gameplay pool for every storefront', () => {
    expect(DEFAULT_CONFIG.global.locales).toEqual(['zh-TW']);
    expect(DEFAULT_CONFIG.global.regions).toEqual(['TW']);
    expect(() => resolveConfig({ global: { locales: ['zh-HK'] } } as never)).toThrow();
    expect(() => resolveConfig({ global: { regions: ['TW', 'HK'] } } as never)).toThrow();
  });

  it('changing one timing value yields a new valid snapshot with a different hash', async () => {
    const a = resolveConfig(undefined);
    const b = resolveConfig({ classic: { idleTimeoutMs: 300_000 } });
    expect(b.classic.idleTimeoutMs).toBe(300_000);
    expect(await configHash(a)).not.toBe(await configHash(b));
  });

  it('rejects unknown keys, out-of-range values and illegal combinations', () => {
    expect(() => resolveConfig({ classic: { bogus: 1 } } as never)).toThrow(ConfigValidationError);
    expect(() => resolveConfig({ classic: { initialLives: 9 } })).toThrow(/initialLives/);
    expect(() => resolveConfig({ classic: { initialLives: 4, lifeCap: 3 } })).toThrow(/lifeCap/);
    expect(() => resolveConfig({ ranked: { difficultyWeights: { EASY: 50, NORMAL: 45, HARD: 15 } } })).toThrow(
      /sum to 100/,
    );
    expect(() => resolveConfig({ credits: { entryCost: { RANKED: 1 } } } as never)).toThrow();
    expect(() => resolveConfig({ pvp: { mc: { speedThresholdsMs: [7000, 3000] } } } as never)).toThrow(/ascend/);
    expect(() => resolveConfig({ flags: { customRedeem: 'yes' } } as never)).toThrow();
    expect(resolveConfig({}).flags.customRedeem).toBe(false);
    expect(() => resolveConfig({ room: { maxPlayers: 13 } })).toThrow();
  });

  it('feedback copy is short plain text, published with the config and exposed to the app', () => {
    const c = resolveConfig({ copy: { deckVersion: '2026-12-12.1', feedback: { correct: ['好樣的'] } } } as never);
    expect(c.copy.feedback.correct).toEqual(['好樣的']);
    expect(c.copy.feedback.wrong.length).toBeGreaterThan(0); // untouched categories keep the defaults
    expect(publicConfig(c, 'v').copy.deckVersion).toBe('2026-12-12.1');
    expect(() => resolveConfig({ copy: { feedback: { correct: [] } } } as never)).toThrow();
    expect(() => resolveConfig({ copy: { feedback: { correct: ['看這裡 https://x.example'] } } } as never)).toThrow();
    expect(() => resolveConfig({ copy: { feedback: { correct: ['<b>贏</b>'] } } } as never)).toThrow();
    expect(() => resolveConfig({ copy: { feedback: { correct: ['一'.repeat(25)] } } } as never)).toThrow();
    expect(() => resolveConfig({ copy: { feedback: { taunt: ['x'] } } } as never)).toThrow();
  });

  it('a release stored before the copy group existed still loads, but a missing rule group does not', () => {
    const { copy: _copy, ...old } = structuredClone(DEFAULT_CONFIG);
    expect(() => validateConfig(old)).toThrow(/copy/);
    expect(validateStoredConfig(old).copy).toEqual(DEFAULT_CONFIG.copy);
    const { credits: _credits, ...noCredits } = structuredClone(DEFAULT_CONFIG);
    expect(() => validateStoredConfig(noCredits)).toThrow(/credits/);
  });

  it('Category Survival: a release stored before the survival group loads with defaults and the mode off', () => {
    const old = structuredClone(DEFAULT_CONFIG) as unknown as { survival?: unknown; flags: Record<string, unknown> };
    delete old.survival;
    delete old.flags.categorySurvival;
    const c = validateStoredConfig(old);
    expect(c.survival).toEqual(DEFAULT_CONFIG.survival);
    expect(c.flags.categorySurvival).toBe(false);
    expect(DEFAULT_CONFIG.survival.turnSecondsOptions).toEqual([10, 15, 20, 30]);
    expect(DEFAULT_CONFIG.survival.defaultTurnSeconds).toBe(15);
    expect(() =>
      resolveConfig({ survival: { defaultTurnSeconds: 20, turnSecondsOptions: [10, 15] } } as never),
    ).toThrow();
  });

  it('a flag added later stays off for releases stored before it, and is on by default for new ones', () => {
    const old = structuredClone(DEFAULT_CONFIG) as unknown as { flags: Record<string, unknown> };
    delete old.flags.officialMail;
    expect(() => validateConfig(old)).toThrow(/officialMail/);
    expect(validateStoredConfig(old).flags.officialMail).toBe(false);
    expect(resolveConfig(undefined).flags.officialMail).toBe(true);
    expect(resolveConfig({ flags: { officialMail: false } }).flags.officialMail).toBe(false);
  });

  it('auth display group: old releases fill the defaults, flags added later stay off, and all buttons hidden is refused', () => {
    const old = structuredClone(DEFAULT_CONFIG) as unknown as { auth?: unknown; flags: Record<string, unknown> };
    delete old.auth;
    for (const f of ['accountCenter', 'missions', 'achievementRewards', 'opponentCosmetics']) delete old.flags[f];
    delete (old as Record<string, unknown>).missions;
    const c = validateStoredConfig(old);
    expect(c.auth).toEqual(DEFAULT_CONFIG.auth);
    expect(c.flags.accountCenter).toBe(false);
    expect(c.flags.missions).toBe(false);
    expect(c.flags.achievementRewards).toBe(false);
    expect(c.flags.opponentCosmetics).toBe(false);
    expect(DEFAULT_CONFIG.flags.accountCenter).toBe(false);
    expect(publicConfig(DEFAULT_CONFIG, 'v').auth).toEqual(DEFAULT_CONFIG.auth);
    expect(() =>
      resolveConfig({ auth: { providers: { apple: false, google: false, facebook: false, guest: false } } } as never),
    ).toThrow();
    expect(() => resolveConfig({ auth: { linkReminder: { minHoursBetween: 721 } } } as never)).toThrow();
    expect(resolveConfig({ auth: { providers: { facebook: false } } } as never).auth.providers).toEqual({
      apple: true,
      google: true,
      facebook: false,
      guest: true,
    });
  });

  it('2026Q4: a release stored before the rework keeps the old revive, 靈感 and store behaviour', () => {
    const old = structuredClone(DEFAULT_CONFIG) as any;
    delete old.classic.revive.livesByUse;
    delete old.classic.revive.keepStreak;
    delete old.classic.revive.ad;
    delete old.credits.levelUpGrant;
    delete old.rewards.weeklySupply;
    delete old.rewards.dailyPlays;
    delete old.rewards.streakBreaker;
    delete old.shop.ads;
    delete old.shop.clubPass;
    delete old.shop.products;
    delete old.shop.recommendedProductIds;
    for (const f of ['rewardedAds', 'clubPass', 'starterPack', 'weeklySupply', 'dailyPlays']) delete old.flags[f];
    const c = validateStoredConfig(old);
    expect(c.classic.revive.keepStreak).toBe(false);
    expect(c.classic.revive.ad.enabled).toBe(false);
    expect(c.classic.revive.livesByUse).toEqual([c.classic.revive.restoredLives, c.classic.revive.restoredLives]);
    expect(c.credits.levelUpGrant).toBe(0);
    expect(c.rewards.streakBreaker.coins).toBe(0);
    expect(c.shop.ads.provider).toBe('none');
    expect(c.shop.products).toEqual([]);
    expect(c.flags).toMatchObject({
      rewardedAds: false,
      clubPass: false,
      starterPack: false,
      weeklySupply: false,
      dailyPlays: false,
    });
    // the stored object itself is never changed
    expect(old.shop.ads).toBeUndefined();
  });

  it('ADR 0030: shop.iap.provider defaults to revenuecat, old releases read revenuecat, unknown values are refused', () => {
    expect(DEFAULT_CONFIG.shop.iap.provider).toBe('revenuecat');
    const old = structuredClone(DEFAULT_CONFIG) as any;
    delete old.shop.iap;
    expect(validateStoredConfig(old).shop.iap.provider).toBe('revenuecat');
    expect(old.shop.iap).toBeUndefined();
    for (const provider of ['disabled', 'stripe', '', 'NATIVE']) {
      const bad = structuredClone(DEFAULT_CONFIG) as any;
      bad.shop.iap.provider = provider;
      expect(() => validateConfig(bad)).toThrow(ConfigValidationError);
    }
    const native = structuredClone(DEFAULT_CONFIG) as any;
    native.shop.iap.provider = 'native';
    // the schema accepts it; the API refuses to publish it while the native path is not built (iap-provider.ts)
    expect(validateConfig(native).shop.iap.provider).toBe('native');
  });

  it('2026Q4 defaults: 靈感 v2, revive 30/+2 then 60/full, rewarded ads only with no provider wired', () => {
    const c = resolveConfig(undefined);
    expect(c.credits).toMatchObject({
      initial: 20,
      freeCap: 10,
      regenIntervalMs: 1_800_000,
      reserveCap: 50,
      levelUpGrant: 3,
    });
    expect(c.classic.revive).toMatchObject({
      prices: [30, 60],
      livesByUse: [2, 3],
      keepStreak: true,
      ad: { enabled: true, restoredLives: 1 },
    });
    expect(c.shop.ads.provider).toBe('none');
    const p = publicConfig(c, 'v') as any;
    expect(p.ads.enabled).toBe(false);
    expect(p.resources.displayNames).toEqual({ play_credit: '靈感', coins: '柯基幣', gems: '汪鑽' });
    expect(p.storeProducts.products.map((x: any) => x.kind)).toEqual(['STARTER', 'CLUB_PASS']);
  });

  it('2026Q4 rebrand: old default resource names from a stored release are shown with the new names', () => {
    const c = resolveConfig({
      resources: {
        displayNames: { play_credit: '愛的小手', coins: '好寶寶貼紙', gems: '滿分考卷' },
        iconIds: { play_credit: 'hand-high-five', coins: 'sticker-star', gems: 'exam-100' },
      },
    } as never);
    const p = publicConfig(c, 'v') as any;
    expect(p.resources.displayNames).toEqual({ play_credit: '靈感', coins: '柯基幣', gems: '汪鑽' });
    expect(p.resources.iconIds).toEqual({ play_credit: 'spark', coins: 'corgi-coin', gems: 'woof-gem' });
  });

  it('retired §19.7 keys are refused, not ignored', () => {
    expect(() => validateConfig({ ...DEFAULT_CONFIG, arcade_animation: true })).toThrow(/retired/);
  });

  it('override layers are whitelisted', () => {
    expect(() => resolveConfig(undefined, [{ scope: 'region:TW', patch: { flags: { ranked: false } } }])).not.toThrow();
    expect(() => resolveConfig(undefined, [{ scope: 'region:TW', patch: { credits: { freeCap: 9 } } }])).toThrow(
      /not overridable/,
    );
  });

  it('public DTO exposes no private weights', () => {
    const p = JSON.stringify(publicConfig(DEFAULT_CONFIG, 'v1'));
    expect(p).not.toContain('categoryWeights');
    expect(p).not.toContain('exchangeOffers');
  });

  it('every leaf key belongs to a registry group', () => {
    for (const k of flattenKeys(DEFAULT_CONFIG).filter((x) => x !== 'schemaVersion'))
      expect(groupFor(k), k).toBeDefined();
    expect(new Set(CONFIG_REGISTRY.map((g) => g.group)).size).toBe(CONFIG_REGISTRY.length);
  });
});

describe('time', () => {
  it('Taipei day boundary', () => {
    expect(dayKey(Date.UTC(2027, 0, 1, 15, 59))).toBe('2027-01-01');
    expect(dayKey(Date.UTC(2027, 0, 1, 16, 0))).toBe('2027-01-02');
  });
  it('text ranked window 20:00–23:00 Taipei, [start, end)', () => {
    const w = { start: '20:00', end: '23:00' };
    expect(inWindow(Date.UTC(2027, 0, 1, 11, 59), w)).toBe(false);
    expect(inWindow(Date.UTC(2027, 0, 1, 12, 0), w)).toBe(true);
    expect(inWindow(Date.UTC(2027, 0, 1, 14, 59), w)).toBe(true);
    expect(inWindow(Date.UTC(2027, 0, 1, 15, 0), w)).toBe(false);
    expect(isQueueOpen(0, { alwaysOpen: true, windows: [] })).toBe(true);
    expect(inWindow(Date.UTC(2027, 0, 1, 16, 30), { start: '23:30', end: '01:00' })).toBe(true);
  });
});

describe('crypto', () => {
  it('signed requests verify and reject tampering/replay', async () => {
    const now = Date.now();
    const sig = await signRequest('s3cret', 'POST', '/v1/internal/releases', '{"a":1}', now);
    expect(await verifySignedRequest('s3cret', 'POST', '/v1/internal/releases', '{"a":1}', now, sig, now)).toBe(true);
    expect(await verifySignedRequest('s3cret', 'POST', '/v1/internal/releases', '{"a":2}', now, sig, now)).toBe(false);
    expect(
      await verifySignedRequest('s3cret', 'POST', '/v1/internal/releases', '{"a":1}', now, sig, now + 600_000),
    ).toBe(false);
  });
  it('tokens expire', async () => {
    const t = await signToken('k', { sub: 'u', exp: 1000 });
    expect(await verifyToken('k', t, 999)).toMatchObject({ sub: 'u' });
    expect(await verifyToken('k', t, 1001)).toBeNull();
    expect(await verifyToken('other', t, 999)).toBeNull();
  });
});

describe('cosmetics config (ASSET-02)', () => {
  const withCosmetics = (patch: Record<string, unknown>) => ({
    ...DEFAULT_CONFIG,
    cosmetics: { ...DEFAULT_CONFIG.cosmetics, ...patch },
  });

  it('defaults to the flag off, the cosmetic CDN and the registry budgets', () => {
    expect(DEFAULT_CONFIG.flags.cosmeticAssets).toBe(false);
    expect(DEFAULT_CONFIG.cosmetics.cdnBaseUrl).toBe('https://quizman-cdn.codegi.org');
    expect(DEFAULT_CONFIG.cosmetics.budgets.avatar?.icon).toEqual({ targetBytes: 8_000, warnBytes: 12_000 });
    expect(publicConfig(DEFAULT_CONFIG, 'v').cosmetics.prefetchNextPage).toBe(false);
  });

  it('rejects target above warning, warning above the hard limit, unknown types and variants', () => {
    expect(() =>
      validateConfig(withCosmetics({ budgets: { avatar: { icon: { targetBytes: 13_000, warnBytes: 12_000 } } } })),
    ).toThrow(ConfigValidationError);
    expect(() =>
      validateConfig(withCosmetics({ budgets: { avatar: { icon: { targetBytes: 8_000, warnBytes: 30_001 } } } })),
    ).toThrow(ConfigValidationError);
    expect(() =>
      validateConfig(withCosmetics({ budgets: { dragon: { icon: { targetBytes: 1, warnBytes: 2 } } } })),
    ).toThrow(ConfigValidationError);
    expect(() =>
      validateConfig(withCosmetics({ budgets: { avatar: { huge: { targetBytes: 1, warnBytes: 2 } } } })),
    ).toThrow(ConfigValidationError);
  });

  it('keeps registry defaults for entries the override leaves out', () => {
    const c = resolveConfig({
      cosmetics: { budgets: { avatar: { icon: { targetBytes: 9_000, warnBytes: 11_000 } } } },
    });
    expect(c.cosmetics.budgets.avatar?.icon).toEqual({ targetBytes: 9_000, warnBytes: 11_000 });
    expect(c.cosmetics.budgets.avatar?.full).toEqual(DEFAULT_CONFIG.cosmetics.budgets.avatar?.full);
  });

  it('accepts only the allowlisted https CDN', () => {
    for (const bad of ['http://quizman-cdn.codegi.org', 'https://evil.example', 'https://quizman-cdn.codegi.org/x'])
      expect(() => validateConfig(withCosmetics({ cdnBaseUrl: bad })), bad).toThrow(ConfigValidationError);
  });

  it('a release stored before the cosmetics group reads it with the flag off', () => {
    const stored: Record<string, unknown> = structuredClone(DEFAULT_CONFIG);
    delete stored.cosmetics;
    delete (stored.flags as Record<string, unknown>).cosmeticAssets;
    const c = validateStoredConfig(stored);
    expect(c.flags.cosmeticAssets).toBe(false);
    expect(c.cosmetics).toEqual(DEFAULT_CONFIG.cosmetics);
  });
});
