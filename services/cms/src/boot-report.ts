/**
 * The container's own account of its boot (container/boot.cjs), as the Worker reads it from port 8056.
 *
 * Version 2 follows the whole start, not only Directus's bootstrap: each phase from the container starting to
 * Directus answering /server/ping with "pong" (or failing), with when it started and ended, the database stages,
 * how bootstrap and the PM2-run server ended, the licence line Directus logged, timings, cgroup resources and the
 * last lines of output. Version 1 reports (stages and bootstrap only, lines under bootstrap) are still read, so a
 * report stored by an older deploy shows as it was.
 *
 * Everything here is shown behind Cloudflare Access only, and every string passes through the Worker's secret filter
 * as well as the container's.
 */

export interface BootStage {
  stage: string;
  status: 'pass' | 'fail' | 'skip';
  code?: string;
  message?: string;
  [k: string]: unknown;
}

export interface BootPhase {
  name: string;
  status: 'running' | 'pass' | 'fail';
  startedAt: string;
  startMs: number;
  endedAt?: string;
  ms?: number;
  code?: string;
  error?: string | null;
  failedIn?: string;
}

export interface BootReport {
  version: number;
  bootId: string;
  startedAt: string;
  updatedAt?: string;
  /** v2: starting | ready | failed. v1: checking | bootstrapping | running | failed. */
  state: string;
  phase: string;
  phases?: BootPhase[];
  stages: BootStage[];
  image?: { directusVersion: string | null; entrypointSha256: string | null; node: string } | null;
  bootstrap: {
    phase: string | null;
    exitCode: number | null;
    signal: string | null;
    seconds: number | null;
    error: string | null;
    errorCode: string | null;
    /** v2: the last few error lines; `error` is the latest. */
    errors?: string[];
    /** v1 only; v2 keeps the output in `lines`. */
    lines?: string[];
  };
  server?: {
    pm2Exits: { at: string; code: number | null; signal: string | null }[];
    events: { what: string; atSeconds: number }[];
    exitCode: number | null;
    signal: string | null;
    listeningAt: string | null;
    readyAt: string | null;
    lastPing: string | null;
    lastSuccessfulPingAt: string | null;
    error: string | null;
    errorCode: string | null;
    errors?: string[];
    licence: string | null;
    kaSetupError?: string;
  };
  timings?: { dbRoundTripMs: number | null; readySeconds: number | null };
  resources?: {
    memoryMb: number | null;
    memoryPeakMb: number | null;
    memoryLimitMb: number | null;
    cpuSeconds: number | null;
    oomKills: number | null;
  } | null;
  directusTables: number | null;
  /** v2: one sign-in with the configured admin after Directus answered: licence, collections, roles. */
  acceptance?: {
    at: string;
    kaSetup?: string;
    login: 'pass' | 'fail' | 'skipped';
    reason?: string;
    licence: {
      name: string | null;
      status: string | null;
      source: string | null;
      invalidReason: string | null;
      expiresAt: string | null;
      offline: boolean | null;
      entitlements?: Record<string, unknown> | null;
      usage?: Record<string, unknown> | null;
    } | null;
    /** inactive: collections Directus 12 deactivated (licence limit); they open as "page not found" */
    collections: { count: number; names: string[]; inactive?: string[] } | null;
    roles: string[] | null;
    logout?: string;
    errors: string[];
  } | null;
  lines?: string[];
  uptimeSeconds?: number;
}

export const REPORT_PORT = 8056;

const STAGE_LABEL: Record<string, string> = {
  cms_db_ca: 'CA 憑證',
  cms_db_dns: 'DNS',
  cms_db_tcp: 'TCP 連線',
  cms_db_tls: 'TLS 與憑證驗證',
  cms_db_auth: '資料庫登入',
  cms_db_select: 'SELECT 1 與 schema',
  cms_db_schema_permissions: '建立資料表的權限',
  cms_bootstrap: 'Directus bootstrap',
  preflight: '資料庫檢查',
};

/** v1 bootstrap phases and v2 start phases. */
const PHASE_LABEL: Record<string, string> = {
  container_starting: '容器啟動',
  db_preflight: '資料庫檢查',
  cli_init: '載入 Directus CLI',
  extensions_init: '同步並載入擴充套件',
  db_bootstrap: '檢查或安裝系統表',
  db_migrations: '執行 migrations',
  admin_init: '建立第一個管理員',
  bootstrap_completed: 'bootstrap 完成',
  pm2_starting: '啟動 PM2',
  server_starting: 'Directus 伺服器啟動中',
  http_listening: 'HTTP 埠 8055 開始監聽',
  http_ready: '/server/ping 回應 pong',
  application_ready: '可以使用',
  application_failed: '啟動失敗',
  waiting_for_database: 'bootstrap 等待資料庫',
  install: '建立 Directus 系統表',
  already_installed: '資料庫已安裝',
  migrations: '執行 migrations',
  done: '完成',
};

export const stageLabel = (s: string) => STAGE_LABEL[s] ?? s;
export const phaseLabel = (p: string | null) => (p ? (PHASE_LABEL[p] ?? p) : '未開始');

/** The output lines of either version. */
export const reportLines = (r: BootReport): string[] => r.lines ?? r.bootstrap.lines ?? [];

/** Replaces every secret value anywhere in the report. */
export function scrub<T>(value: T, secrets: string[]): T {
  let text = JSON.stringify(value);
  for (const s of secrets) {
    if (!s || s.length < 4) continue;
    const quoted = JSON.stringify(s).slice(1, -1);
    text = text.split(quoted).join('[redacted]');
  }
  return JSON.parse(text) as T;
}

/** One sentence for the FAILED page and the log: the first stage that failed, and how Directus itself ended. */
export function summarize(r: BootReport): string {
  const bad = r.stages.find((s) => s.status === 'fail' && s.stage !== 'cms_bootstrap');
  const parts: string[] = [];
  if (bad)
    parts.push(`資料庫檢查在「${stageLabel(bad.stage)}」失敗：${[bad.code, bad.message].filter(Boolean).join(' ')}`);
  const b = r.bootstrap;
  if (b.exitCode !== null && b.exitCode !== 0) {
    const err = [b.errorCode, b.error].filter(Boolean).join(' ');
    parts.push(
      `Directus bootstrap 在「${phaseLabel(b.phase)}」以代碼 ${b.exitCode} 退出（${b.seconds ?? '?'} 秒）${err ? `：${err}` : ''}`,
    );
  }
  const s = r.server;
  if (s && (s.exitCode !== null || s.error)) {
    const err = [s.errorCode, s.error].filter(Boolean).join(' ');
    const exit = s.exitCode !== null ? `以代碼 ${s.exitCode} 退出` : '回報錯誤';
    parts.push(`Directus 伺服器（PM2）${exit}${err ? `：${err}` : ''}`);
  }
  if (!parts.length && r.state === 'failed') {
    const f = r.phases?.find((p) => p.name === 'application_failed');
    parts.push(
      f
        ? `容器在「${phaseLabel(f.failedIn ?? null)}」失敗：${[f.code, f.error].filter(Boolean).join(' ')}`
        : `容器回報失敗（${phaseLabel(r.phase)}）`,
    );
  }
  return parts.join('；') || '容器回報失敗，但沒有寫出原因';
}

/** The same report as Workers log lines: one per stage, named after the stage (cms_db_dns, cms_db_auth, ...). */
export function stageLogLines(r: BootReport): Record<string, unknown>[] {
  return r.stages.map((s) => {
    const { stage, ...rest } = s;
    return { event: stage, bootId: r.bootId, ...rest };
  });
}

/** Phases finished or failed, one log line each, for the Workers logs. */
export function phaseLogLines(r: BootReport): Record<string, unknown>[] {
  return (r.phases ?? [])
    .filter((p) => p.status !== 'running')
    .map((p) => ({
      event: 'cms_boot_phase',
      bootId: r.bootId,
      phase: p.name,
      status: p.status,
      ms: p.ms ?? null,
      ...(p.code ? { code: p.code } : {}),
      ...(p.failedIn ? { failedIn: p.failedIn } : {}),
      ...(p.error ? { error: p.error } : {}),
    }));
}
