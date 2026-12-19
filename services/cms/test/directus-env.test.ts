import { describe, expect, it } from 'vitest';
import { directusEnv, missingSettings, normalizePem, type CmsEnv } from '../src/directus-env';

const long = (c: string) => c.repeat(40);
const CA = `-----BEGIN CERTIFICATE-----\n${'QUJD'.repeat(16)}\n-----END CERTIFICATE-----\n`;
const base: CmsEnv = {
  PUBLIC_URL: 'https://quizman-cms.example.workers.dev',
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  CMS_BUCKET: 'quizman-cms-media',
  KA_API_URL: 'https://quizman-api.example.workers.dev',
  CMS_DB_HOST: 'aws-0-ap-northeast-1.pooler.supabase.com',
  CMS_DB_NAME: 'postgres',
  CMS_DB_USER: 'quizman_directus.abcdefghijklmnopqrst',
  DIRECTUS_KEY: long('k'),
  DIRECTUS_SECRET: long('s'),
  CMS_DB_PASSWORD: 'db-password',
  CMS_R2_ACCESS_KEY_ID: 'r2-key',
  CMS_R2_SECRET_ACCESS_KEY: 'r2-secret',
  KA_PUBLISH_SIGNING_SECRET: long('p'),
  DIRECTUS_LICENSE_KEY: 'licence-key',
  CMS_DB_SSL_CA: CA,
};

describe('Directus container environment', () => {
  it('maps Worker settings to Directus variables, with files and extensions in R2', () => {
    const e = directusEnv(base);
    expect(e).toMatchObject({
      DB_CLIENT: 'pg',
      DB_HOST: base.CMS_DB_HOST,
      DB_PORT: '5432',
      STORAGE_LOCATIONS: 'r2',
      STORAGE_R2_ENDPOINT: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
      EXTENSIONS_LOCATION: 'r2',
      KA_PUBLISH_REQUIRED_APPROVALS: '1',
      DB_SSL__CA: CA,
      DB_SSL__REJECT_UNAUTHORIZED: 'true',
      LICENSE_KEY: 'licence-key',
    });
    expect(e).not.toHaveProperty('ADMIN_PASSWORD');
  });

  it('keeps every piece of CMS state outside the container, so sleep, restart and a new image lose nothing', () => {
    const e = directusEnv(base);
    // data in Postgres, files and the hook in R2; nothing on the container disk
    expect(e.DB_CLIENT).toBe('pg');
    expect(e).not.toHaveProperty('DB_FILENAME');
    expect(e.STORAGE_LOCATIONS?.split(',')).toEqual(['r2']);
    expect(e.STORAGE_R2_DRIVER).toBe('s3');
    expect(e.EXTENSIONS_LOCATION).toBe('r2');
    expect(e).not.toHaveProperty('STORAGE_LOCAL_ROOT');
    expect(e).not.toHaveProperty('CACHE_STORE');
    // the first administrator only on request, and the access repair stays at its safe default
    expect(e).not.toHaveProperty('ADMIN_EMAIL');
    expect(e.KA_ACCESS_REPAIR).toBe('invariants');
    expect(directusEnv({ ...base, KA_ACCESS_REPAIR: 'everything' }).KA_ACCESS_REPAIR).toBe('invariants');
    expect(directusEnv({ ...base, KA_ACCESS_REPAIR: 'all' }).KA_ACCESS_REPAIR).toBe('all');
  });

  it('always verifies the database certificate, and does not start without a usable CA', () => {
    expect(directusEnv(base).DB_SSL__REJECT_UNAUTHORIZED).toBe('true');
    expect(missingSettings({ ...base, CMS_DB_SSL_CA: undefined })).toEqual(['CMS_DB_SSL_CA']);
    expect(() => directusEnv({ ...base, CMS_DB_SSL_CA: '' })).toThrow(/CMS_DB_SSL_CA/);
    expect(missingSettings({ ...base, CMS_DB_SSL_CA: '-----BEGIN CERTIFICATE-----' })[0]).toMatch(
      /^CMS_DB_SSL_CA \(no PEM certificate/,
    );
    expect(missingSettings({ ...base, CMS_DB_SSL_CA: 'sb_secret_not_a_certificate' })[0]).toMatch(/^CMS_DB_SSL_CA \(/);
  });

  it('passes only the listed settings, never other Worker secrets', () => {
    const e = directusEnv({ ...base, TICKET_SECRET: 'x' } as CmsEnv);
    expect(Object.values(e)).not.toContain('x');
  });

  it('names what is missing or too short instead of starting', () => {
    expect(missingSettings({ ...base, CMS_DB_PASSWORD: '', DIRECTUS_SECRET: 'short' })).toEqual([
      'CMS_DB_PASSWORD',
      'DIRECTUS_SECRET (at least 32 characters)',
    ]);
    expect(() => directusEnv({ ...base, KA_API_URL: '' })).toThrow(/KA_API_URL/);
  });

  it('never starts Directus without its licence key, which the schema and roles need', () => {
    expect(missingSettings({ ...base, DIRECTUS_LICENSE_KEY: undefined })).toEqual(['DIRECTUS_LICENSE_KEY']);
    expect(() => directusEnv({ ...base, DIRECTUS_LICENSE_KEY: '' })).toThrow(/DIRECTUS_LICENSE_KEY/);
  });
});

describe('database CA as pasted into the secret', () => {
  const body = 'MIIDtTCCAp2gAwIBAgIUQ1'.padEnd(150, 'Ab0+/');
  const lines = body.match(/.{1,64}/g) ?? [];
  const pem = `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;

  it('keeps a proper multi-line PEM as it is', () => {
    expect(normalizePem(pem)).toEqual({ pem, certificates: 1, repaired: false });
  });

  it('puts back line breaks that became spaces or a literal backslash-n, with verification still on', () => {
    for (const pasted of [pem.replace(/\n/g, ' '), pem.replace(/\n/g, '\\n'), pem.replace(/\n/g, '\r\n')]) {
      expect(normalizePem(pasted).pem).toBe(pem);
      const e = directusEnv({ ...base, CMS_DB_SSL_CA: pasted });
      expect(e.DB_SSL__CA).toBe(pem);
      expect(e.DB_SSL__REJECT_UNAUTHORIZED).toBe('true');
    }
    expect(normalizePem(pem.replace(/\n/g, ' ')).repaired).toBe(true);
  });

  it('keeps a chain of several certificates, and leaves text with no PEM block for Directus to reject', () => {
    expect(normalizePem(`${pem}${pem}`).certificates).toBe(2);
    expect(normalizePem('not a certificate')).toEqual({ pem: 'not a certificate', certificates: 0, repaired: false });
  });
});

describe('R2 timeouts for the extension read before Directus listens', () => {
  it('fails a silent R2 endpoint in about a minute instead of six', () => {
    const e = directusEnv(base);
    expect(e.STORAGE_R2_SOCKET_TIMEOUT).toBe('20000');
    expect(e.STORAGE_R2_CONNECTION_TIMEOUT).toBe('5000');
  });

  it('keeps a quarter CPU answering while thumbnails are made (no "Under pressure" 503 on the file library)', () => {
    expect(directusEnv(base)).toMatchObject({
      ASSETS_TRANSFORM_MAX_CONCURRENT: '4',
      VIPS_CONCURRENCY: '1',
      PRESSURE_LIMITER_MAX_EVENT_LOOP_UTILIZATION: '1',
      PRESSURE_LIMITER_MAX_EVENT_LOOP_DELAY: '3000',
    });
  });

  it('turns on Directus log retention: activity 90 days, revisions and flow logs 30 days (DBL-08)', () => {
    const e = directusEnv(base);
    expect(e).toMatchObject({
      RETENTION_ENABLED: 'true',
      ACTIVITY_RETENTION: '90d',
      REVISIONS_RETENTION: '30d',
      FLOW_LOGS_RETENTION: '30d',
    });
  });
});
