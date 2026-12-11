/**
 * QuizMan CMS: Directus 12 in a Cloudflare Container, reachable only through Cloudflare Access.
 * One Durable Object instance ("cms") owns one Basic container; it starts on the first request and stops after 5 idle
 * minutes (CMS_IDLE_MINUTES). Directus keeps its state in its own Postgres and a private R2 bucket, never in the
 * container, so a stop loses nothing. The game never calls the CMS: a sleeping CMS does not affect players, and every
 * game background job runs in the API Worker's cron.
 */
import { DurableObject } from 'cloudflare:workers';
import { connect } from 'cloudflare:sockets';
import { checkAccess } from './access';
import { checkDatabase, checkHttp } from './diagnostics';
import { checkR2Key } from './r2-check';
import { directusEnv, missingSettings, normalizePem, type CmsEnv } from './directus-env';
import { idleMinutes } from './lifecycle';
import { EXTENSION_DIGEST, EXTENSION_FILES } from './extension-files.generated';
import { syncExtension } from './extension-sync';
import { ContainerStarter, safeError, type FailedRecord, type FailedStore, type Readiness } from './startup';

export interface Env extends CmsEnv {
  CMS: DurableObjectNamespace<DirectusContainer>;
  /** The CMS bucket (quizman-cms-media); the Worker puts the ka-publish hook in it before Directus starts. */
  CMS_FILES?: R2Bucket;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  CMS_IDLE_MINUTES?: string;
}

const PORT = 8055;
const SECRET_NAME = /KEY|SECRET|PASSWORD|TOKEN/;

const RETRY_PATH = '/__cms/retry';
const FAILED_KEY = 'cms_failed';

const escapeHtml = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

const HEADLINE: Record<Exclude<Readiness, { ready: true }>['reason'], string> = {
  starting: 'CMS 正在啟動，這個頁面會自動重新整理。',
  backoff: '上一次啟動失敗，稍後會自動再試一次。',
  start_failed: '容器沒有啟動成功，稍後會自動再試一次。',
  failed: 'CMS 連續啟動失敗，已停止自動重試，不會再自動喚醒容器。',
};

/**
 * The page a browser gets while Directus is not answering. It refreshes itself only while a start is under way or
 * due; once FAILED it does not, so an open tab stops waking the container, and the button is the way to try again.
 */
function statusPage(state: Exclude<Readiness, { ready: true }>): Response {
  const lines = [`<p>${HEADLINE[state.reason]}</p>`];
  if (state.reason === 'starting')
    lines.push(
      `<p><small>已啟動 ${state.elapsedSec ?? 0} 秒；第一次啟動在空資料庫上要建立資料表，可能需要幾分鐘。` +
        `目前狀態：${escapeHtml(state.probe ?? '等待 Directus 回應 /server/ping')}</small></p>`,
    );
  lines.push(`<p><small>連續失敗 ${state.failures} / ${state.maxAttempts} 次</small></p>`);
  if (state.lastError) lines.push(`<p><small>上次失敗原因：${escapeHtml(state.lastError)}</small></p>`);
  if (state.reason === 'failed')
    lines.push(
      '<p>請先到 Cloudflare 的 quizman-cms Logs 查看 cms_container_failed 與容器輸出，修正後再按下方按鈕。</p>' +
        `<form method="post" action="${RETRY_PATH}"><button type="submit">重新啟動 CMS</button></form>`,
    );
  const refresh = state.retryAfterSec === null ? '' : `<meta http-equiv="refresh" content="${state.retryAfterSec}">`;
  const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
  if (state.retryAfterSec !== null) headers['retry-after'] = String(state.retryAfterSec);
  return new Response(`<!doctype html><meta charset="utf-8">${refresh}<title>QuizMan CMS</title>${lines.join('')}`, {
    status: 503,
    headers,
  });
}

const transient = (detail: string, retryAfterSec: number) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="${retryAfterSec}"><title>QuizMan CMS</title>` +
      `<p>CMS 暫時沒有回應，這個頁面會自動重新整理。</p><p><small>${escapeHtml(detail)}</small></p>`,
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': String(retryAfterSec) } },
  );

/** SHA-256 of every container setting: changes when a secret or var changes, and reveals none of them. */
export async function settingsFingerprint(env: CmsEnv): Promise<string> {
  let text: string;
  try {
    text = JSON.stringify(Object.entries(directusEnv(env)).sort(([a], [b]) => a.localeCompare(b)));
  } catch {
    return 'incomplete';
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const log = (line: Record<string, unknown>) => console.log(JSON.stringify(line));

/** Every configured secret value, so no log line can carry one even inside an error message. */
export function secretValues(env: object): string[] {
  return Object.entries(env)
    .filter(([k, v]) => SECRET_NAME.test(k) && typeof v === 'string')
    .map(([, v]) => v as string);
}

export class DirectusContainer extends DurableObject<Env> {
  private lastRequestAt: number | null = null;
  private readonly starter: ContainerStarter | null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const c = ctx.container;
    this.starter = c
      ? new ContainerStarter({
          container: c,
          port: PORT,
          idleMinutes: idleMinutes(env.CMS_IDLE_MINUTES),
          startEnv: () => directusEnv(this.env),
          beforeStart: () => this.syncHook(),
          waitUntil: (p) => this.ctx.waitUntil(p),
          log,
          secrets: () => secretValues(this.env),
          lastRequestAt: () => this.lastRequestAt,
          store: this.failedStore(),
          fingerprint: () => settingsFingerprint(this.env),
          diagnose: () => this.diagnose(),
          precheck: () => this.precheck(),
        })
      : null;
    // a container that outlived the previous Durable Object instance gets its idle timeout and monitor back
    const starter = this.starter;
    if (starter) void ctx.blockConcurrencyWhile(() => starter.adopt());
  }

  private failedStore(): FailedStore {
    const storage = this.ctx.storage;
    return {
      load: async () => (await storage.get<FailedRecord>(FAILED_KEY)) ?? null,
      save: (r) => storage.put(FAILED_KEY, r),
      clear: async () => void (await storage.delete(FAILED_KEY)),
    };
  }

  // What the container depends on, checked from the Worker at each start and logged one line each.
  private async diagnose(): Promise<void> {
    const env = this.env;
    const ca = env.CMS_DB_SSL_CA ? normalizePem(env.CMS_DB_SSL_CA) : null;
    log({
      event: 'cms_preflight_db_ca',
      verify: ca !== null,
      certificates: ca?.certificates ?? 0,
      repaired: ca?.repaired ?? false,
    });
    const checks: Promise<Record<string, unknown>>[] = [
      checkHttp('licensing.directus.com', 'https://licensing.directus.com/', fetch),
    ];
    if (env.CMS_DB_HOST) checks.push(checkDatabase(env.CMS_DB_HOST, Number(env.CMS_DB_PORT || '5432'), connect));
    for (const line of await Promise.all(checks)) log(line);
  }

  // R2 must accept the container's own S3 key: on an installed database the image's bootstrap reads the extensions
  // with it first and exits with code 1 when R2 refuses it. Only a definite refusal stops the start.
  private async precheck(): Promise<{ ok: true } | { ok: false; reason: string }> {
    const env = this.env;
    if (!env.R2_ACCOUNT_ID || !env.CMS_BUCKET || !env.CMS_R2_ACCESS_KEY_ID || !env.CMS_R2_SECRET_ACCESS_KEY)
      return { ok: true };
    const r = await checkR2Key(
      {
        accountId: env.R2_ACCOUNT_ID,
        bucket: env.CMS_BUCKET,
        accessKeyId: env.CMS_R2_ACCESS_KEY_ID,
        secretAccessKey: env.CMS_R2_SECRET_ACCESS_KEY,
      },
      fetch,
    );
    log({
      event: 'cms_preflight_r2_key',
      ...r,
      detail: 'detail' in r ? safeError(r.detail, secretValues(env)) : undefined,
    });
    if (r.verdict !== 'rejected') return { ok: true };
    return {
      ok: false,
      reason:
        `啟動前檢查：R2 拒絕容器使用的 S3 金鑰（${r.code}，HTTP ${r.status}），所以沒有啟動容器；` +
        `啟動的話 Directus 同步擴充套件時會以代碼 1 退出。請確認 CMS_R2_ACCESS_KEY_ID 與 CMS_R2_SECRET_ACCESS_KEY ` +
        `是 R2 API Token 的 Access Key ID 與 Secret Access Key（不是 Token 本身），且這組 Token 可以讀寫 ${env.CMS_BUCKET}。`,
    };
  }

  // The hook and schema files that match this deploy, put in R2 before Directus reads them. A failure is logged and
  // Directus starts with the files already in the bucket, so editing still works; the log says what to check.
  private async syncHook(): Promise<void> {
    if (!this.env.CMS_FILES) return;
    try {
      const r = await syncExtension(this.env.CMS_FILES, EXTENSION_FILES);
      log({
        event: 'cms_extension_synced',
        digest: EXTENSION_DIGEST.slice(0, 12),
        written: r.written.length,
        removed: r.removed.length,
        unchanged: r.unchanged,
      });
    } catch (e) {
      console.error(
        JSON.stringify({ event: 'cms_extension_sync_failed', message: safeError(e, secretValues(this.env)) }),
      );
    }
  }

  override async fetch(req: Request): Promise<Response> {
    this.lastRequestAt = Date.now();
    const c = this.ctx.container;
    if (!c || !this.starter) {
      log({ event: 'cms_container_binding_missing' });
      return new Response('CMS container binding missing: check [[containers]] in wrangler.toml', { status: 500 });
    }
    const url = new URL(req.url);
    if (url.pathname === RETRY_PATH && req.method === 'POST') {
      const origin = req.headers.get('origin');
      if (origin && origin !== url.origin) return new Response('cross-site retry refused', { status: 403 });
      await this.starter.retry();
      return new Response(null, { status: 303, headers: { location: '/' } });
    }
    let state: Readiness;
    try {
      state = await this.starter.ensureReady();
    } catch (e) {
      // logged in full (secrets removed) and shown as a retryable page instead of Error 1101
      console.error(JSON.stringify({ event: 'cms_startup_error', error: safeError(e, secretValues(this.env)) }));
      return transient('startup error; see the quizman-cms logs', 10);
    }
    if (!state.ready) return statusPage(state);
    try {
      return await c.getTcpPort(PORT).fetch(req);
    } catch (e) {
      this.starter.invalidate();
      console.error(JSON.stringify({ event: 'cms_forward_failed', error: safeError(e, secretValues(this.env)) }));
      return transient('Directus did not answer this request; checking it again', 5);
    }
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const access = await checkAccess(req, { teamDomain: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD });
    if (!access.ok) return new Response(access.reason, { status: access.status });
    const missing = missingSettings(env);
    if (missing.length) return new Response(`CMS settings missing: ${missing.join(', ')}`, { status: 503 });
    return env.CMS.get(env.CMS.idFromName('cms')).fetch(req);
  },
} satisfies ExportedHandler<Env>;
