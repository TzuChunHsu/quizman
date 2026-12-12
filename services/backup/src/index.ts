/**
 * QuizMan daily backup (docs/DISASTER_RECOVERY.md). A cron trigger wakes one Durable Object, which starts one Basic
 * container, asks it to back up the game database and the CMS database (snapshot, checksums, pg_dump, restore test,
 * encryption for the Owner's public key), stores each encrypted file and its manifest in the private R2 bucket
 * quizman-backups (R2 checks the SHA-256 on upload), removes old backups by the retention rule, writes
 * status/latest.json, and posts an alert to ALERT_WEBHOOK_URL when anything failed. The container stops afterwards.
 * Nothing here can decrypt a backup: the private key never leaves the Owner.
 */
import { DurableObject } from 'cloudflare:workers';
import {
  alertBody,
  alertText,
  containerEnv,
  dayKey,
  ENTRYPOINT,
  fileKey,
  manifestKey,
  publicKeyPem,
  redact,
  retentionPlan,
  STATUS_KEY,
  targetsFor,
  watchdogText,
  type BackupStatus,
  type JobEnv,
  type Target,
  type TargetResult,
} from './plan';
import { BACKUP_SCRIPT_BASE64, BACKUP_SCRIPT_SHA256 } from './script.generated';
import { KEYGEN_HTML } from './keygen';
import { VERIFY_HTML } from './verify';

/** The part of the container's manifest the Worker reads; the whole object is stored as it came. */
interface Manifest {
  encrypted: { bytes: number; sha256: string; keyId: string };
  restoreTest: { ok: boolean; problems?: string[]; warnings?: string[]; tables?: number };
}

export interface Env extends JobEnv {
  /** "local": the backup runs on the Owner's computer; the cron only checks status/latest.json (no container). */
  BACKUP_MODE?: string;
  BACKUP: DurableObjectNamespace<BackupContainer>;
  BACKUPS: R2Bucket;
  ALERT_WEBHOOK_URL?: string;
  KEEP_DAILY?: string;
  KEEP_MONTHLY?: string;
  KEEP_WEEKLY?: string;
}

const PORT = 8080;
const READY_WAIT_MS = 240_000; // installing PostgreSQL at start takes a while
const log = (event: string, detail: Record<string, unknown> = {}) => console.log(JSON.stringify({ event, ...detail }));

export class BackupContainer extends DurableObject<Env> {
  private running = false;

  private async start(): Promise<Fetcher> {
    const c = this.ctx.container;
    if (!c) throw new Error('container binding missing: check [[containers]] in wrangler.toml');
    if (!c.running) {
      c.start({ enableInternet: true, entrypoint: ENTRYPOINT, env: containerEnv(this.env, BACKUP_SCRIPT_BASE64) });
      this.ctx.waitUntil(c.monitor().catch(() => {}));
      await c.setInactivityTimeout(15 * 60_000);
    }
    const port = c.getTcpPort(PORT);
    const deadline = Date.now() + READY_WAIT_MS;
    while (Date.now() < deadline) {
      try {
        if ((await port.fetch('http://backup/ping')).ok) return port;
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error('the backup container did not start within 4 minutes');
  }

  private async one(port: Fetcher, target: Target, day: string): Promise<TargetResult> {
    const res = await port.fetch(`http://backup/run?target=${target}`, { method: 'POST' });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; manifest?: Manifest } | null;
    if (!body?.manifest) return { target, ok: false, stage: 'backup', error: body?.error ?? `HTTP ${res.status}` };
    const m = body.manifest;
    const rt = m.restoreTest;
    // a failed restore test still stores the file (it may be the only copy), but the run is reported as failed
    const file = await port.fetch(`http://backup/file?target=${target}`);
    if (!file.ok || !file.body) return { target, ok: false, stage: 'upload', error: `file HTTP ${file.status}` };
    const stored = await this.env.BACKUPS.put(
      fileKey(day, target),
      file.body.pipeThrough(new FixedLengthStream(m.encrypted.bytes)),
      { sha256: m.encrypted.sha256, httpMetadata: { contentType: 'application/octet-stream' } },
    );
    await port.fetch(`http://backup/forget?target=${target}`, { method: 'POST' }).catch(() => {});
    const head = await this.env.BACKUPS.head(fileKey(day, target));
    if (!stored || !head || head.size !== m.encrypted.bytes)
      return { target, ok: false, stage: 'verify', error: 'stored size differs from the container' };
    // the manifest is written last: a day folder with a manifest is complete
    await this.env.BACKUPS.put(manifestKey(day, target), JSON.stringify(m, null, 2), {
      httpMetadata: { contentType: 'application/json' },
    });
    return {
      target,
      ok: rt.ok === true,
      stage: rt.ok ? 'verify' : 'restore-test',
      error: rt.ok ? undefined : (rt.problems ?? []).slice(0, 3).join('; '),
      bytes: m.encrypted.bytes,
      tables: rt.tables,
      warnings: (rt.warnings ?? []).length,
    };
  }

  async runAll(now: number): Promise<TargetResult[]> {
    if (this.running) return [];
    this.running = true;
    const day = dayKey(now);
    const results: TargetResult[] = [];
    try {
      const { run, missing } = targetsFor(this.env);
      let keyProblem: string | null = null;
      try {
        publicKeyPem(this.env.BACKUP_PUBLIC_KEY);
      } catch {
        keyProblem = 'BACKUP_PUBLIC_KEY 未設定或不是 4096 位元公開金鑰';
      }
      for (const t of missing)
        results.push({
          target: t,
          ok: false,
          stage: 'config',
          error: `${t === 'game' ? 'GAME' : 'CMS'}_DB_URL 未設定`,
        });
      let port: Fetcher | null = null;
      if (keyProblem) for (const t of run) results.push({ target: t, ok: false, stage: 'config', error: keyProblem });
      else
        try {
          port = await this.start();
        } catch (e) {
          for (const t of run)
            results.push({
              target: t,
              ok: false,
              stage: 'container',
              error: redact(String((e as Error)?.message ?? e)),
            });
        }
      if (port)
        for (const t of run) {
          try {
            results.push(await this.one(port, t, day));
          } catch (e) {
            results.push({ target: t, ok: false, stage: 'backup', error: redact(String((e as Error)?.message ?? e)) });
          }
        }
      // retention: only after a fully successful day
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.env.BACKUPS.list({ prefix: 'daily/', delimiter: '/', cursor });
        keys.push(...page.delimitedPrefixes);
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      const days = keys.map((k) => k.slice('daily/'.length, -1));
      const allOk = results.length > 0 && results.every((r) => r.ok);
      const remove = retentionPlan(
        days,
        day,
        Number(this.env.KEEP_DAILY ?? 14),
        Number(this.env.KEEP_MONTHLY ?? 6),
        allOk,
        Number(this.env.KEEP_WEEKLY ?? 8),
      );
      for (const d of remove) {
        const objs = await this.env.BACKUPS.list({ prefix: `daily/${d}/` });
        if (objs.objects.length) await this.env.BACKUPS.delete(objs.objects.map((o) => o.key));
      }
      await this.env.BACKUPS.put(
        STATUS_KEY,
        JSON.stringify(
          { day, at: new Date(now).toISOString(), script: BACKUP_SCRIPT_SHA256.slice(0, 12), results, removed: remove },
          null,
          2,
        ),
        { httpMetadata: { contentType: 'application/json' } },
      );
      log(allOk ? 'backup_ok' : 'backup_failed', { day, results, removed: remove });
      const text = alertText(day, results);
      if (text && this.env.ALERT_WEBHOOK_URL)
        await fetch(this.env.ALERT_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: alertBody(text),
        })
          .then((r) => log('backup_alert_sent', { status: r.status }))
          .catch((e) => log('backup_alert_failed', { message: String(e?.message ?? e) }));
      return results;
    } finally {
      this.running = false;
      await this.ctx.container?.destroy().catch(() => {});
    }
  }
}

export default {
  // The key page builds a key pair in the Owner's browser and the check page decrypts a backup there; nothing either
  // page handles is sent anywhere. Everything else is 404:
  // a backup can only be started by the schedule.
  async fetch(req: Request): Promise<Response> {
    const u = new URL(req.url);
    const page = u.pathname === '/keygen' ? KEYGEN_HTML : u.pathname === '/verify' ? VERIFY_HTML : null;
    if (req.method === 'GET' && page)
      return new Response(page, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
          'cache-control': 'no-store',
        },
      });
    return new Response('not found', { status: 404 });
  },
  async scheduled(event: ScheduledController, env: Env) {
    if (env.BACKUP_MODE === 'local') {
      // Supabase Free (Owner decision 2026-12-12): no container is started, so this costs nothing beyond the free
      // Workers and R2 allowances. Alerts when the computer has not stored a good backup for 36 hours.
      const obj = await env.BACKUPS.get(STATUS_KEY);
      const status = obj ? ((await obj.json().catch(() => null)) as BackupStatus | null) : null;
      const text = watchdogText(status, event.scheduledTime);
      log(text ? 'backup_watchdog_alert' : 'backup_watchdog_ok', { at: status?.at ?? null });
      if (text && env.ALERT_WEBHOOK_URL)
        await fetch(env.ALERT_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: alertBody(text),
        }).catch((e) => log('backup_alert_failed', { message: String(e?.message ?? e) }));
      return;
    }
    const stub = env.BACKUP.get(env.BACKUP.idFromName('backup'));
    await stub.runAll(event.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
