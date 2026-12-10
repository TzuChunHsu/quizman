/** Pure (no-DB) checks: nickname rules, room settings, webhook auth, production environment guards. */
import { DEFAULT_CONFIG, ApiError } from '@ka/shared';
import { describe, expect, it } from 'vitest';
import { ConfigError, depsFromEnv } from '../src/env';
import { verifyWebhookAuth } from '../src/services/iap';
import { validateRoomSettings } from '../src/services/matches';
import { validateNickname } from '../src/services/profiles';

const base = {
  DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x',
  JWT_ISSUER: 'iss',
  PUBLISH_SIGNING_SECRET: 'a',
  SERVICE_SIGNING_SECRET: 'b',
  TICKET_SECRET: 'c',
  REVENUECAT_WEBHOOK_AUTH: 'd',
};

describe('nickname', () => {
  it('normalises and enforces length / reserved words / control chars', () => {
    expect(validateNickname(DEFAULT_CONFIG, '  小明  ')).toBe('小明');
    expect(validateNickname(DEFAULT_CONFIG, 'ＡＢＣ')).toBe('ABC');
    expect(() => validateNickname(DEFAULT_CONFIG, 'a')).toThrow(ApiError);
    expect(() => validateNickname(DEFAULT_CONFIG, '官方小編')).toThrow(/reserved/);
    expect(() => validateNickname(DEFAULT_CONFIG, 'Ad_min')).toThrow(/reserved/);
    expect(() => validateNickname(DEFAULT_CONFIG, 'ab‮cd')).toThrow(/invalid/);
    expect(() => validateNickname(DEFAULT_CONFIG, '一'.repeat(17))).toThrow(/2–16/);
  });
});

describe('room settings (config.room)', () => {
  const ok = {
    answerMode: 'MULTIPLE_CHOICE' as const,
    topicIds: ['00000000-0000-4000-8000-000000000001'],
    difficulty: 'MIXED' as const,
    questionCount: 10 as const,
    timeLimitMs: 15_000,
    maxPlayers: 4,
  };
  it('accepts allowed values and applies defaults', () => {
    expect(validateRoomSettings(DEFAULT_CONFIG, ok)).toMatchObject({
      comboClimax: true,
      speedEnabled: true,
      pressureTrial: false,
    });
  });
  it('rejects disallowed time, players and pressure', () => {
    expect(() => validateRoomSettings(DEFAULT_CONFIG, { ...ok, timeLimitMs: 25_000 })).toThrow(ApiError);
    expect(() => validateRoomSettings(DEFAULT_CONFIG, { ...ok, maxPlayers: 13 })).toThrow(ApiError);
    expect(() => validateRoomSettings(DEFAULT_CONFIG, { ...ok, pressureTrial: true })).toThrow(/pressure/);
  });
});

describe('webhook auth', () => {
  it('constant-time compares the shared header', async () => {
    expect(await verifyWebhookAuth('Bearer x', 'Bearer x')).toBe(true);
    expect(await verifyWebhookAuth('Bearer y', 'Bearer x')).toBe(false);
    expect(await verifyWebhookAuth(undefined, 'Bearer x')).toBe(false);
  });
});

describe('environment guards', () => {
  it('production refuses HS256 test auth, short secrets and sandbox store events', () => {
    expect(() => depsFromEnv({ ...base, ENVIRONMENT: 'production', SUPABASE_JWT_SECRET: 's' })).toThrow(ConfigError);
    expect(() =>
      depsFromEnv({ ...base, ENVIRONMENT: 'production', SUPABASE_JWKS_URL: 'https://x/.well-known/jwks.json' }),
    ).toThrow(/too short/);
    const long = 'x'.repeat(40);
    expect(() =>
      depsFromEnv({
        ...base,
        ENVIRONMENT: 'production',
        SUPABASE_JWKS_URL: 'https://x/jwks',
        PUBLISH_SIGNING_SECRET: long,
        SERVICE_SIGNING_SECRET: long,
        TICKET_SECRET: long,
        REVENUECAT_WEBHOOK_AUTH: long,
      }),
    ).toThrow(/PRODUCTION store/);
  });
  it('development forces nothing unsafe into staging/production pool gates', () => {
    const d = depsFromEnv({ ...base, ENVIRONMENT: 'development', SUPABASE_JWT_SECRET: 's', POOL_GATE: 'warn' });
    expect(d.poolGate).toBe('warn');
    const long = 'x'.repeat(40);
    const s = depsFromEnv({
      ...base,
      ENVIRONMENT: 'staging',
      SUPABASE_JWKS_URL: 'https://x/jwks',
      POOL_GATE: 'warn',
      PUBLISH_SIGNING_SECRET: long,
      SERVICE_SIGNING_SECRET: long,
      TICKET_SECRET: long,
      REVENUECAT_WEBHOOK_AUTH: long,
    });
    expect(s.poolGate).toBe('enforce');
    void d.sql.end();
    void s.sql.end();
  });
});
