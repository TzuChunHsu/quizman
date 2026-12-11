/**
 * QuizMan CMS: Directus 12 in a Cloudflare Container, reachable only through Cloudflare Access.
 * One Durable Object instance ("cms") owns one Basic container; it starts on the first request and stops after 5 idle
 * minutes (CMS_IDLE_MINUTES). Directus keeps its state in its own Postgres and a private R2 bucket, never in the
 * container, so a stop loses nothing. The game never calls the CMS: a sleeping CMS does not affect players, and every
 * game background job runs in the API Worker's cron.
 */
import { DurableObject } from 'cloudflare:workers';
import { checkAccess } from './access';
import { directusEnv, missingSettings, type CmsEnv } from './directus-env';
import { idleMinutes } from './lifecycle';
import { EXTENSION_DIGEST, EXTENSION_FILES } from './extension-files.generated';
import { syncExtension } from './extension-sync';
import { ContainerStarter, safeError, type Readiness } from './startup';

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

const starting = (detail: string, retryAfterSec: number) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="${retryAfterSec}"><title>QuizMan CMS</title>` +
      `<p>CMS 正在啟動（第一次啟動約需 1–2 分鐘），這個頁面會自動重新整理。</p><p><small>${detail}</small></p>`,
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': String(retryAfterSec) } },
  );

const DETAIL: Record<Exclude<Readiness, { ready: true }>['reason'], string> = {
  starting: 'waiting for Directus to answer /server/ping',
  backoff: 'the last start failed; retrying shortly (see the quizman-cms logs)',
  start_failed: 'the container did not start; retrying shortly (see the quizman-cms logs)',
};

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
        })
      : null;
    // a container that outlived the previous Durable Object instance gets its idle timeout and monitor back
    const starter = this.starter;
    if (starter) void ctx.blockConcurrencyWhile(() => starter.adopt());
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
    let state: Readiness;
    try {
      state = await this.starter.ensureReady();
    } catch (e) {
      // logged in full (secrets removed) and shown as a retryable page instead of Error 1101
      console.error(JSON.stringify({ event: 'cms_startup_error', error: safeError(e, secretValues(this.env)) }));
      return starting('startup error; see the quizman-cms logs', 10);
    }
    if (!state.ready) return starting(DETAIL[state.reason], state.retryAfterSec);
    try {
      return await c.getTcpPort(PORT).fetch(req);
    } catch (e) {
      this.starter.invalidate();
      console.error(JSON.stringify({ event: 'cms_forward_failed', error: safeError(e, secretValues(this.env)) }));
      return starting('Directus did not answer this request; checking it again', 5);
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
