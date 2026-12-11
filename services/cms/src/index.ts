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
import { idleMinutes, stopReport } from './lifecycle';
import { EXTENSION_DIGEST, EXTENSION_FILES } from './extension-files.generated';
import { syncExtension } from './extension-sync';

export interface Env extends CmsEnv {
  CMS: DurableObjectNamespace<DirectusContainer>;
  /** The CMS bucket (quizman-cms-media); the Worker puts the ka-publish hook in it before Directus starts. */
  CMS_FILES?: R2Bucket;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  CMS_IDLE_MINUTES?: string;
}

const PORT = 8055;
const READY_WAIT_MS = 20_000;

const starting = (detail: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="10"><title>QuizMan CMS</title>` +
      `<p>CMS 正在啟動（第一次啟動約需 1–2 分鐘），這個頁面會自動重新整理。</p><p><small>${detail}</small></p>`,
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '10' } },
  );

export class DirectusContainer extends DurableObject<Env> {
  private lastRequestAt: number | null = null;

  private async ensureRunning(): Promise<boolean> {
    const c = this.ctx.container;
    if (!c) throw new Error('container binding missing: check [[containers]] in wrangler.toml');
    if (!c.running) {
      const idle = idleMinutes(this.env.CMS_IDLE_MINUTES);
      const startedAt = Date.now();
      await this.syncHook();
      c.start({ enableInternet: true, env: directusEnv(this.env) });
      console.log(JSON.stringify({ event: 'cms_container_started', idleMinutes: idle }));
      // one log line per stop, so staging logs show how long after the last request the container really stopped
      const stopped = (error?: unknown) =>
        console.log(JSON.stringify(stopReport(startedAt, this.lastRequestAt, Date.now(), idle, error)));
      this.ctx.waitUntil(c.monitor().then(() => stopped(), stopped));
      await c.setInactivityTimeout(idle * 60_000);
    }
    const port = c.getTcpPort(PORT);
    const deadline = Date.now() + READY_WAIT_MS;
    while (Date.now() < deadline) {
      try {
        const r = await port.fetch('http://cms/server/ping');
        if (r.ok) return true;
      } catch {
        // not listening yet
      }
      await new Promise((res) => setTimeout(res, 1000));
    }
    return false;
  }

  // The hook and schema files that match this deploy, put in R2 before Directus reads them. A failure is logged and
  // Directus starts with the files already in the bucket, so editing still works; the log says what to check.
  private async syncHook(): Promise<void> {
    if (!this.env.CMS_FILES) return;
    try {
      const r = await syncExtension(this.env.CMS_FILES, EXTENSION_FILES);
      console.log(
        JSON.stringify({
          event: 'cms_extension_synced',
          digest: EXTENSION_DIGEST.slice(0, 12),
          written: r.written.length,
          removed: r.removed.length,
          unchanged: r.unchanged,
        }),
      );
    } catch (e) {
      console.error(
        JSON.stringify({ event: 'cms_extension_sync_failed', message: String((e as Error)?.message ?? e) }),
      );
    }
  }

  override async fetch(req: Request): Promise<Response> {
    this.lastRequestAt = Date.now();
    if (!(await this.ensureRunning())) return starting('waiting for Directus to answer /server/ping');
    return this.ctx.container!.getTcpPort(PORT).fetch(req);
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
