/**
 * QuizMan CMS: Directus 12 in a Cloudflare Container, reachable only through Cloudflare Access.
 * One Durable Object instance ("cms") owns the container; it starts on the first request and sleeps after 30 minutes
 * without traffic. Directus keeps its state in its own Postgres and a private R2 bucket, never in the container.
 */
import { DurableObject } from 'cloudflare:workers';
import { checkAccess } from './access';
import { directusEnv, missingSettings, type CmsEnv } from './directus-env';

export interface Env extends CmsEnv {
  CMS: DurableObjectNamespace<DirectusContainer>;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}

const PORT = 8055;
const IDLE_MS = 30 * 60_000;
const READY_WAIT_MS = 20_000;

const starting = (detail: string) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="10"><title>QuizMan CMS</title>` +
      `<p>CMS 正在啟動（第一次啟動約需 1–2 分鐘），這個頁面會自動重新整理。</p><p><small>${detail}</small></p>`,
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '10' } },
  );

export class DirectusContainer extends DurableObject<Env> {
  private async ensureRunning(): Promise<boolean> {
    const c = this.ctx.container;
    if (!c) throw new Error('container binding missing: check [[containers]] in wrangler.toml');
    if (!c.running) {
      c.start({ enableInternet: true, env: directusEnv(this.env) });
      this.ctx.waitUntil(c.monitor().catch((e: unknown) => console.error('cms container exited', String(e))));
      await c.setInactivityTimeout(IDLE_MS);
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

  override async fetch(req: Request): Promise<Response> {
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
