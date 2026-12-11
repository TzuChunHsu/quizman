/**
 * One start at a time for the Directus container (2026-12-11 incident: two requests passed `!running` while the R2
 * sync was awaited, the second start() threw "cannot be called on a container that is already running", and the
 * uncaught error became Error 1101).
 *
 * Every request in the Durable Object shares one bring-up promise: the R2 sync, the start and the /server/ping
 * readiness wait run once, and `running` is checked again right before start(), with no await in between, as the
 * Cloudflare Containers reference asks. A start that fails releases the promise and backs off, so the next request
 * retries safely. Nothing here logs request headers, environment values or error text that holds a secret.
 */

import { stopReport } from './lifecycle';

export interface ContainerLike {
  readonly running: boolean;
  start(options?: { enableInternet?: boolean; env?: Record<string, string> }): void;
  monitor(): Promise<void>;
  setInactivityTimeout(durationMs: number): Promise<void>;
  getTcpPort(port: number): { fetch(input: string, init?: RequestInit): Promise<Response> };
}

export interface StarterDeps {
  container: ContainerLike;
  /** Directus port inside the container. */
  port: number;
  idleMinutes: number;
  /** Environment for start(); throws when a setting is missing. */
  startEnv: () => Record<string, string>;
  /** Runs before each start (the R2 extension sync). Must not throw; it logs its own failure. */
  beforeStart: () => Promise<void>;
  waitUntil: (p: Promise<unknown>) => void;
  log: (line: Record<string, unknown>) => void;
  /** Values that must never appear in a log line (secrets, the licence key). */
  secrets?: () => string[];
  lastRequestAt?: () => number | null;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** How long one request waits for /server/ping before it gets the "starting" page. */
  readyWaitMs?: number;
  pingTimeoutMs?: number;
}

export type Readiness =
  | { ready: true }
  | { ready: false; reason: 'starting' | 'backoff' | 'start_failed'; retryAfterSec: number };

export const READY_WAIT_MS = 10_000;
export const PING_TIMEOUT_MS = 3_000;
const PING_FIRST_DELAY_MS = 250;
const PING_MAX_DELAY_MS = 2_000;
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;

/** Wait before the next start after `failures` starts in a row that never answered /server/ping. */
export function startBackoffMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failures - 1));
}

/** Error name and message for a log line, with every secret value replaced and the text cut to 200 characters. */
export function safeError(e: unknown, secrets: string[] = []): string {
  let text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  for (const s of secrets) if (s && s.length >= 4) text = text.split(s).join('[redacted]');
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

export class ContainerStarter {
  private inflight: Promise<Readiness> | null = null;
  /** Set once /server/ping answered for the container that is running now; cleared when it stops. */
  private readySince: number | null = null;
  private startedAt: number | null = null;
  private failures = 0;
  private retryAt = 0;
  private generation = 0;
  /** The start attempt last counted as failed, so a failure seen twice (monitor and ping loop) counts once. */
  private failedGen = -1;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly d: StarterDeps) {
    this.now = d.now ?? Date.now;
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /**
   * Call once when the Durable Object starts. The inactivity timeout and monitor() do not survive a Durable Object
   * restart, so a container that is already running gets them again here; without the timeout it would stop as soon
   * as the object goes idle.
   */
  async adopt(): Promise<void> {
    const c = this.d.container;
    if (!c.running) return;
    const gen = ++this.generation;
    this.startedAt = this.now();
    this.watch(gen);
    await this.applyIdleTimeout();
    this.d.log({ event: 'cms_container_adopted', idleMinutes: this.d.idleMinutes });
  }

  /** Shared by every concurrent request: at most one bring-up runs at a time. */
  ensureReady(): Promise<Readiness> {
    if (this.d.container.running && this.readySince !== null) return Promise.resolve({ ready: true });
    if (!this.inflight) {
      this.inflight = this.bringUp().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  /** A forwarded request failed: check /server/ping again before the next one. */
  invalidate(): void {
    this.readySince = null;
  }

  private async bringUp(): Promise<Readiness> {
    const c = this.d.container;
    if (!c.running) {
      const wait = this.retryAt - this.now();
      if (wait > 0) return { ready: false, reason: 'backoff', retryAfterSec: Math.ceil(wait / 1000) };
      await this.d.beforeStart();
      // checked again after the await: something else may have started the container during the sync
      if (c.running) this.d.log({ event: 'cms_container_start_skipped', reason: 'already running after sync' });
      else if (!(await this.startOnce())) return this.failed();
    }
    return this.waitReady();
  }

  private async startOnce(): Promise<boolean> {
    const c = this.d.container;
    const gen = ++this.generation;
    try {
      // check and start in one synchronous step: start() sets running at once, and throws if it is already set
      if (!c.running) c.start({ enableInternet: true, env: this.d.startEnv() });
    } catch (e) {
      if (c.running) {
        // cannot happen while all starts go through this object; logged so the logs show it if it ever does
        this.d.log({ event: 'cms_container_start_conflict', error: this.safe(e) });
        this.watch(gen);
        return true;
      }
      this.markFailed(gen);
      this.d.log({ event: 'cms_container_start_failed', error: this.safe(e), failures: this.failures });
      return false;
    }
    this.startedAt = this.now();
    this.readySince = null;
    this.d.log({ event: 'cms_container_started', idleMinutes: this.d.idleMinutes });
    this.watch(gen);
    await this.applyIdleTimeout();
    return true;
  }

  private async applyIdleTimeout(): Promise<void> {
    try {
      await this.d.container.setInactivityTimeout(this.d.idleMinutes * 60_000);
    } catch (e) {
      this.d.log({ event: 'cms_inactivity_timeout_failed', error: this.safe(e) });
    }
  }

  private watch(gen: number): void {
    const settle = (error?: unknown) => this.onStop(gen, error);
    this.d.waitUntil(this.d.container.monitor().then(() => settle(), settle));
  }

  private onStop(gen: number, error?: unknown): void {
    if (gen !== this.generation) return;
    const wasReady = this.readySince !== null;
    this.readySince = null;
    const now = this.now();
    const err = error === undefined || error === null ? undefined : this.safe(error);
    this.d.log({
      ...stopReport(this.startedAt ?? now, this.d.lastRequestAt?.() ?? null, now, this.d.idleMinutes, err),
      everReady: wasReady,
    });
    // a container that stopped before Directus ever answered is a failed start; a stop after that (sleep) is not
    if (wasReady) {
      this.failures = 0;
      this.retryAt = 0;
    } else if (error !== undefined && error !== null) {
      this.markFailed(gen);
    }
  }

  private async waitReady(): Promise<Readiness> {
    const c = this.d.container;
    const port = c.getTcpPort(this.d.port);
    const begun = this.now();
    const deadline = begun + (this.d.readyWaitMs ?? READY_WAIT_MS);
    let delay = PING_FIRST_DELAY_MS;
    let lastStatus: number | null = null;
    let lastError: string | null = null;
    for (;;) {
      if (!c.running) return this.failed();
      try {
        const r = await port.fetch('http://cms/server/ping', {
          signal: AbortSignal.timeout(this.d.pingTimeoutMs ?? PING_TIMEOUT_MS),
        });
        await r.body?.cancel();
        if (r.ok) {
          const first = this.readySince === null;
          this.readySince = this.now();
          this.failures = 0;
          this.retryAt = 0;
          if (first && this.startedAt !== null)
            this.d.log({
              event: 'cms_container_ready',
              startupSeconds: Math.round((this.now() - this.startedAt) / 1000),
            });
          return { ready: true };
        }
        lastStatus = r.status;
      } catch (e) {
        lastError = e instanceof Error ? e.name : 'Error';
      }
      if (this.now() + delay >= deadline) break;
      await this.sleep(delay);
      delay = Math.min(delay * 2, PING_MAX_DELAY_MS);
    }
    this.d.log({ event: 'cms_container_not_ready', waitedMs: this.now() - begun, lastStatus, lastError });
    return { ready: false, reason: 'starting', retryAfterSec: 5 };
  }

  private failed(): Readiness {
    this.markFailed(this.generation);
    const wait = Math.max(1000, this.retryAt - this.now());
    return { ready: false, reason: 'start_failed', retryAfterSec: Math.ceil(wait / 1000) };
  }

  private markFailed(gen: number): void {
    if (this.failedGen === gen) return;
    this.failedGen = gen;
    this.failures += 1;
    this.retryAt = this.now() + startBackoffMs(this.failures);
  }

  private safe(e: unknown): string {
    return safeError(e, this.d.secrets?.() ?? []);
  }
}
