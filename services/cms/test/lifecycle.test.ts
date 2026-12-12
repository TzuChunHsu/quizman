import { describe, expect, it } from 'vitest';
import { directusEnv } from '../src/directus-env';
import { DEFAULT_IDLE_MINUTES, idleMinutes, stopReport } from '../src/lifecycle';

describe('container lifecycle', () => {
  it('sleeps after 5 idle minutes unless CMS_IDLE_MINUTES says otherwise (1–60)', () => {
    expect(DEFAULT_IDLE_MINUTES).toBe(5);
    expect(idleMinutes(undefined)).toBe(5);
    expect(idleMinutes('')).toBe(5);
    expect(idleMinutes('abc')).toBe(5);
    expect(idleMinutes('2.5')).toBe(5);
    expect(idleMinutes('10')).toBe(10);
    expect(idleMinutes('0')).toBe(1);
    expect(idleMinutes('600')).toBe(60);
  });

  it('logs how long after the last request the container stopped', () => {
    const t0 = Date.parse('2026-12-11T10:00:00Z');
    const r = stopReport(t0, t0 + 60_000, t0 + 60_000 + 330_000, 5, undefined);
    expect(r).toEqual({
      event: 'cms_container_stopped',
      ranSeconds: 390,
      idleSeconds: 330,
      idleMinutes: 5,
      error: null,
    });
    expect(stopReport(t0, null, t0 + 1000, 5, new Error('oom')).error).toBe('Error: oom');
  });
});

describe('Directus memory on a Basic instance', () => {
  it('caps the Node heap below 1 GiB', () => {
    const env = directusEnv({
      PUBLIC_URL: 'https://quizman-cms.example.workers.dev',
      R2_ACCOUNT_ID: 'a'.repeat(32),
      CMS_BUCKET: 'quizman-cms-media',
      KA_API_URL: 'https://quizman-api.example.workers.dev',
      CMS_DB_HOST: 'db.example.supabase.co',
      CMS_DB_NAME: 'postgres',
      CMS_DB_USER: 'postgres',
      DIRECTUS_KEY: 'k'.repeat(48),
      DIRECTUS_SECRET: 's'.repeat(48),
      CMS_DB_PASSWORD: 'p'.repeat(48),
      CMS_R2_ACCESS_KEY_ID: 'r'.repeat(32),
      CMS_R2_SECRET_ACCESS_KEY: 'x'.repeat(64),
      KA_PUBLISH_SIGNING_SECRET: 'h'.repeat(48),
      DIRECTUS_LICENSE_KEY: 'licence-key',
      CMS_DB_SSL_CA: `-----BEGIN CERTIFICATE-----\n${'QUJD'.repeat(16)}\n-----END CERTIFICATE-----\n`,
    });
    expect(env.NODE_OPTIONS).toBe('--max-old-space-size=768');
  });
});
