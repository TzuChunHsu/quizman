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
    expect(() => resolveConfig({ flags: { customRedeem: true } } as never)).toThrow();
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

  it('a flag added later stays off for releases stored before it, and is on by default for new ones', () => {
    const old = structuredClone(DEFAULT_CONFIG) as unknown as { flags: Record<string, unknown> };
    delete old.flags.officialMail;
    expect(() => validateConfig(old)).toThrow(/officialMail/);
    expect(validateStoredConfig(old).flags.officialMail).toBe(false);
    expect(resolveConfig(undefined).flags.officialMail).toBe(true);
    expect(resolveConfig({ flags: { officialMail: false } }).flags.officialMail).toBe(false);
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
