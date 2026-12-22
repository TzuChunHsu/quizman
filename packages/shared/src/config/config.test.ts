import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './schema';
import { ConfigValidationError, configHash, flattenKeys, publicConfig, resolveConfig, validateConfig } from './resolve';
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

  it('rejects incomplete snapshots', () => {
    for (const group of ['copy', 'auth', 'credits', 'survival', 'cosmetics']) {
      const stored = structuredClone(DEFAULT_CONFIG);
      Reflect.deleteProperty(stored, group);
      expect(() => validateConfig(stored)).toThrow(ConfigValidationError);
    }
  });
  it('validates the category survival timers', () => {
    expect(DEFAULT_CONFIG.survival.turnSecondsOptions).toEqual([10, 15, 20, 30]);
    expect(DEFAULT_CONFIG.survival.defaultTurnSeconds).toBe(15);
    expect(() =>
      resolveConfig({ survival: { defaultTurnSeconds: 20, turnSecondsOptions: [10, 15] } } as never),
    ).toThrow();
  });

  it('requires explicit flags in snapshots and applies defaults to overrides', () => {
    const old = structuredClone(DEFAULT_CONFIG) as unknown as { flags: Record<string, unknown> };
    delete old.flags.officialMail;
    expect(() => validateConfig(old)).toThrow(/officialMail/);
    expect(resolveConfig(undefined).flags.officialMail).toBe(true);
    expect(resolveConfig({ flags: { officialMail: false } }).flags.officialMail).toBe(false);
  });

  it('requires a visible auth provider', () => {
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

  it('validates the configured IAP provider', () => {
    expect(DEFAULT_CONFIG.shop.iap.provider).toBe('revenuecat');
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

  it('ADR 0038: AI questions stay out of play unless the Owner turns flags.aiQuestionsLive on', () => {
    expect(DEFAULT_CONFIG.flags.aiQuestionsLive).toBe(false);
    const bad = structuredClone(DEFAULT_CONFIG) as any;
    bad.flags.aiQuestionsLive = 'yes';
    expect(() => validateConfig(bad)).toThrow(ConfigValidationError);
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
    expect(p.storeProducts.products.map((x: any) => x.kind)).toEqual([
      'STARTER',
      'CLUB_PASS',
      ...Array(4).fill('BUNDLE'),
      ...Array(7).fill('GEM_PACK'),
    ]);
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
});
