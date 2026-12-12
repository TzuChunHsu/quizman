/**
 * Pure rules of the backup Worker (tested in test/plan.test.ts): where files go, which old backups are removed,
 * what the container is started with, and what the failure alert says.
 */

export const TARGETS = ['game', 'cms'] as const;
export type Target = (typeof TARGETS)[number];

/** UTC day of a run, e.g. "2026-12-11". */
export const dayKey = (now: number) => new Date(now).toISOString().slice(0, 10);

export const fileKey = (day: string, target: Target) => `daily/${day}/${target}.qmbk`;
export const manifestKey = (day: string, target: Target) => `daily/${day}/${target}.manifest.json`;
export const STATUS_KEY = 'status/latest.json';

/** Monday (UTC) of the ISO week a day falls in, e.g. "2026-12-07" for "2026-12-11". */
export const weekOf = (day: string) => {
  const t = Date.parse(`${day}T00:00:00Z`);
  return dayKey(t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000);
};

/**
 * Days to delete: keep the newest `keepDaily` days, the first backup of each of the last `keepWeekly` ISO weeks and the
 * first backup of each of the last `keepMonthly` months; everything older is deleted (backups are for disaster
 * recovery only, never the financial record). Nothing is deleted unless today's run succeeded (`todayOk`), so a run
 * of failures never eats the last good backups.
 */
export function retentionPlan(
  days: string[],
  today: string,
  keepDaily: number,
  keepMonthly: number,
  todayOk: boolean,
  keepWeekly = 0,
) {
  if (!todayOk) return [];
  const sorted = [...new Set(days)].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today).sort();
  const keep = new Set(sorted.slice(-Math.max(1, keepDaily)));
  const firstOf = (period: (d: string) => string, n: number) => {
    const first = new Map<string, string>();
    for (const d of sorted) if (!first.has(period(d))) first.set(period(d), d);
    if (n <= 0) return;
    for (const p of [...first.keys()].sort().slice(-n)) keep.add(first.get(p)!);
  };
  firstOf(weekOf, keepWeekly);
  firstOf((d) => d.slice(0, 7), keepMonthly);
  return sorted.filter((d) => !keep.has(d));
}

/** The public key as PEM, from the one-line base64 (SPKI) kept in wrangler.toml. Throws on a placeholder. */
export function publicKeyPem(oneLine: string | undefined): string {
  const b = (oneLine ?? '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  if (!b || b.startsWith('REPLACE_') || !/^[A-Za-z0-9+/]+=*$/.test(b) || b.length < 600)
    throw new Error('BACKUP_PUBLIC_KEY is missing or not a 4096-bit public key');
  return `-----BEGIN PUBLIC KEY-----\n${b.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----\n`;
}

/**
 * How the container starts: the official Node image gets PostgreSQL 17 (client, server for the restore test, contrib)
 * from Alpine's signed packages, the job script (embedded at deploy) is written to /tmp, and the job listens on 8080.
 * The scratch cluster runs as the image's "node" user (uid 1000), because Postgres refuses root.
 */
export const ENTRYPOINT = [
  'sh',
  '-c',
  [
    'set -e',
    'apk add --no-cache postgresql17 postgresql17-client postgresql17-contrib >/tmp/apk.log 2>&1 || ' +
      '{ cat /tmp/apk.log; exit 1; }',
    'PG_BIN=$(dirname "$(ls /usr/libexec/postgresql17/initdb /usr/bin/initdb 2>/dev/null | head -1)")',
    'export PG_BIN',
    'printf %s "$KA_BACKUP_SCRIPT" | base64 -d > /tmp/backup.mjs',
    'exec node /tmp/backup.mjs serve',
  ].join('\n'),
];

export interface JobEnv {
  GAME_DB_URL?: string;
  CMS_DB_URL?: string;
  BACKUP_PUBLIC_KEY?: string;
}

export function containerEnv(env: JobEnv, scriptBase64: string): Record<string, string> {
  return {
    KA_BACKUP_SCRIPT: scriptBase64,
    BACKUP_PUBLIC_KEY: publicKeyPem(env.BACKUP_PUBLIC_KEY),
    SCRATCH_UID: '1000',
    SCRATCH_GID: '1000',
    ...(env.GAME_DB_URL ? { GAME_DB_URL: env.GAME_DB_URL } : {}),
    ...(env.CMS_DB_URL ? { CMS_DB_URL: env.CMS_DB_URL } : {}),
  };
}

/** Which databases tonight's run backs up; a missing URL is itself a failure for the game database. */
export function targetsFor(env: JobEnv): { run: Target[]; missing: Target[] } {
  const run: Target[] = [];
  const missing: Target[] = [];
  if (env.GAME_DB_URL) run.push('game');
  else missing.push('game');
  if (env.CMS_DB_URL) run.push('cms');
  else missing.push('cms');
  return { run, missing };
}

export interface TargetResult {
  target: Target;
  ok: boolean;
  stage: 'config' | 'container' | 'backup' | 'restore-test' | 'upload' | 'verify';
  error?: string;
  bytes?: number;
  tables?: number;
  warnings?: number;
}

/** One line per database for the alert, in Traditional Chinese, no secrets (URLs are never included). */
export function alertText(day: string, results: TargetResult[]): string | null {
  const bad = results.filter((r) => !r.ok);
  if (!bad.length) return null;
  const stage: Record<TargetResult['stage'], string> = {
    config: '設定',
    container: '備份容器',
    backup: '匯出',
    'restore-test': '還原測試',
    upload: '上傳到 R2',
    verify: '上傳後檢查',
  };
  const name: Record<Target, string> = { game: '遊戲資料庫', cms: 'CMS 資料庫' };
  const lines = bad.map((r) => `- ${name[r.target]}：${stage[r.stage]}失敗。${redact(r.error ?? '')}`.trim());
  return [
    `QuizMan 每日備份 ${day} 有 ${bad.length} 項失敗：`,
    ...lines,
    '詳細記錄：Cloudflare → quizman-backup → Logs。',
  ].join('\n');
}

/** Never let a connection string or password reach a log line or an alert. */
export function redact(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgresql://…')
    .replace(/password[=:]\s*\S+/gi, 'password=…')
    .slice(0, 400);
}

/** Discord and Slack both accept this body (Discord reads "content", Slack reads "text"). */
export const alertBody = (text: string) => JSON.stringify({ content: text, text });

/** Hours after the newest backup status before the watchdog alerts (a day plus the catch-up window). */
export const WATCHDOG_STALE_HOURS = 36;

export interface BackupStatus {
  day?: string;
  at?: string;
  runner?: string;
  results?: { target: string; ok: boolean; stage?: string; error?: string }[];
}

/**
 * The watchdog's alert, or null when all is well (BACKUP_MODE=local: the backup runs on the Owner's computer and this
 * Worker only reads status/latest.json). Alerts when there is no status, the newest one is older than
 * WATCHDOG_STALE_HOURS (the computer was off, asleep or the task broke), or its run failed.
 */
export function watchdogText(status: BackupStatus | null, now: number): string | null {
  if (!status?.at)
    return 'QuizMan 每日備份：R2 裡沒有任何備份紀錄（status/latest.json）。請在備份電腦上執行一次本機備份。';
  const hours = Math.floor((now - Date.parse(status.at)) / 3_600_000);
  if (!(hours >= 0) || hours >= WATCHDOG_STALE_HOURS)
    return `QuizMan 每日備份：最新的備份是 ${hours} 小時前（${status.day ?? '?'}）。備份電腦可能關機或排程停了；開機後會自動補做，也可以手動執行一次。`;
  const bad = (status.results ?? []).filter((r) => !r.ok);
  if (!status.results?.length || bad.length)
    return [
      `QuizMan 每日備份 ${status.day ?? ''} 失敗：`,
      ...bad.map((r) => `- ${r.target}：${r.stage ?? ''} ${redact(r.error ?? '')}`.trim()),
    ].join('\n');
  return null;
}
