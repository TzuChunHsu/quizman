/**
 * The container's own account of its boot (container/boot.cjs), as the Worker reads it from port 8056: one entry per
 * database stage, then Directus's bootstrap with its exit code, the CLI phase it reached and its first error line.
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

export interface BootReport {
  version: number;
  bootId: string;
  startedAt: string;
  state: 'checking' | 'bootstrapping' | 'running' | 'failed';
  phase: string;
  stages: BootStage[];
  bootstrap: {
    phase: string | null;
    exitCode: number | null;
    signal: string | null;
    seconds: number | null;
    error: string | null;
    errorCode: string | null;
    lines: string[];
  };
  directusTables: number | null;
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

const PHASE_LABEL: Record<string, string> = {
  cli_init: '載入 CLI、查詢資料庫是否已安裝（isInstalled，在 bootstrap 重試之前）',
  waiting_for_database: 'bootstrap 等待資料庫',
  install: '建立 Directus 系統表',
  already_installed: '資料庫已安裝',
  migrations: '執行 migrations',
  done: '完成',
};

export const stageLabel = (s: string) => STAGE_LABEL[s] ?? s;
export const phaseLabel = (p: string | null) => (p ? (PHASE_LABEL[p] ?? p) : '未開始');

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
  if (b.exitCode !== null) {
    const err = [b.errorCode, b.error].filter(Boolean).join(' ');
    parts.push(
      `Directus bootstrap 在「${phaseLabel(b.phase)}」以代碼 ${b.exitCode} 退出（${b.seconds ?? '?'} 秒）${err ? `：${err}` : ''}`,
    );
  } else if (r.state === 'failed') {
    parts.push(`容器回報失敗（${r.phase}）`);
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
