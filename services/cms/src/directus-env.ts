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
  'CMS_DB_SSL_CA',
  'CMS_R2_ACCESS_KEY_ID',
  'CMS_R2_SECRET_ACCESS_KEY',
  'KA_PUBLISH_SIGNING_SECRET',
  'DIRECTUS_LICENSE_KEY',
] as const satisfies readonly (keyof CmsEnv)[];

export function missingSettings(env: CmsEnv): string[] {
  const missing: string[] = REQUIRED.filter((k) => !env[k]);
  for (const k of ['DIRECTUS_KEY', 'DIRECTUS_SECRET', 'KA_PUBLISH_SIGNING_SECRET'] as const)
    if (env[k] && env[k].length < 32) missing.push(`${k} (at least 32 characters)`);
  if (env.CMS_DB_SSL_CA && normalizePem(env.CMS_DB_SSL_CA).certificates === 0)
    missing.push(
      'CMS_DB_SSL_CA (no PEM certificate: paste the Supabase CA, from -----BEGIN CERTIFICATE----- to the END line)',
    );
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
    // the readiness check calls /server/ping every few seconds while booting and every 30 s after; not worth a log line
    LOG_HTTP_IGNORE_PATHS: '/server/ping',
    // the CMS is only reached over https (Access in front); Directus defaults these cookies to not Secure
    SESSION_COOKIE_SECURE: 'true',
    SESSION_COOKIE_SAME_SITE: 'lax',
    REFRESH_TOKEN_COOKIE_SECURE: 'true',
    REFRESH_TOKEN_COOKIE_SAME_SITE: 'lax',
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
    // Directus reads its extensions from R2 before it listens on 8055. With the driver's defaults (120 s per idle socket,
    // three tries) an R2 that accepts the connection but never answers kept the container "running" for 6 minutes with
    // no HTTP server (reproduced on the 12.7.0 image). 20 s still covers a slow upload or download, and a dead endpoint
    // now fails in about a minute with "Failed to sync extensions" in the container log.
    STORAGE_R2_CONNECTION_TIMEOUT: '5000',
    STORAGE_R2_SOCKET_TIMEOUT: '20000',
    EXTENSIONS_LOCATION: 'r2',
    EXTENSIONS_PATH: 'extensions',
    // publish target: the game API's signed /internal routes, never the game database
    KA_API_URL: e.KA_API_URL,
    KA_PUBLISH_SIGNING_SECRET: e.KA_PUBLISH_SIGNING_SECRET,
    KA_PUBLISH_REQUIRED_APPROVALS: env.KA_PUBLISH_REQUIRED_APPROVALS || '1',
    KA_ACCESS_REPAIR: env.KA_ACCESS_REPAIR === 'all' ? 'all' : 'invariants',
    // DBL-08 (docs/DATA_RETENTION_POLICY.md): Directus's own log retention, off by default. Official Configuration ›
    // Logging › Log Retention (read 2026-12-12): activity 90 d, revisions 30 d, flow logs 30 d, daily at midnight in
    // batches of 500. Only Directus system logs; no QuizMan content or game data is touched.
    // 1/4 vCPU (instance_type basic). Opening the file library makes a thumbnail per picture (sharp/libvips), and
    // Directus's defaults allow 25 at once with libvips using every core the host reports: the event loop stalled and
    // Directus's pressure limiter refused every request with 503 "Service api is unavailable. Under pressure"
    // (2026-12-19, 30 new pictures). Thumbnails now queue a few at a time on one libvips thread (a thumbnail past the
    // limit fails alone with "Server too busy" and loads on the next view; made thumbnails are kept in R2 for 30 days),
    // and the limiter only steps in when the event loop is stalled for 3 s, not at the 0.99 busy mark a quarter
    // CPU reaches during any real work.
    ASSETS_TRANSFORM_MAX_CONCURRENT: '4',
    VIPS_CONCURRENCY: '1',
    PRESSURE_LIMITER_MAX_EVENT_LOOP_UTILIZATION: '1',
    PRESSURE_LIMITER_MAX_EVENT_LOOP_DELAY: '3000',
    PRESSURE_LIMITER_RETRY_AFTER: '3',
    RETENTION_ENABLED: 'true',
    ACTIVITY_RETENTION: '90d',
    REVISIONS_RETENTION: '30d',
    FLOW_LOGS_RETENTION: '30d',
  };
  // TLS to Postgres, always verified against the Supabase CA (certificate chain and host name). There is no unverified
  // fallback: without a usable CA the Worker does not start the container (missingSettings). Directus reads
  // DB_SSL__CA_FILE into this same key (@directus/env resolveFileValue), so the inline PEM is what the official guide's
  // file form ends up as; both were run on the 12.7.0 image with the same results (docs/CMS_RUNTIME_ROOT_CAUSE.md).
  out.DB_SSL__CA = normalizePem(e.CMS_DB_SSL_CA).pem;
  out.DB_SSL__REJECT_UNAUTHORIZED = 'true';
  // Only read by Directus's first start on an empty database, which creates the first administrator. Directus never
  // resets an existing administrator's password from these, so a restart, a wake from sleep or a new image is safe.
  if (env.DIRECTUS_ADMIN_EMAIL && env.DIRECTUS_ADMIN_PASSWORD) {
    out.ADMIN_EMAIL = env.DIRECTUS_ADMIN_EMAIL;
    out.ADMIN_PASSWORD = env.DIRECTUS_ADMIN_PASSWORD;
  }
  return out;
}

export interface PemShape {
  pem: string;
  certificates: number;
  /** True when the pasted text had its line breaks turned into spaces or a literal backslash-n, and was put back into PEM form. */
  repaired: boolean;
}

const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g;

/**
 * The Supabase CA as Node expects it. A certificate pasted into a single-line secret field can arrive with its line
 * breaks turned into spaces or into the two characters "\n"; Node then rejects every server certificate with
 * UNABLE_TO_VERIFY_LEAF_SIGNATURE and Directus exits within seconds (reproduced on the 12.7.0 image). The base64 body
 * is rewrapped at 64 characters, so verification stays on with the same certificate. Text that holds no PEM block is
 * passed through unchanged, so Directus reports its own error.
 */
export function normalizePem(raw: string): PemShape {
  const text = raw.replace(/\\n/g, '\n').replace(/\r/g, '').trim();
  const blocks = [...text.matchAll(PEM_BLOCK)];
  if (!blocks.length) return { pem: raw, certificates: 0, repaired: false };
  const pem = blocks
    .map(([, label, body]) => {
      const b64 = (body ?? '').replace(/\s+/g, '');
      const lines = b64.match(/.{1,64}/g) ?? [];
      return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`;
    })
    .join('\n');
  const certificates = blocks.filter(([, label]) => label === 'CERTIFICATE').length;
  return { pem: `${pem}\n`, certificates, repaired: `${pem}\n` !== `${raw.replace(/\r/g, '').trim()}\n` };
}
