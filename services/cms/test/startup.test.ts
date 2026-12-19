import { describe, expect, it } from 'vitest';
import {
  ContainerStarter,
  STARTUP_DEADLINE_MS,
  safeError,
  startBackoffMs,
  type BootState,
  type BootStateStore,
  type FailedRecord,
  type FailedStore,
  type StarterDeps,
} from '../src/startup';
import { FakeContainer } from './fake-container';

const LICENCE = 'LICENCE-canary-7f3e1b';
const DB_PASSWORD = 'db-password-canary-9a2c';
const ENV = { LICENSE_KEY: LICENCE, DB_PASSWORD, PUBLIC_URL: 'https://cms.example' };

/** A clock that only moves when the code under test sleeps, so a long cold start runs in milliseconds. */
interface SetupOptions {
  /** the deploy fingerprint, mutable so a test can deploy a new version */
  deploy?: { v: string };
  bootMs?: number;
  syncMs?: number;
  readyWaitMs?: number;
  syncGate?: Promise<void>;
  store?: FailedStore;
  fingerprint?: string;
  precheck?: StarterDeps['precheck'];
  inspect?: StarterDeps['inspect'];
  entrypoint?: string[];
  schedule?: StarterDeps['schedule'];
  state?: BootStateStore;
  container?: FakeContainer;
  clock?: { t: number };
}

/** ctx.storage for the FAILED record, shared between "instances" of the Durable Object in a test. */
function memoryStore(): FailedStore & { saved: FailedRecord | null } {
  const box = {
    saved: null as FailedRecord | null,
    load: async () => (box.saved ? { ...box.saved } : null),
    save: async (r: FailedRecord) => void (box.saved = { ...r }),
    clear: async () => void (box.saved = null),
  };
  return box;
}

function setup(opts: SetupOptions = {}) {
  const clock = opts.clock ?? { t: Date.parse('2026-12-11T22:00:00Z') };
  const now = () => clock.t;
  const sleep = async (ms: number) => {
    clock.t += ms;
    await new Promise((r) => setTimeout(r, 0));
  };
  const container = opts.container ?? new FakeContainer(now, opts.bootMs ?? 0);
  const logs: Record<string, unknown>[] = [];
  const pending: Promise<unknown>[] = [];
  let syncs = 0;
  let diagnoses = 0;
  let startEnv: () => Record<string, string> = () => ({ ...ENV });
  const deps: StarterDeps = {
    container,
    port: 8055,
    idleMinutes: 5,
    startEnv: () => startEnv(),
    beforeStart: async () => {
      syncs += 1;
      if (opts.syncGate) await opts.syncGate;
      await sleep(opts.syncMs ?? 300); // the R2 sync: the await the old code raced across
    },
    waitUntil: (p) => pending.push(p),
    log: (l) => logs.push(l),
    secrets: () => [LICENCE, DB_PASSWORD],
    lastRequestAt: () => clock.t,
    now,
    sleep,
    readyWaitMs: opts.readyWaitMs ?? 120_000,
    store: opts.store,
    fingerprint: async () => opts.fingerprint ?? 'settings-v1',
    ...(opts.deploy ? { deployFingerprint: async () => opts.deploy!.v } : {}),
    diagnose: async () => void (diagnoses += 1),
    precheck: opts.precheck,
    inspect: opts.inspect,
    inspectEveryMs: 1_000,
    entrypoint: opts.entrypoint,
    schedule: opts.schedule,
    state: opts.state,
  };
  const starter = new ContainerStarter(deps);
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return {
    clock,
    container,
    logs,
    starter,
    flush,
    syncs: () => syncs,
    diagnoses: () => diagnoses,
    settle: () => Promise.all(pending),
    deps,
    setStartEnv: (f: () => Record<string, string>) => (startEnv = f),
    events: () => logs.map((l) => l.event),
  };
}

describe('container cold start under concurrent requests', () => {
  for (const n of [10, 50, 100]) {
    it(`starts the container once for ${n} requests that arrive together`, async () => {
      const s = setup({ bootMs: 90_000 });
      const results = await Promise.all(Array.from({ length: n }, () => s.starter.ensureReady()));
      expect(results.every((r) => r.ready)).toBe(true);
      expect(s.container.startCalls).toBe(1);
      expect(s.syncs()).toBe(1);
      expect(s.events().filter((e) => e === 'cms_container_started')).toHaveLength(1);
      expect(s.events()).toContain('cms_container_ready');
      expect(s.container.timeouts).toEqual([5 * 60_000]);
    });
  }

  it('also starts once when requests keep arriving while the first start is still booting', async () => {
    const s = setup({ bootMs: 60_000 });
    const first = s.starter.ensureReady();
    await s.flush();
    const later = Array.from({ length: 20 }, () => s.starter.ensureReady());
    const all = await Promise.all([first, ...later]);
    expect(all.every((r) => r.ready)).toBe(true);
    expect(s.container.startCalls).toBe(1);
  });

  it('answers from memory once Directus is ready, without pinging again', async () => {
    const s = setup();
    await s.starter.ensureReady();
    const pings = s.container.pings;
    await Promise.all(Array.from({ length: 50 }, () => s.starter.ensureReady()));
    expect(s.container.pings).toBe(pings);
  });
});

describe('a container that is already running', () => {
  it('is never started again, gets its idle timeout back and is checked with /server/ping', async () => {
    const s = setup();
    s.container.alreadyRunning();
    await s.starter.adopt();
    expect(s.container.timeouts).toEqual([5 * 60_000]);
    const r = await Promise.all(Array.from({ length: 10 }, () => s.starter.ensureReady()));
    expect(r.every((x) => x.ready)).toBe(true);
    expect(s.container.startCalls).toBe(0);
    expect(s.syncs()).toBe(0);
  });

  it('skips start() when the container came up while the R2 sync was running (the 2026-12-11 failure)', async () => {
    let release!: () => void;
    const s = setup({ syncGate: new Promise<void>((r) => (release = r)) });
    const p = s.starter.ensureReady();
    await s.flush();
    expect(s.syncs()).toBe(1); // inside the sync
    s.container.start({ env: {} }); // something else started it meanwhile
    release();
    const r = await p;
    expect(r.ready).toBe(true);
    expect(s.container.startCalls).toBe(1);
    expect(s.events()).toContain('cms_container_start_skipped');
    expect(s.events()).not.toContain('cms_container_start_failed');
  });
});

describe('start failures', () => {
  it('releases the shared start after a failed boot, backs off, then retries', async () => {
    const s = setup({ bootMs: 30_000, readyWaitMs: 10_000 });
    const first = await s.starter.ensureReady(); // still booting after 10 s
    expect(first).toMatchObject({ ready: false, reason: 'starting', retryAfterSec: 5, failures: 0, maxAttempts: 3 });
    s.container.stop(Object.assign(new Error('exit code 1'), { exitCode: 1 }));
    await s.flush();
    expect(s.events()).toContain('cms_container_stopped');

    const during = await s.starter.ensureReady();
    expect(during.ready).toBe(false);
    expect(during).toMatchObject({ reason: 'backoff' });
    expect(s.container.startCalls).toBe(1);

    s.clock.t += startBackoffMs(1);
    s.container.bootMs = 0;
    const again = await s.starter.ensureReady();
    expect(again.ready).toBe(true);
    expect(s.container.startCalls).toBe(2);
  });

  it('turns a start() that throws into a retryable answer and logs why, without the secrets', async () => {
    const s = setup();
    s.container.throwOnStart = new Error(`bad env value ${LICENCE}`);
    const r = await s.starter.ensureReady();
    expect(r).toMatchObject({ ready: false, reason: 'start_failed' });
    const failed = s.logs.find((l) => l.event === 'cms_container_start_failed');
    expect(failed?.error).toBe('Error: bad env value [redacted]');

    s.clock.t += startBackoffMs(1);
    expect((await s.starter.ensureReady()).ready).toBe(true);
    expect(s.container.startCalls).toBe(1);
  });

  it('counts a boot that dies during the readiness wait once, and backs off longer after repeated failures', async () => {
    const s = setup({ bootMs: 30_000, readyWaitMs: 60_000 });
    const p = s.starter.ensureReady();
    await s.flush();
    s.container.stop(new Error('exit code 137'));
    expect(await p).toMatchObject({ ready: false, reason: 'start_failed', retryAfterSec: 2 });
    s.clock.t += startBackoffMs(1);
    const q = s.starter.ensureReady();
    await s.flush();
    s.container.stop(new Error('exit code 137'));
    expect(await q).toMatchObject({ ready: false, reason: 'start_failed', retryAfterSec: 4 });
    expect(startBackoffMs(10)).toBe(60_000);
  });

  it('never leaves the shared start pending when the environment is incomplete', async () => {
    const s = setup();
    s.setStartEnv(() => {
      throw new Error('CMS settings missing: DIRECTUS_LICENSE_KEY');
    });
    expect(await s.starter.ensureReady()).toMatchObject({ ready: false, reason: 'start_failed' });
    expect(s.container.running).toBe(false);
  });
});

describe('sleep and wake', () => {
  it('starts again after the idle stop, with the same licence key and database settings', async () => {
    const s = setup({ bootMs: 45_000 });
    expect((await s.starter.ensureReady()).ready).toBe(true);
    s.container.stop(); // idle timeout: a clean stop
    await s.flush();
    const stopped = s.logs.find((l) => l.event === 'cms_container_stopped');
    expect(stopped).toMatchObject({ everReady: true, error: null, idleMinutes: 5 });

    const woken = await Promise.all(Array.from({ length: 25 }, () => s.starter.ensureReady()));
    expect(woken.every((r) => r.ready)).toBe(true);
    expect(s.container.startCalls).toBe(2);
    expect(s.container.envs[1]).toEqual(s.container.envs[0]);
    expect(s.container.envs[1]?.LICENSE_KEY).toBe(LICENCE);
    expect(s.container.timeouts).toEqual([300_000, 300_000]);
  });

  it('checks Directus again after a forwarded request failed', async () => {
    const s = setup();
    await s.starter.ensureReady();
    s.starter.invalidate();
    const pings = s.container.pings;
    expect((await s.starter.ensureReady()).ready).toBe(true);
    expect(s.container.pings).toBe(pings + 1);
    expect(s.container.startCalls).toBe(1);
  });
});

describe('diagnostic logs', () => {
  it('never contain a secret or the licence key', async () => {
    const s = setup({ bootMs: 30_000, readyWaitMs: 5_000 });
    s.container.throwOnStart = new Error(`password ${DB_PASSWORD} rejected`);
    await s.starter.ensureReady();
    s.clock.t += 2_000;
    await s.starter.ensureReady();
    s.container.stop(new Error(`crash with ${LICENCE}`));
    await s.flush();
    const text = JSON.stringify(s.logs);
    expect(text).not.toContain(LICENCE);
    expect(text).not.toContain(DB_PASSWORD);
    expect(text).toContain('[redacted]');
  });

  it('cuts long error text', () => {
    expect(safeError(new Error('x'.repeat(500))).length).toBeLessThanOrEqual(201);
    expect(safeError('plain', ['plain-but-short'])).toBe('plain');
  });
});

describe('a container that runs but never answers (the 2026-12-11 22:47 report)', () => {
  it('gives up at the overall deadline, stops the container and says why', async () => {
    const s = setup({ bootMs: Infinity, readyWaitMs: 10_000 });
    let r = await s.starter.ensureReady();
    let polls = 0;
    while (r.ready === false && r.reason === 'starting') {
      polls += 1;
      s.clock.t += 5_000; // the page refreshes every 5 s
      r = await s.starter.ensureReady();
    }
    expect(polls).toBeGreaterThan(20); // many refreshes, one container
    expect(s.container.startCalls).toBe(1);
    expect(s.container.destroyCalls).toBe(1);
    expect(r).toMatchObject({ ready: false, reason: 'start_failed', failures: 1 });
    if (r.ready) throw new Error('unreachable');
    expect(r.lastError).toMatch(
      /^Directus did not answer \/server\/ping within 4[89]\d s \(last: no listener on port 8055/,
    );
    const deadline = s.logs.find((l) => l.event === 'cms_container_startup_deadline');
    expect(Number(deadline?.elapsedSec)).toBeGreaterThanOrEqual(STARTUP_DEADLINE_MS / 1000);
    // what ping saw is logged when it changes, not on every poll
    expect(s.logs.filter((l) => l.event === 'cms_container_probe')).toHaveLength(1);
    await s.flush();
    // the stop that destroy() caused is reported but not counted twice
    expect(s.logs.filter((l) => l.event === 'cms_container_stopped')).toHaveLength(1);
    expect((await s.starter.ensureReady()) as { failures: number }).toMatchObject({ reason: 'backoff', failures: 1 });
  });

  it('becomes FAILED after 3 failed starts and stops starting the container, however often the page reloads', async () => {
    const store = memoryStore();
    const s = setup({ bootMs: Infinity, readyWaitMs: 600_000, store });
    for (let i = 1; i <= 3; i++) {
      const r = await s.starter.ensureReady();
      expect(r).toMatchObject({ ready: false, failures: i });
      s.clock.t += 120_000; // past any backoff
    }
    expect(s.container.startCalls).toBe(3);
    for (let i = 0; i < 50; i++) {
      const r = await s.starter.ensureReady();
      expect(r).toMatchObject({ ready: false, reason: 'failed', retryAfterSec: null, failures: 3, maxAttempts: 3 });
      s.clock.t += 60_000;
    }
    expect(s.container.startCalls).toBe(3);
    expect(s.events()).toContain('cms_container_failed');
    await s.settle();
    expect(store.saved).toMatchObject({ attempts: 3, fingerprint: 'settings-v1' });
    expect(store.saved?.lastError).toContain('did not answer /server/ping');
  });

  it('starts again after the retry button, and only then', async () => {
    const store = memoryStore();
    const s = setup({ bootMs: Infinity, readyWaitMs: 600_000, store });
    for (let i = 0; i < 3; i++) {
      await s.starter.ensureReady();
      s.clock.t += 120_000;
    }
    await s.settle();
    expect((await s.starter.ensureReady()) as { reason: string }).toMatchObject({ reason: 'failed' });
    s.container.bootMs = 1_000;
    await s.starter.retry();
    expect(store.saved).toBeNull();
    expect((await s.starter.ensureReady()).ready).toBe(true);
    expect(s.container.startCalls).toBe(4);
    expect(s.logs.find((l) => l.event === 'cms_retry_requested')).toMatchObject({ wasFailed: true });
  });

  it('stays FAILED in a new Durable Object instance, unless the settings changed', async () => {
    const store = memoryStore();
    store.saved = {
      at: 1,
      attempts: 3,
      lastError: 'container stopped after 3 s before Directus answered',
      fingerprint: 'settings-v1',
    };
    const same = setup({ store, fingerprint: 'settings-v1' });
    await same.starter.adopt();
    expect((await same.starter.ensureReady()) as { reason: string }).toMatchObject({
      reason: 'failed',
      lastError: 'container stopped after 3 s before Directus answered',
    });
    expect(same.container.startCalls).toBe(0);

    const fixed = setup({ store, fingerprint: 'settings-v2' });
    await fixed.starter.adopt();
    expect(fixed.events()).toContain('cms_failed_state_cleared');
    expect((await fixed.starter.ensureReady()).ready).toBe(true);
    expect(store.saved).toBeNull();
  });

  it('records why a boot died, with secrets removed, and runs the network checks once per start', async () => {
    const s = setup({ bootMs: 30_000, readyWaitMs: 60_000 });
    const p = s.starter.ensureReady();
    await s.flush();
    s.container.stop(new Error(`Container exited with code 1 (password ${DB_PASSWORD})`));
    const r = await p;
    expect(r).toMatchObject({ reason: 'start_failed', failures: 1 });
    if (r.ready) throw new Error('unreachable');
    expect(r.lastError).toMatch(
      /^container stopped after \d+ s before Directus answered: Error: Container exited with code 1/,
    );
    expect(r.lastError).toContain('[redacted]');
    expect(JSON.stringify(s.logs)).not.toContain(DB_PASSWORD);
    expect(s.diagnoses()).toBe(1);
  });
});

describe('the check before a start (2026-12-11 23:42 report: exit code 1 after 11 s)', () => {
  it('does not start a container that is sure to exit, and is FAILED at once with the reason', async () => {
    const store = memoryStore();
    const s = setup({ store, precheck: async () => ({ ok: false, reason: 'R2 rejected the key' }) });
    const r = await s.starter.ensureReady();
    expect(r).toMatchObject({
      ready: false,
      reason: 'failed',
      retryAfterSec: null,
      failures: 3,
      lastError: 'R2 rejected the key',
    });
    expect(s.container.startCalls).toBe(0);
    expect(s.syncs()).toBe(0);
    expect(s.events()).toContain('cms_container_not_started');
    await s.settle();
    expect(store.saved).toMatchObject({ lastError: 'R2 rejected the key', fingerprint: 'settings-v1' });
    // nothing starts until someone fixes the setting and asks again
    expect((await s.starter.ensureReady()).ready).toBe(false);
    expect(s.container.startCalls).toBe(0);
  });

  it('checks again when retry is pressed and starts once the check passes', async () => {
    let ok = false;
    const s = setup({ precheck: async () => (ok ? { ok: true } : { ok: false, reason: 'R2 rejected the key' }) });
    expect((await s.starter.ensureReady()).ready).toBe(false);
    ok = true;
    s.starter.retry();
    expect((await s.starter.ensureReady()).ready).toBe(true);
    expect(s.container.startCalls).toBe(1);
  });

  it('starts as usual when the check itself breaks', async () => {
    const s = setup({
      precheck: async () => {
        throw new Error(`network down ${DB_PASSWORD}`);
      },
    });
    expect((await s.starter.ensureReady()).ready).toBe(true);
    expect(s.container.startCalls).toBe(1);
    const err = s.logs.find((l) => l.event === 'cms_precheck_error');
    expect(err?.error).toBe('Error: network down [redacted]');
  });
});

describe("the container's own boot report (2026-12-12 00:28 RCA: 0 tables, exit code 1)", () => {
  it('starts with the given entrypoint', async () => {
    const s = setup({ entrypoint: ['node', '-e', 'boot'] });
    await s.starter.ensureReady();
    expect(s.container.entrypoints).toEqual([['node', '-e', 'boot']]);
  });

  it("stops the container once the report says the boot failed, and keeps the container's reason", async () => {
    let reads = 0;
    const s = setup({
      bootMs: 600_000,
      readyWaitMs: 2_000,
      inspect: async () => {
        reads += 1;
        return reads < 3 ? { failed: false } : { failed: true, reason: `cms_db_auth 28P01 for ${DB_PASSWORD}` };
      },
    });
    await s.starter.ensureReady();
    for (let i = 0; i < 20 && s.container.running; i++) await s.flush();
    expect(s.container.running).toBe(false);
    expect(s.container.destroyCalls).toBe(1);
    const r = await s.starter.ensureReady();
    expect(r.ready).toBe(false);
    if (!r.ready) expect(r.lastError).toBe('cms_db_auth 28P01 for [redacted]');
    expect(s.events()).toContain('cms_boot_failed');
    expect(JSON.stringify(s.logs)).not.toContain(DB_PASSWORD);
  });

  it('stops reading the report once Directus answers', async () => {
    let reads = 0;
    const s = setup({
      bootMs: 1_500,
      inspect: async () => (reads++, { failed: false }),
    });
    expect((await s.starter.ensureReady()).ready).toBe(true);
    const after = reads;
    for (let i = 0; i < 10; i++) await s.flush();
    expect(reads).toBe(after);
    expect(s.container.destroyCalls).toBe(0);
  });

  it('carries on when the report cannot be read', async () => {
    const s = setup({
      bootMs: 1_500,
      inspect: async () => {
        throw new Error('port 8056 refused');
      },
    });
    expect((await s.starter.ensureReady()).ready).toBe(true);
    expect(s.container.destroyCalls).toBe(0);
  });
});

/** ctx.storage for the boot state, shared between "instances" of the Durable Object in a test. */
function stateStore(): BootStateStore & { saved: BootState | null } {
  const box = {
    saved: null as BootState | null,
    load: async () => (box.saved ? { ...box.saved } : null),
    save: async (st: BootState) => void (box.saved = { ...st }),
  };
  return box;
}

describe('readiness', () => {
  it('is not a 200 that does not say "pong"', async () => {
    const s = setup({ bootMs: 0, readyWaitMs: 5_000 });
    s.container.pingBody = '<html>proxy page</html>';
    const r = await s.starter.ensureReady();
    expect(r.ready).toBe(false);
    if (!r.ready) expect(r.probe).toContain('without "pong"');
    s.container.pingBody = 'pong';
    expect((await s.starter.ensureReady()).ready).toBe(true);
  });
});

describe('a boot followed across Durable Object instances (alarms and stored state)', () => {
  it('follows the boot by alarms, reads the report on each, and stops once Directus answers', async () => {
    const alarms: number[] = [];
    let reads = 0;
    const s = setup({
      bootMs: 60_000,
      readyWaitMs: 2_000,
      schedule: async (ms) => void alarms.push(ms),
      inspect: async () => (reads++, { failed: false }),
    });
    expect((await s.starter.ensureReady()).ready).toBe(false);
    await s.flush();
    expect(alarms).toHaveLength(1);
    let again = true;
    let ticks = 0;
    while (again && ticks < 100) {
      s.clock.t += 3_000;
      again = await s.starter.tick();
      ticks += 1;
    }
    expect(again).toBe(false);
    expect(ticks).toBeGreaterThan(15);
    expect(ticks).toBeLessThan(25);
    expect(reads).toBeGreaterThan(ticks - 1);
    expect(s.events()).toContain('cms_container_ready');
    // once ready, an alarm does nothing: it never keeps the container awake
    s.clock.t += 3_000;
    expect(await s.starter.tick()).toBe(false);
  });

  it('never wakes a stopped container from an alarm', async () => {
    const s = setup({ schedule: async () => undefined });
    expect(await s.starter.tick()).toBe(false);
    expect(s.container.startCalls).toBe(0);
  });

  it('keeps the start time across an eviction, so the deadline does not start over', async () => {
    const state = stateStore();
    const clock = { t: Date.parse('2026-12-11T22:00:00Z') };
    const first = setup({ clock, bootMs: 10 * 60_000, readyWaitMs: 2_000, state, schedule: async () => undefined });
    expect((await first.starter.ensureReady()).ready).toBe(false);
    await first.flush();
    const started = state.saved?.startedAt;
    expect(started).toBeTypeOf('number');
    // the instance is evicted 6 minutes in; a new one adopts the same running container
    clock.t += 6 * 60_000;
    const second = setup({ clock, container: first.container, state, schedule: async () => undefined });
    await second.starter.adopt();
    expect(second.starter.snapshot().startedAt).toBe(new Date(started ?? 0).toISOString());
    expect(second.starter.snapshot().elapsedSec).toBeGreaterThanOrEqual(6 * 60);
    // 2 more minutes is past the 8-minute deadline counted from the real start, not from the adoption
    let again = true;
    for (let i = 0; i < 60 && again; i++) {
      clock.t += 3_000;
      again = await second.starter.tick();
    }
    expect(again).toBe(false);
    expect(clock.t - (started ?? 0)).toBeLessThan(STARTUP_DEADLINE_MS + 10_000);
    expect(second.events()).toContain('cms_container_startup_deadline');
  });

  it('logs a sleep that happened while the object was evicted, and starts no failure count for it', async () => {
    const state = stateStore();
    const first = setup({ state });
    expect((await first.starter.ensureReady()).ready).toBe(true);
    await first.flush();
    expect(state.saved?.readySince).toBeTypeOf('number');
    // the object is evicted; the container then sleeps with nobody watching its monitor
    const next = setup({ state, container: first.container });
    first.container.running = false;
    await next.starter.adopt();
    const line = next.logs.find((l) => l.event === 'cms_container_stopped_unobserved');
    expect(line).toMatchObject({ everReady: true });
    expect(state.saved?.startedAt).toBeNull();
    expect(next.starter.snapshot().failures).toBe(0);
    expect(next.container.startCalls).toBe(1);
  });

  it('after an eviction, confirms a ready container with a ping without logging a second start', async () => {
    const state = stateStore();
    const clock = { t: Date.parse('2026-12-11T22:00:00Z') };
    const first = setup({ clock, state });
    expect((await first.starter.ensureReady()).ready).toBe(true);
    await first.flush();
    const readySince = first.starter.snapshot().readySince;
    clock.t += 90_000;
    const next = setup({ clock, state, container: first.container });
    await next.starter.adopt();
    expect((await next.starter.ensureReady()).ready).toBe(true);
    expect(next.events()).toContain('cms_container_adopted');
    expect(next.events()).not.toContain('cms_container_ready');
    expect(next.starter.snapshot().readySince).toBe(readySince);
    expect(next.starter.snapshot().failures).toBe(0);
  });

  it('stops a container started by an earlier deploy when the new deploy adopts it, and starts the new one', async () => {
    const state = stateStore();
    const deploy = { v: 'deploy-1' };
    const first = setup({ state, deploy });
    expect((await first.starter.ensureReady()).ready).toBe(true);
    await first.flush();
    expect(state.saved?.startedWith).toBe('deploy-1');
    // the same deploy restarts the object (eviction): the container is kept
    const same = setup({ state, deploy, container: first.container });
    await same.starter.adopt();
    expect(first.container.destroyCalls).toBe(0);
    expect(same.events()).toContain('cms_container_adopted');
    // a new deploy: the old container is stopped and the next request starts the new version
    deploy.v = 'deploy-2';
    const next = setup({ state, deploy, container: first.container });
    await next.starter.adopt();
    expect(first.container.destroyCalls).toBe(1);
    expect(next.logs.find((l) => l.event === 'cms_container_outdated')).toMatchObject({
      startedWith: 'another deploy',
    });
    expect((await next.starter.ensureReady()).ready).toBe(true);
    expect(first.container.startCalls).toBe(2);
    expect(state.saved?.startedWith).toBe('deploy-2');
  });

  it('stops a running container whose deploy is not known (started before deploys were recorded)', async () => {
    const state = stateStore();
    const first = setup({ state });
    expect((await first.starter.ensureReady()).ready).toBe(true);
    await first.flush();
    expect(state.saved?.startedWith ?? null).toBeNull();
    const next = setup({ state, deploy: { v: 'deploy-1' }, container: first.container });
    await next.starter.adopt();
    expect(first.container.destroyCalls).toBe(1);
    expect(next.logs.find((l) => l.event === 'cms_container_outdated')).toMatchObject({ startedWith: 'unknown' });
  });

  it('keeps the failure count across an eviction', async () => {
    const state = stateStore();
    const store = memoryStore();
    const s = setup({ state, store });
    s.container.throwOnStart = new Error('no capacity');
    await s.starter.ensureReady();
    await s.flush();
    expect(state.saved?.failures).toBe(1);
    const next = setup({ state, store, container: s.container });
    await next.starter.adopt();
    expect(next.starter.snapshot().failures).toBe(1);
  });
});
