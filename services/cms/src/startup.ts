/**
 * One start at a time for the Directus container (2026-12-11 incident: two requests passed `!running` while the R2
 * sync was awaited, the second start() threw "cannot be called on a container that is already running", and the
 * uncaught error became Error 1101).
 *
 * Every request in the Durable Object shares one bring-up promise: the R2 sync, the start and the /server/ping
 * readiness wait run once, and `running` is checked again right before start(), with no await in between, as the
 * Cloudflare Containers reference asks. A start that fails releases the promise and backs off, so the next request
 * retries safely. Nothing here logs request headers, environment values or error text that holds a secret.
 *
 * Bounded (Owner report 2026-12-11 22:47 UTC: the page stayed on "waiting for /server/ping"). A container can be
 * `running` with no HTTP server for minutes: on the 12.7.0 image an R2 endpoint that never answers held Directus
 * before listen for 6 minutes, and the licence check and the first install across regions also run before listen.
 * So each start has an overall deadline across all requests (STARTUP_DEADLINE_MS); past it the container is stopped
 * and the start counts as failed. After MAX_START_ATTEMPTS failed starts in a row the CMS is FAILED: it stays down,
 * the page stops refreshing itself, and only the retry button or a configuration change (new fingerprint) starts it
 * again, so an open tab can no longer wake a broken container forever.
 */

import { stopReport } from './lifecycle';

export interface ContainerLike {
  readonly running: boolean;
  start(options?: { enableInternet?: boolean; env?: Record<string, string>; entrypoint?: string[] }): void;
  monitor(): Promise<void>;
  setInactivityTimeout(durationMs: number): Promise<void>;
  destroy(error?: unknown): Promise<void>;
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
  /** Longest a start may take, from start() to the first answer of /server/ping, across all requests. */
  startupDeadlineMs?: number;
  /** Failed starts in a row before the CMS is FAILED and stops starting by itself. */
  maxAttempts?: number;
  /** Keeps the FAILED state across Durable Object restarts (ctx.storage). */
  store?: FailedStore;
  /** Changes when any container setting changes (a fixed secret), so a FAILED state from older settings is dropped. */
  fingerprint?: () => Promise<string>;
  /**
   * Changes with every deploy that changes what the container runs (settings, boot script, image, ka-publish files).
   * A running container started under another one is stopped when the Durable Object adopts it, so the next request
   * starts the new version (2026-12-19: a CMS kept busy by uploads never slept, and two fixes waited for hours).
   */
  deployFingerprint?: () => Promise<string>;
  /** Network checks from the Worker, run beside each start; they only log. */
  diagnose?: () => Promise<void>;
  /**
   * A check that runs before each start and is sure the container would exit (a setting Directus will reject). When
   * it fails the container is not started and the CMS is FAILED at once with its reason: retrying cannot help until
   * the setting changes, and a container started anyway only costs money and says less.
   */
  precheck?: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Command for start() in place of the image's entrypoint (the boot supervisor, container/boot.cjs). */
  entrypoint?: string[];
  /**
   * Reads what the container itself reports while it boots (the boot supervisor's report). Polled in the background
   * from start() until Directus answers; when it says the boot failed, the start counts as failed with that reason at
   * once and the container is stopped, so the real error is kept even when no browser is waiting.
   */
  inspect?: () => Promise<BootInspection | null>;
  /** How often inspect() is polled while booting. */
  inspectEveryMs?: number;
  /**
   * Wakes the Durable Object after `ms` to call tick() (ctx.storage.setAlarm). With it, the boot is followed by
   * alarms, which survive the object being evicted while nobody is waiting; without it, by a loop in this object.
   */
  schedule?: (ms: number) => Promise<void>;
  /** Keeps when the running container started, the failures in a row and the last health check across instances. */
  state?: BootStateStore;
}

/** What survives a Durable Object restart, so the deadline and the failure count do not start over. */
export interface BootState {
  startedAt: number | null;
  readySince: number | null;
  lastPingOkAt: number | null;
  failures: number;
  retryAt: number;
  lastError: string | null;
  /** deployFingerprint of the deploy that started the running container; null or absent: not known */
  startedWith?: string | null;
}

export interface BootStateStore {
  load(): Promise<BootState | null>;
  save(state: BootState): Promise<void>;
}

/** The starter's view of the container, for the boot report endpoint. */
export interface StarterSnapshot {
  running: boolean;
  startedAt: string | null;
  elapsedSec: number | null;
  readySince: string | null;
  lastSuccessfulPingAt: string | null;
  probe: string | null;
  failures: number;
  maxAttempts: number;
  failed: boolean;
  lastError: string | null;
  startupDeadlineSec: number;
}

export type BootInspection = { failed: true; reason: string } | { failed: false };

export interface FailedRecord {
  at: number;
  attempts: number;
  lastError: string | null;
  fingerprint: string | null;
}

export interface FailedStore {
  load(): Promise<FailedRecord | null>;
  save(record: FailedRecord): Promise<void>;
  clear(): Promise<void>;
}

export type NotReadyReason = 'starting' | 'backoff' | 'start_failed' | 'failed';

export type Readiness =
  | { ready: true }
  | {
      ready: false;
      reason: NotReadyReason;
      /** Seconds until the page should ask again; null when it must not (FAILED). */
      retryAfterSec: number | null;
      /** Failed starts in a row so far, and how many make the CMS FAILED. */
      failures: number;
      maxAttempts: number;
      /** Seconds since start() while starting. */
      elapsedSec?: number;
      /** What the last /server/ping saw while starting: no listener yet, an HTTP status, or a timeout. */
      probe?: string | null;
      /** Why the last start failed, with every secret removed. */
      lastError?: string | null;
    };

export const READY_WAIT_MS = 10_000;
export const PING_TIMEOUT_MS = 3_000;
const PING_FIRST_DELAY_MS = 250;
const PING_MAX_DELAY_MS = 2_000;
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;
/**
 * 8 minutes. Measured on the 12.7.0 image: a restart takes about 10 CPU seconds before it listens (about 40 s or more on
 * the Basic instance's 1/4 vCPU) and the first install on an empty database took 115 s with 75 ms each way to the
 * database. A start still silent after this is stuck, not slow.
 */
export const STARTUP_DEADLINE_MS = 8 * 60_000;
export const MAX_START_ATTEMPTS = 3;

/** Wait before the next start after `failures` starts in a row that never answered /server/ping. */
export function startBackoffMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failures - 1));
}

/** Error name and message for a log line, with every secret value replaced and the text cut to 200 characters. */
export function safeError(e: unknown, secrets: string[] = [], max = 200): string {
  let text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  for (const s of secrets) if (s && s.length >= 4) text = text.split(s).join('[redacted]');
  return text.length > max ? `${text.slice(0, max)}…` : text;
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
  private lastError: string | null = null;
  private probe: string | null = null;
  private terminal: FailedRecord | null = null;
  private lastPingOkAt: number | null = null;
  /** When an adopted container first answered, before this object was evicted; confirmed again with a ping. */
  private adoptedReadySince: number | null = null;
  /** deployFingerprint the running container was started with */
  private startedWith: string | null = null;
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
    await this.loadFailed();
    const saved = await this.loadState();
    const c = this.d.container;
    if (saved && !this.terminal) {
      this.failures = saved.failures;
      this.retryAt = saved.retryAt;
      this.lastError = saved.lastError;
    }
    if (!c.running) {
      if (saved?.startedAt) {
        // it stopped while no instance of this object was there to see it (the object had been evicted), most often the
        // idle sleep; said here so the log still shows every stop
        this.d.log({
          event: 'cms_container_stopped_unobserved',
          startedAt: new Date(saved.startedAt).toISOString(),
          lastHealthyAt: saved.lastPingOkAt === null ? null : new Date(saved.lastPingOkAt).toISOString(),
          everReady: saved.readySince !== null,
        });
        await this.saveState({ startedAt: null, readySince: null });
      }
      return;
    }
    if (this.d.deployFingerprint) {
      const now = await this.d.deployFingerprint().catch(() => null);
      // only a container this object did not start itself (none started while the fingerprint was read)
      if (now && saved?.startedWith !== now && this.generation === 0 && c.running) {
        // started by an earlier deploy (or by one that did not record it): stop it, and the next request starts this one
        this.d.log({ event: 'cms_container_outdated', startedWith: saved?.startedWith ? 'another deploy' : 'unknown' });
        // the stop that destroy() causes settles monitor() with an error; nothing else watches this container yet
        c.monitor().catch(() => undefined);
        try {
          await c.destroy();
        } catch (e) {
          this.d.log({ event: 'cms_container_outdated_stop_failed', error: this.safe(e) });
        }
        if (!c.running) {
          this.readySince = null;
          await this.saveState({ startedAt: null, readySince: null, startedWith: null });
          return;
        }
      } else if (now) this.startedWith = now;
    }
    const gen = ++this.generation;
    // the start time of this container, not of this object: the deadline does not start over after an eviction
    this.startedAt = saved?.startedAt ?? this.now();
    this.lastPingOkAt = saved?.lastPingOkAt ?? null;
    this.adoptedReadySince = saved?.readySince ?? null;
    this.watch(gen);
    await this.applyIdleTimeout();
    this.d.log({
      event: 'cms_container_adopted',
      idleMinutes: this.d.idleMinutes,
      runningSeconds: Math.round((this.now() - this.startedAt) / 1000),
      wasReady: saved?.readySince != null,
    });
    // checked again with /server/ping before the first request is forwarded; a boot still under way is followed again
    if (saved?.readySince == null) this.followBoot(gen);
  }

  private async loadState(): Promise<BootState | null> {
    try {
      return (await this.d.state?.load()) ?? null;
    } catch (e) {
      this.d.log({ event: 'cms_boot_state_unreadable', error: this.safe(e) });
      return null;
    }
  }

  private async saveState(change: Partial<BootState> = {}): Promise<void> {
    if (!this.d.state) return;
    const s: BootState = {
      startedAt: this.d.container.running ? this.startedAt : null,
      readySince: this.readySince,
      lastPingOkAt: this.lastPingOkAt,
      failures: this.failures,
      retryAt: this.retryAt,
      lastError: this.lastError,
      startedWith: this.d.container.running ? this.startedWith : null,
      ...change,
    };
    try {
      await this.d.state.save(s);
    } catch (e) {
      this.d.log({ event: 'cms_boot_state_unwritable', error: this.safe(e) });
    }
  }

  /** What the boot report endpoint shows about the container. */
  snapshot(): StarterSnapshot {
    const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
    const running = this.d.container.running;
    return {
      running,
      startedAt: running ? iso(this.startedAt) : null,
      elapsedSec: running && this.startedAt !== null ? Math.round((this.now() - this.startedAt) / 1000) : null,
      readySince: running ? iso(this.readySince) : null,
      lastSuccessfulPingAt: iso(this.lastPingOkAt),
      probe: this.probe,
      failures: this.failures,
      maxAttempts: this.maxAttempts(),
      failed: this.terminal !== null,
      lastError: this.terminal?.lastError ?? this.lastError,
      startupDeadlineSec: Math.round(this.deadlineMs() / 1000),
    };
  }

  /** FAILED from an earlier instance stays FAILED, unless the container settings have changed since. */
  private async loadFailed(): Promise<void> {
    if (!this.d.store) return;
    try {
      const rec = await this.d.store.load();
      if (!rec) return;
      const fp = (await this.d.fingerprint?.()) ?? null;
      if (rec.fingerprint && fp && rec.fingerprint !== fp) {
        await this.d.store.clear();
        this.d.log({ event: 'cms_failed_state_cleared', reason: 'container settings changed' });
        return;
      }
      this.terminal = rec;
      this.failures = rec.attempts;
      this.lastError = rec.lastError;
    } catch (e) {
      this.d.log({ event: 'cms_failed_state_unreadable', error: this.safe(e) });
    }
  }

  /** The retry button: forget the failures and allow the next request to start the container. */
  async retry(): Promise<void> {
    const was = this.terminal;
    this.terminal = null;
    this.failures = 0;
    this.retryAt = 0;
    this.d.log({ event: 'cms_retry_requested', wasFailed: was !== null, lastError: was?.lastError ?? this.lastError });
    try {
      await this.d.store?.clear();
    } catch (e) {
      this.d.log({ event: 'cms_failed_state_unwritable', error: this.safe(e) });
    }
    await this.saveState();
  }

  /** Shared by every concurrent request: at most one bring-up runs at a time. */
  ensureReady(): Promise<Readiness> {
    if (this.d.container.running && this.readySince !== null) return Promise.resolve({ ready: true });
    if (this.terminal && !this.d.container.running) return Promise.resolve(this.notReady('failed'));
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
      if (this.terminal) return this.notReady('failed');
      const wait = this.retryAt - this.now();
      if (wait > 0) return this.notReady('backoff', Math.ceil(wait / 1000));
      if (this.d.precheck) {
        const pre = await this.runPrecheck(this.d.precheck);
        if (!pre.ok) return this.refuseStart(pre.reason);
      }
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
    this.probe = null;
    this.adoptedReadySince = null;
    if (this.d.diagnose) this.d.waitUntil(this.d.diagnose().catch(() => undefined));
    try {
      // check and start in one synchronous step: start() sets running at once, and throws if it is already set
      if (!c.running)
        c.start({
          enableInternet: true,
          env: this.d.startEnv(),
          ...(this.d.entrypoint ? { entrypoint: this.d.entrypoint } : {}),
        });
    } catch (e) {
      if (c.running) {
        // cannot happen while all starts go through this object; logged so the logs show it if it ever does
        this.d.log({ event: 'cms_container_start_conflict', error: this.safe(e) });
        this.watch(gen);
        return true;
      }
      const error = this.safe(e);
      this.d.log({ event: 'cms_container_start_failed', error, failures: this.failures + 1 });
      this.markFailed(gen, `start() failed: ${error}`);
      return false;
    }
    this.startedAt = this.now();
    this.readySince = null;
    this.startedWith = this.d.deployFingerprint ? await this.d.deployFingerprint().catch(() => null) : null;
    this.d.log({
      event: 'cms_container_started',
      idleMinutes: this.d.idleMinutes,
      attempt: this.failures + 1,
      maxAttempts: this.maxAttempts(),
      deadlineSeconds: Math.round(this.deadlineMs() / 1000),
    });
    this.watch(gen);
    this.followBoot(gen);
    await this.applyIdleTimeout();
    await this.saveState();
    return true;
  }

  /** Follows a boot until Directus answers or it fails: by alarms where the object has them, else by a loop. */
  private followBoot(gen: number): void {
    if (this.d.schedule) {
      const schedule = this.d.schedule;
      this.d.waitUntil(
        Promise.resolve()
          .then(() => schedule(this.d.inspectEveryMs ?? 3_000))
          .catch((e) => this.d.log({ event: 'cms_alarm_unset', error: this.safe(e) })),
      );
      return;
    }
    if (this.d.inspect) this.d.waitUntil(this.watchBoot(gen));
  }

  /**
   * One look at a boot under way, from an alarm: the container's own report, one /server/ping and the deadline.
   * Returns true while the boot still needs following (the caller sets the next alarm).
   */
  async tick(): Promise<boolean> {
    const c = this.d.container;
    const gen = this.generation;
    if (!c.running || this.readySince !== null || this.failedGen === gen) return false;
    if (!(await this.checkReport(gen))) return false;
    const probe = await this.ping(c.getTcpPort(this.d.port));
    if (gen !== this.generation || !c.running) return false;
    if (probe === 'ok') {
      this.markReady();
      return false;
    }
    this.noteProbe(probe);
    if (this.startedAt !== null && this.now() - this.startedAt >= this.deadlineMs()) {
      await this.overDeadline(gen);
      return false;
    }
    return true;
  }

  /** Polls the container's own boot report until Directus answers, the container stops or the report says failed. */
  private async watchBoot(gen: number): Promise<void> {
    const c = this.d.container;
    while (gen === this.generation && c.running && this.readySince === null && this.failedGen !== gen) {
      if (!(await this.checkReport(gen))) return;
      if (gen !== this.generation || this.readySince !== null) return;
      await this.sleep(this.d.inspectEveryMs ?? 3_000);
    }
  }

  /** Reads the boot report once. False when the boot is over: the report says it failed (counted, container stopped). */
  private async checkReport(gen: number): Promise<boolean> {
    if (!this.d.inspect) return true;
    let r: BootInspection | null = null;
    try {
      r = await this.d.inspect();
    } catch (e) {
      this.d.log({ event: 'cms_boot_report_unreadable', error: this.safe(e) });
    }
    if (gen !== this.generation || this.readySince !== null) return false;
    if (!r?.failed) return true;
    // the container's sentence runs longer than an error line, so it gets more room; secrets come out either way
    const reason = safeError(r.reason, this.d.secrets?.() ?? [], 600);
    this.d.log({ event: 'cms_boot_failed', reason });
    this.markFailed(gen, reason);
    try {
      await this.d.container.destroy(new Error('the boot report says the boot failed'));
    } catch (e) {
      this.d.log({ event: 'cms_container_destroy_failed', error: this.safe(e) });
    }
    return false;
  }

  private markReady(): void {
    const first = this.readySince === null;
    const resumed = first && this.adoptedReadySince !== null;
    this.lastPingOkAt = this.now();
    // an adopted container that was ready before the eviction keeps its time: not logged as a second start
    this.readySince = resumed ? this.adoptedReadySince : first ? this.lastPingOkAt : this.readySince;
    this.adoptedReadySince = null;
    this.failures = 0;
    this.retryAt = 0;
    this.lastError = null;
    this.probe = null;
    if (first && !resumed && this.startedAt !== null)
      this.d.log({ event: 'cms_container_ready', startupSeconds: Math.round((this.now() - this.startedAt) / 1000) });
    if (first) this.d.waitUntil(this.saveState());
    // the report as it stands once Directus answers: the stored copy then shows the whole start, not a phase on the way
    const inspect = this.d.inspect;
    if (first && inspect) this.d.waitUntil(inspect().catch(() => null));
  }

  /** Whether Directus answers in the container that runs now. */
  get ready(): boolean {
    return this.d.container.running && this.readySince !== null;
  }

  /** Starts the idle time again, for a container that still has work of its own to finish. */
  async extend(): Promise<void> {
    if (this.d.container.running) await this.applyIdleTimeout();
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
    // A container that stopped before Directus ever answered is a failed start; a stop after that (sleep) is not. A
    // clean stop during boot counts too, unless it is the idle timeout of a start nobody waited for.
    if (wasReady) {
      this.failures = 0;
      this.retryAt = 0;
      this.d.waitUntil(this.saveState({ startedAt: null, readySince: null }));
      return;
    }
    const ran = now - (this.startedAt ?? now);
    if (this.failedGen === gen) return; // already counted, with the container's own reason
    if (err !== undefined || ran < this.d.idleMinutes * 60_000) {
      const why = err ?? 'exited without an error';
      this.markFailed(gen, `container stopped after ${Math.round(ran / 1000)} s before Directus answered: ${why}`);
    }
    this.d.waitUntil(this.saveState({ startedAt: null, readySince: null }));
  }

  private async waitReady(): Promise<Readiness> {
    const c = this.d.container;
    const gen = this.generation;
    const port = c.getTcpPort(this.d.port);
    const begun = this.now();
    const deadline = begun + (this.d.readyWaitMs ?? READY_WAIT_MS);
    let delay = PING_FIRST_DELAY_MS;
    for (;;) {
      if (!c.running) return this.failed();
      const probe = await this.ping(port);
      if (probe === 'ok') {
        this.markReady();
        return { ready: true };
      }
      this.noteProbe(probe);
      // a request that waits also reads the container's report, so a boot that failed is seen without an alarm
      if (!(await this.checkReport(gen))) return this.failed();
      if (this.startedAt !== null && this.now() - this.startedAt >= this.deadlineMs()) return this.overDeadline(gen);
      if (this.now() + delay >= deadline) break;
      await this.sleep(delay);
      delay = Math.min(delay * 2, PING_MAX_DELAY_MS);
    }
    this.d.log({ event: 'cms_container_not_ready', waitedMs: this.now() - begun, probe: this.probe });
    return this.notReady('starting', 5);
  }

  /** One /server/ping: 'ok', or what stood in the way, in words safe for a log line. */
  private async ping(port: ReturnType<ContainerLike['getTcpPort']>): Promise<string> {
    try {
      const r = await port.fetch('http://cms/server/ping', {
        signal: AbortSignal.timeout(this.d.pingTimeoutMs ?? PING_TIMEOUT_MS),
      });
      if (!r.ok) {
        await r.body?.cancel();
        return `HTTP ${r.status}`;
      }
      // Directus answers "pong"; a 200 with anything else is not Directus being ready
      const body = (await r.text()).trim();
      return body === 'pong' ? 'ok' : `HTTP 200 without "pong" (${body.slice(0, 40)})`;
    } catch (e) {
      if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'))
        return 'no answer within the ping timeout';
      return `no listener on port ${this.d.port} (${this.safe(e)})`;
    }
  }

  /** Logs each change of what /server/ping sees, so the logs show how far Directus got without one line per poll. */
  private noteProbe(probe: string): void {
    if (probe === this.probe) return;
    this.probe = probe;
    const sinceStartSec = this.startedAt === null ? null : Math.round((this.now() - this.startedAt) / 1000);
    this.d.log({ event: 'cms_container_probe', probe, sinceStartSec });
  }

  private async overDeadline(gen: number): Promise<Readiness> {
    const elapsedSec = Math.round((this.now() - (this.startedAt ?? this.now())) / 1000);
    const why = `Directus did not answer /server/ping within ${elapsedSec} s (last: ${this.probe ?? 'nothing'})`;
    this.d.log({ event: 'cms_container_startup_deadline', elapsedSec, probe: this.probe, attempt: this.failures + 1 });
    // count it before stopping, so the stop that monitor() reports is not counted a second time
    this.markFailed(gen, why);
    this.readySince = null;
    try {
      await this.d.container.destroy(new Error('startup deadline passed'));
    } catch (e) {
      this.d.log({ event: 'cms_container_destroy_failed', error: this.safe(e) });
    }
    return this.terminal ? this.notReady('failed') : this.notReady('start_failed', this.retryWaitSec());
  }

  private failed(): Readiness {
    this.markFailed(this.generation, this.lastError ?? 'container stopped before Directus answered');
    return this.terminal ? this.notReady('failed') : this.notReady('start_failed', this.retryWaitSec());
  }

  private async runPrecheck(
    precheck: () => Promise<{ ok: true } | { ok: false; reason: string }>,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
      return await precheck();
    } catch (e) {
      // a check that breaks says nothing about the settings: start as usual and let Directus report
      this.d.log({ event: 'cms_precheck_error', error: this.safe(e) });
      return { ok: true };
    }
  }

  private refuseStart(reason: string): Readiness {
    this.d.log({ event: 'cms_container_not_started', reason });
    this.failures = this.maxAttempts() - 1;
    this.markFailed(++this.generation, reason);
    return this.notReady('failed');
  }

  private retryWaitSec(): number {
    return Math.ceil(Math.max(1000, this.retryAt - this.now()) / 1000);
  }

  private notReady(reason: NotReadyReason, retryAfterSec: number | null = null): Readiness {
    const base = {
      ready: false as const,
      reason,
      retryAfterSec: reason === 'failed' ? null : retryAfterSec,
      failures: this.failures,
      maxAttempts: this.maxAttempts(),
    };
    if (reason === 'starting')
      return {
        ...base,
        elapsedSec: this.startedAt === null ? 0 : Math.round((this.now() - this.startedAt) / 1000),
        probe: this.probe,
      };
    return { ...base, lastError: this.terminal?.lastError ?? this.lastError };
  }

  private markFailed(gen: number, why?: string): void {
    if (this.failedGen === gen) return;
    this.failedGen = gen;
    this.failures += 1;
    if (why) this.lastError = why;
    if (this.failures < this.maxAttempts()) {
      this.retryAt = this.now() + startBackoffMs(this.failures);
      this.d.waitUntil(this.saveState());
      return;
    }
    this.d.waitUntil(this.saveState());
    const rec: FailedRecord = { at: this.now(), attempts: this.failures, lastError: this.lastError, fingerprint: null };
    this.terminal = rec;
    this.d.log({ event: 'cms_container_failed', attempts: rec.attempts, lastError: rec.lastError });
    const store = this.d.store;
    if (store)
      this.d.waitUntil(
        (async () => {
          rec.fingerprint = (await this.d.fingerprint?.()) ?? null;
          await store.save(rec);
        })().catch((e) => this.d.log({ event: 'cms_failed_state_unwritable', error: this.safe(e) })),
      );
  }

  private maxAttempts(): number {
    return this.d.maxAttempts ?? MAX_START_ATTEMPTS;
  }

  private deadlineMs(): number {
    return this.d.startupDeadlineMs ?? STARTUP_DEADLINE_MS;
  }

  private safe(e: unknown): string {
    return safeError(e, this.d.secrets?.() ?? []);
  }
}
