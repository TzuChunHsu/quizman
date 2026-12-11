import { NODE_HEAP_MB } from './lifecycle';

/**
 * Environment for the Directus container, built from the Worker's vars and secrets. Only the names listed here reach
 * the container, so a secret added to the Worker for another purpose is never exposed to Directus.
 */
export interface CmsEnv {
  // vars (wrangler.toml)
  PUBLIC_URL?: string;
  R2_ACCOUNT_ID?: string;
  CMS_BUCKET?: string;
  KA_API_URL?: string;
  KA_PUBLISH_REQUIRED_APPROVALS?: string;
  /** 'all' also puts back hand edits of the managed CMS permissions (default: only safety-rule breaches). */
  KA_ACCESS_REPAIR?: string;
  CMS_DB_HOST?: string;
  CMS_DB_PORT?: string;
  CMS_DB_NAME?: string;
  CMS_DB_USER?: string;
  // secrets (dashboard)
  DIRECTUS_KEY?: string;
  DIRECTUS_SECRET?: string;
  DIRECTUS_ADMIN_EMAIL?: string;
  DIRECTUS_ADMIN_PASSWORD?: string;
  CMS_DB_PASSWORD?: string;
  CMS_DB_SSL_CA?: string;
  CMS_R2_ACCESS_KEY_ID?: string;
  CMS_R2_SECRET_ACCESS_KEY?: string;
  KA_PUBLISH_SIGNING_SECRET?: string;
  /**
   * Directus 12 licence key (Open Innovation Grant). Without one Directus runs on its Core terms: 25 collections, 3
   * users, and no permission that limits fields or rows, which the QuizMan schema and roles need (DEPENDENCY_REVIEW.md).
   */
  DIRECTUS_LICENSE_KEY?: string;
}
const REQUIRED = [
  'PUBLIC_URL',
  'R2_ACCOUNT_ID',
  'CMS_BUCKET',
  'KA_API_URL',
  'CMS_DB_HOST',
  'CMS_DB_NAME',
  'CMS_DB_USER',
  'DIRECTUS_KEY',
  'DIRECTUS_SECRET',
  'CMS_DB_PASSWORD',
  'CMS_R2_ACCESS_KEY_ID',
  'CMS_R2_SECRET_ACCESS_KEY',
  'KA_PUBLISH_SIGNING_SECRET',
  'DIRECTUS_LICENSE_KEY',
] as const satisfies readonly (keyof CmsEnv)[];

export function missingSettings(env: CmsEnv): string[] {
  const missing: string[] = REQUIRED.filter((k) => !env[k]);
  for (const k of ['DIRECTUS_KEY', 'DIRECTUS_SECRET', 'KA_PUBLISH_SIGNING_SECRET'] as const)
    if (env[k] && env[k].length < 32) missing.push(`${k} (at least 32 characters)`);
  return missing;
}

export function directusEnv(env: CmsEnv): Record<string, string> {
  const missing = missingSettings(env);
  if (missing.length) throw new Error(`CMS settings missing: ${missing.join(', ')}`);
  const e = env as Required<CmsEnv>;
  const out: Record<string, string> = {
    HOST: '0.0.0.0',
    PORT: '8055',
    // stay under the Basic instance's 1 GiB (lifecycle.ts), so a memory problem shows as a Node error in the logs
    NODE_OPTIONS: `--max-old-space-size=${NODE_HEAP_MB}`,
    PUBLIC_URL: e.PUBLIC_URL,
    KEY: e.DIRECTUS_KEY,
    SECRET: e.DIRECTUS_SECRET,
    // read on every start; with the key in the environment nobody can swap the licence from the Directus settings page
    LICENSE_KEY: e.DIRECTUS_LICENSE_KEY,
    TELEMETRY: 'false',
    WEBSOCKETS_ENABLED: 'false',
    IP_TRUST_PROXY: 'true',
    LOG_STYLE: 'raw',
    // own database (a separate Supabase project, or a separate schema and role with no game grants)
    DB_CLIENT: 'pg',
    DB_HOST: e.CMS_DB_HOST,
    DB_PORT: env.CMS_DB_PORT || '5432',
    DB_DATABASE: e.CMS_DB_NAME,
    DB_USER: e.CMS_DB_USER,
    DB_PASSWORD: e.CMS_DB_PASSWORD,
    // files and the ka-publish extension live in a private R2 bucket: the container's disk does not survive a restart
    STORAGE_LOCATIONS: 'r2',
    STORAGE_R2_DRIVER: 's3',
    STORAGE_R2_KEY: e.CMS_R2_ACCESS_KEY_ID,
    STORAGE_R2_SECRET: e.CMS_R2_SECRET_ACCESS_KEY,
    STORAGE_R2_BUCKET: e.CMS_BUCKET,
    STORAGE_R2_REGION: 'auto',
    STORAGE_R2_ENDPOINT: `https://${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    STORAGE_R2_FORCE_PATH_STYLE: 'true',
    EXTENSIONS_LOCATION: 'r2',
    EXTENSIONS_PATH: 'extensions',
    // publish target: the game API's signed /internal routes, never the game database
    KA_API_URL: e.KA_API_URL,
    KA_PUBLISH_SIGNING_SECRET: e.KA_PUBLISH_SIGNING_SECRET,
    KA_PUBLISH_REQUIRED_APPROVALS: env.KA_PUBLISH_REQUIRED_APPROVALS || '1',
    KA_ACCESS_REPAIR: env.KA_ACCESS_REPAIR === 'all' ? 'all' : 'invariants',
  };
  // TLS to Postgres: verified against the Supabase CA when the Owner pastes it, otherwise encrypted but unverified.
  if (env.CMS_DB_SSL_CA) {
    out.DB_SSL__CA = env.CMS_DB_SSL_CA;
    out.DB_SSL__REJECT_UNAUTHORIZED = 'true';
  } else {
    out.DB_SSL__REJECT_UNAUTHORIZED = 'false';
  }
  // Only read by Directus's first start on an empty database, which creates the first administrator. Directus never
  // resets an existing administrator's password from these, so a restart, a wake from sleep or a new image is safe.
  if (env.DIRECTUS_ADMIN_EMAIL && env.DIRECTUS_ADMIN_PASSWORD) {
    out.ADMIN_EMAIL = env.DIRECTUS_ADMIN_EMAIL;
    out.ADMIN_PASSWORD = env.DIRECTUS_ADMIN_PASSWORD;
  }
  return out;
}
