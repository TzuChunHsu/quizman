/**
 * Container lifecycle settings and the log lines staging uses to measure them (Owner decision 2026-12-11: Basic
 * instance, one instance, sleep after 5 idle minutes, and measure when it really stops).
 */

export const DEFAULT_IDLE_MINUTES = 5;

/** Minutes without traffic before the container stops. CMS_IDLE_MINUTES (1–60) overrides the default of 5. */
export function idleMinutes(raw: string | undefined): number {
  const n = Number(raw);
  if (!raw || !Number.isInteger(n)) return DEFAULT_IDLE_MINUTES;
  return Math.min(60, Math.max(1, n));
}

/** Directus heap ceiling, kept below the Basic instance's 1 GiB so Node fails cleanly before the container is killed. */
export const NODE_HEAP_MB = 768;

export interface StopReport {
  event: 'cms_container_stopped';
  ranSeconds: number;
  /** Seconds from the last request to the stop: compare with idleMinutes × 60 to see the real sleep delay. */
  idleSeconds: number | null;
  idleMinutes: number;
  error: string | null;
}

export function stopReport(
  startedAt: number,
  lastRequestAt: number | null,
  now: number,
  idle: number,
  error: unknown,
): StopReport {
  return {
    event: 'cms_container_stopped',
    ranSeconds: Math.round((now - startedAt) / 1000),
    idleSeconds: lastRequestAt === null ? null : Math.round((now - lastRequestAt) / 1000),
    idleMinutes: idle,
    error: error === undefined || error === null ? null : String(error),
  };
}
