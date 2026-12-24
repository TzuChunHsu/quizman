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
import { checkR2Key, type R2KeyCheck } from './r2-check';
import { fromContainerResponse, toContainerRequest } from './forward';
import { BOOT_DIGEST, BOOT_SCRIPT } from './boot-script.generated';
import {
  REPORT_PORT,
  phaseLabel,
  phaseLogLines,
  reportLines,
  scrub,
  stageLabel,
  stageLogLines,
  summarize,
  type BootReport,
} from './boot-report';
import { IMAGE } from './image';
import { directusEnv, missingSettings, normalizePem, type CmsEnv } from './directus-env';
import { idleMinutes } from './lifecycle';
import { EXTENSION_DIGEST, EXTENSION_FILES } from './extension-files.generated';
import { syncExtension } from './extension-sync';
import {
  ContainerStarter,
  safeError,
  type BootInspection,
  type BootState,
  type BootStateStore,
  type FailedRecord,
  type FailedStore,
  type Readiness,
} from './startup';

export interface Env extends CmsEnv {
  CMS: DurableObjectNamespace<DirectusContainer>;
  /** The CMS bucket (quizman-cms-media); the Worker puts the ka-publish hook in it before Directus starts. */
  CMS_FILES?: R2Bucket;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  CMS_IDLE_MINUTES?: string;
  /** Which deploy is running: the version id Cloudflare gave it ([version_metadata] in wrangler.toml). */
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  /** The git commit this deploy was built from (tools/deploy/deploy.mjs passes it as --var in Workers Builds). */
  BUILD_COMMIT?: string;
}

const PORT = 8055;
const SECRET_NAME = /KEY|SECRET|PASSWORD|TOKEN/;

const RETRY_PATH = '/__cms/retry';
const REPORT_PATH = '/__cms/boot-report';
const FAILED_KEY = 'cms_failed';
const REPORT_KEY = 'cms_boot_report';
const PREVIOUS_REPORT_KEY = 'cms_boot_report_previous';
const STATE_KEY = 'cms_boot_state';
/** How often an alarm looks at a boot under way. */
const TICK_MS = 3_000;
/** How often a running CMS is asked whether it still has pictures to render (ka-publish, GET /ka-publish/work). */
const WORK_MS = 600_000;
const WORK_URL = 'http://cms/ka-publish/work';
/** A report read longer ago than this from a running container is shown as stale. */
const STALE_AFTER_MS = 60_000;

/** A boot report with when the Worker last read it from the container. */
interface StoredReport {
  report: BootReport;
  fetchedAt: string | null;
}
/** Reports stored by deploys before this one are the bare report. */
const asStored = (v: unknown): StoredReport | null => {
  if (!v || typeof v !== 'object') return null;
  if ('report' in v) return v as StoredReport;
  return { report: v as BootReport, fetchedAt: null };
};
const R2_KEY = 'cms_r2_check';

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
function statusPage(state: Exclude<Readiness, { ready: true }>, details = ''): Response {
  const lines = [`<p>${HEADLINE[state.reason]}</p>`];
  if (state.reason === 'starting')
    lines.push(
      `<p><small>已啟動 ${state.elapsedSec ?? 0} 秒；第一次啟動在空資料庫上要建立資料表，可能需要幾分鐘。` +
        `目前狀態：${escapeHtml(state.probe ?? '等待 Directus 回應 /server/ping')}</small></p>`,
      '<p><small>在 Basic 容器上，一般冷啟動約 1 到 3 分鐘：先檢查資料庫，再由 Directus 同步擴充套件、檢查系統表，' +
        '最後啟動伺服器並回應 /server/ping。</small></p>',
    );
  lines.push(`<p><small>連續失敗 ${state.failures} / ${state.maxAttempts} 次</small></p>`);
  if (state.lastError) lines.push(`<p><small>上次失敗原因：${escapeHtml(state.lastError)}</small></p>`);
  if (state.reason === 'failed')
    lines.push(
      '<p>下面是容器自己回報的檢查結果與 Directus 的錯誤；修正對應的設定後再按下方按鈕。</p>' +
        `<form method="post" action="${RETRY_PATH}"><button type="submit">重新啟動 CMS</button></form>`,
    );
  if (details) lines.push(details);
  const refresh = state.retryAfterSec === null ? '' : `<meta http-equiv="refresh" content="${state.retryAfterSec}">`;
  const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
  if (state.retryAfterSec !== null) headers['retry-after'] = String(state.retryAfterSec);
  return new Response(`<!doctype html><meta charset="utf-8">${refresh}<title>QuizMan CMS</title>${lines.join('')}`, {
    status: 503,
    headers,
  });
}

const mark = (status: string) => (status === 'pass' ? '通過' : status === 'fail' ? '失敗' : '略過');

/** The last boot report and R2 check as HTML, for the status page. Only shown behind Cloudflare Access. */
function detailsHtml(report: BootReport | null, r2: R2KeyCheck | null): string {
  const out: string[] = [];
  if (report) {
    const rows = report.stages
      .map(
        (s) =>
          `<tr><td>${escapeHtml(stageLabel(s.stage))}</td><td>${mark(s.status)}</td><td>${escapeHtml(s.code ?? '')}</td>` +
          `<td>${escapeHtml(s.message ?? '')}</td></tr>`,
      )
      .join('');
    const b = report.bootstrap;
    const phases = (report.phases ?? [])
      .map(
        (p) =>
          `<tr><td>${escapeHtml(phaseLabel(p.name))}</td><td>${p.status === 'running' ? '進行中' : mark(p.status)}</td>` +
          `<td>${p.ms === undefined ? '' : `${(p.ms / 1000).toFixed(1)} 秒`}</td><td>${escapeHtml([p.code, p.error].filter(Boolean).join(' '))}</td></tr>`,
      )
      .join('');
    if (phases)
      out.push(
        `<h3>啟動階段（目前：${escapeHtml(phaseLabel(report.phase))}）</h3><table border="1" cellpadding="4">` +
          `<tr><th>階段</th><th>結果</th><th>時間</th><th>錯誤</th></tr>${phases}</table>`,
      );
    out.push(
      `<h3>容器啟動報告（${escapeHtml(report.startedAt)}）</h3><table border="1" cellpadding="4">` +
        `<tr><th>階段</th><th>結果</th><th>代碼</th><th>訊息</th></tr>${rows}</table>`,
      `<p><small>Directus bootstrap：${escapeHtml(phaseLabel(b.phase))}；退出代碼 ${b.exitCode ?? '尚未結束'}` +
        `${b.error ? `；錯誤：${escapeHtml([b.errorCode, b.error].filter(Boolean).join(' '))}` : ''}` +
        `；資料庫內 directus_ 資料表 ${report.directusTables ?? '未知'} 張</small></p>`,
    );
    const srv = report.server;
    if (srv && (srv.exitCode !== null || srv.error))
      out.push(
        `<p><small>Directus 伺服器：退出代碼 ${srv.exitCode ?? '仍在執行'}` +
          `${srv.error ? `；錯誤：${escapeHtml([srv.errorCode, srv.error].filter(Boolean).join(' '))}` : ''}</small></p>`,
      );
    const lines = reportLines(report);
    if (lines.length)
      out.push(
        `<details><summary>Directus 最後的輸出（已移除秘密）</summary><pre>${escapeHtml(lines.slice(-30).join('\n'))}</pre></details>`,
      );
  }
  if (r2) {
    const verdict = { accepted: '通過（列出、寫入、讀回、刪除）', rejected: '被拒絕', inconclusive: '未能驗證' }[
      r2.verdict
    ];
    const why = r2.verdict === 'accepted' ? '' : `：${r2.op} ${r2.verdict === 'rejected' ? r2.code : r2.detail}`;
    out.push(`<p><small>R2 金鑰檢查：${verdict}${escapeHtml(why)}</small></p>`);
  }
  if (out.length) out.push(`<p><small>完整報告（JSON）：<a href="${REPORT_PATH}">${REPORT_PATH}</a></small></p>`);
  return out.join('');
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
    // the boot supervisor counts too: a deploy that changes how the container boots is a new attempt
    text = JSON.stringify([BOOT_DIGEST, ...Object.entries(directusEnv(env)).sort(([a], [b]) => a.localeCompare(b))]);
  } catch {
    return 'incomplete';
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** What the container runs in this deploy: its settings and boot script, the image, and the ka-publish files. */
export async function deployFingerprint(env: CmsEnv): Promise<string> {
  const text = JSON.stringify([await settingsFingerprint(env), IMAGE, EXTENSION_DIGEST]);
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
  /** Stages and phases of each boot report already logged, so each is logged once. */
  private readonly reportSeen = new Map<string, { stages: number; phases: number }>();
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
          deployFingerprint: () => deployFingerprint(this.env),
          diagnose: () => this.diagnose(),
          entrypoint: ['node', '-e', BOOT_SCRIPT],
          inspect: () => this.inspect(),
          inspectEveryMs: TICK_MS,
          schedule: (ms) => this.ctx.storage.setAlarm(Date.now() + ms),
          state: this.stateStore(),
        })
      : null;
    // a container that outlived the previous Durable Object instance gets its idle timeout and monitor back
    const starter = this.starter;
    if (starter) void ctx.blockConcurrencyWhile(() => starter.adopt());
  }

  private stateStore(): BootStateStore {
    const storage = this.ctx.storage;
    return {
      load: async () => (await storage.get<BootState>(STATE_KEY)) ?? null,
      save: (s) => storage.put(STATE_KEY, s),
    };
  }

  /**
   * One look at a boot under way: the boot is followed by alarms, not by a loop in this instance, so it carries on
   * when the instance is evicted while nobody is waiting. It stops once Directus answers, the boot fails, the deadline
   * passes or the container stops, so an alarm never wakes a stopped container. A running one is kept awake only while
   * the hook says that it still renders pictures: they used to stop with the idle container, half done.
   */
  override async alarm(): Promise<void> {
    if (!this.starter) return;
    let again = false;
    try {
      again = await this.starter.tick();
    } catch (e) {
      console.error(JSON.stringify({ event: 'cms_boot_tick_failed', error: safeError(e, secretValues(this.env)) }));
      again = this.ctx.container?.running ?? false;
    }
    if (again) await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    else if (await this.working()) {
      await this.starter.extend();
      await this.ctx.storage.setAlarm(Date.now() + WORK_MS);
    }
  }

  /** Whether the hook still has pictures to render. Anything but a clear yes counts as no, so the CMS can sleep. */
  private async working(): Promise<boolean> {
    const c = this.ctx.container;
    if (!c || !this.starter?.ready) return false;
    try {
      const r = await c.getTcpPort(PORT).fetch(WORK_URL, { signal: AbortSignal.timeout(20_000) });
      return r.ok && ((await r.json()) as { busy?: unknown }).busy === true;
    } catch {
      return false;
    }
  }

  private failedStore(): FailedStore {
    const storage = this.ctx.storage;
    return {
      load: async () => (await storage.get<FailedRecord>(FAILED_KEY)) ?? null,
      save: (r) => storage.put(FAILED_KEY, r),
      clear: async () => void (await storage.delete(FAILED_KEY)),
    };
  }

  // What the container depends on, checked from the Worker at each start; each result is logged and none stops the
  // start. The database is checked for real inside the container (container/boot.cjs), where the Supabase CA can be
  // used: the Worker runtime cannot verify a certificate against a private CA.
  private async diagnose(): Promise<void> {
    const env = this.env;
    const ca = env.CMS_DB_SSL_CA ? normalizePem(env.CMS_DB_SSL_CA) : null;
    log({
      event: 'cms_preflight_db_ca',
      verify: true,
      certificates: ca?.certificates ?? 0,
      repaired: ca?.repaired ?? false,
    });
    const checks: Promise<Record<string, unknown>>[] = [
      checkHttp('licensing.directus.com', 'https://licensing.directus.com/', fetch),
    ];
    if (env.CMS_DB_HOST) checks.push(checkDatabase(env.CMS_DB_HOST, Number(env.CMS_DB_PORT || '5432'), connect));
    const [r2] = await Promise.all([this.checkR2(), ...checks.map(async (c) => log(await c))]);
    if (r2) await this.ctx.storage.put(R2_KEY, r2);
  }

  // What R2 lets the container's own S3 key do. On an empty database Directus does not read R2 before it installs, so
  // this never stops a start; the page shows the verdict as it is (accepted, rejected or inconclusive).
  private async checkR2(): Promise<R2KeyCheck | null> {
    const env = this.env;
    if (!env.R2_ACCOUNT_ID || !env.CMS_BUCKET || !env.CMS_R2_ACCESS_KEY_ID || !env.CMS_R2_SECRET_ACCESS_KEY)
      return null;
    const r = scrub(
      await checkR2Key(
        {
          accountId: env.R2_ACCOUNT_ID,
          bucket: env.CMS_BUCKET,
          accessKeyId: env.CMS_R2_ACCESS_KEY_ID,
          secretAccessKey: env.CMS_R2_SECRET_ACCESS_KEY,
        },
        fetch,
      ),
      secretValues(env),
    );
    log({ event: 'cms_preflight_r2_key', ...r });
    return r;
  }

  // The container's own boot report (port 8056, inside the container only). Kept in storage for the page, logged one
  // line per new stage, and turned into a failure with the container's own reason once it says the boot failed.
  private async inspect(): Promise<BootInspection | null> {
    const c = this.ctx.container;
    if (!c) return null;
    let report: BootReport;
    try {
      const r = await c.getTcpPort(REPORT_PORT).fetch('http://cms/report', { signal: AbortSignal.timeout(2_000) });
      if (!r.ok) return null;
      report = scrub((await r.json()) as BootReport, secretValues(this.env));
    } catch {
      return null; // not listening yet, or already gone
    }
    const before = asStored(await this.ctx.storage.get(REPORT_KEY));
    // after an eviction the lines already logged for this boot are the ones in the stored copy: not logged twice
    const known = before?.report.bootId === report.bootId ? before.report : null;
    const seen = this.reportSeen.get(report.bootId) ?? {
      stages: known ? known.stages.length : 0,
      phases: known ? phaseLogLines(known).length : 0,
    };
    const phaseLines = phaseLogLines(report);
    for (const line of stageLogLines(report).slice(seen.stages)) log(line);
    for (const line of phaseLines.slice(seen.phases)) log(line);
    this.reportSeen.set(report.bootId, { stages: report.stages.length, phases: phaseLines.length });
    // a new boot: the last one's report is kept as history, not shown as if it were this boot's
    if (before && before.report.bootId !== report.bootId) await this.ctx.storage.put(PREVIOUS_REPORT_KEY, before);
    await this.ctx.storage.put(REPORT_KEY, { report, fetchedAt: new Date().toISOString() } satisfies StoredReport);
    if (report.state !== 'failed') return { failed: false };
    const reason = summarize(report);
    log({ event: 'cms_boot_report_failed', bootId: report.bootId, reason, directusTables: report.directusTables });
    return { failed: true, reason };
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

  /**
   * Everything the boot report page shows, in one place: which deploy and image this is, the starter's view of the
   * container, the current report (read live from a running container, never waking a stopped one) with how old it
   * is, and the previous boot's report kept as history.
   */
  private async reportPayload(): Promise<Record<string, unknown>> {
    const c = this.ctx.container;
    const running = c?.running ?? false;
    if (running) await this.inspect();
    const [stored, previous, r2] = await Promise.all([
      this.ctx.storage.get(REPORT_KEY),
      this.ctx.storage.get(PREVIOUS_REPORT_KEY),
      this.ctx.storage.get<R2KeyCheck>(R2_KEY),
    ]);
    const now = Date.now();
    const view = (v: unknown, historical: boolean) => {
      const s = asStored(v);
      if (!s) return null;
      const fetched = s.fetchedAt ? Date.parse(s.fetchedAt) : null;
      const ageSeconds = fetched === null ? null : Math.round((now - fetched) / 1000);
      const stale = historical || !running || fetched === null || now - fetched > STALE_AFTER_MS;
      const image = s.report.image;
      return {
        historical,
        stale,
        staleReason: historical
          ? '上一次啟動的報告'
          : !running
            ? '容器沒有在執行：這是它停止前的最後一份報告'
            : stale
              ? '沒能從執行中的容器讀到新的報告'
              : null,
        fetchedAt: s.fetchedAt,
        ageSeconds,
        bootId: s.report.bootId,
        currentPhase: s.report.phase,
        currentPhaseLabel: phaseLabel(s.report.phase),
        state: s.report.state,
        reportUpdatedAt: s.report.updatedAt ?? null,
        startupElapsedSec: s.report.uptimeSeconds ?? null,
        bootstrapExitCode: s.report.bootstrap.exitCode,
        serverExitCode: s.report.server?.exitCode ?? null,
        lastSuccessfulHealthCheck: s.report.server?.lastSuccessfulPingAt ?? null,
        imageMatches: image ? image.entrypointSha256 === IMAGE.entrypointSha256 : null,
        acceptance: s.report.acceptance ?? null,
        report: s.report,
      };
    };
    const meta = this.env.CF_VERSION_METADATA;
    const commit = this.env.BUILD_COMMIT;
    return {
      worker: {
        versionId: meta?.id ?? null,
        versionTag: meta?.tag ?? null,
        versionTimestamp: meta?.timestamp ?? null,
        gitCommit: commit && /^[0-9a-f]{40}$/.test(commit) ? commit : null,
        bootScriptDigest: BOOT_DIGEST,
        extensionDigest: EXTENSION_DIGEST,
        image: IMAGE,
      },
      container: this.starter?.snapshot() ?? null,
      bootReport: view(stored, false),
      previousBootReport: view(previous, true),
      r2Check: r2 ?? null,
    };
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
    if (url.pathname === REPORT_PATH && req.method === 'GET') {
      return Response.json(await this.reportPayload(), { headers: { 'cache-control': 'no-store' } });
    }
    let state: Readiness;
    try {
      state = await this.starter.ensureReady();
    } catch (e) {
      // logged in full (secrets removed) and shown as a retryable page instead of Error 1101
      console.error(JSON.stringify({ event: 'cms_startup_error', error: safeError(e, secretValues(this.env)) }));
      return transient('startup error; see the quizman-cms logs', 10);
    }
    if (!state.ready) {
      const [stored, r2] = await Promise.all([
        this.ctx.storage.get(REPORT_KEY),
        this.ctx.storage.get<R2KeyCheck>(R2_KEY),
      ]);
      return statusPage(state, detailsHtml(asStored(stored)?.report ?? null, r2 ?? null));
    }
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + WORK_MS);
    try {
      return fromContainerResponse(await c.getTcpPort(PORT).fetch(toContainerRequest(req)), url.origin);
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
