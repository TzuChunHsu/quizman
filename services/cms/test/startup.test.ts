import { describe, expect, it } from 'vitest';
import { ContainerStarter, safeError, startBackoffMs, type StarterDeps } from '../src/startup';
import { FakeContainer } from './fake-container';

const LICENCE = 'LICENCE-canary-7f3e1b';
const DB_PASSWORD = 'db-password-canary-9a2c';
const ENV = { LICENSE_KEY: LICENCE, DB_PASSWORD, PUBLIC_URL: 'https://cms.example' };

/** A clock that only moves when the code under test sleeps, so a long cold start runs in milliseconds. */
function setup(opts: { bootMs?: number; syncMs?: number; readyWaitMs?: number; syncGate?: Promise<void> } = {}) {
  const clock = { t: Date.parse('2026-12-11T22:00:00Z') };
  const now = () => clock.t;
  const sleep = async (ms: number) => {
    clock.t += ms;
    await new Promise((r) => setTimeout(r, 0));
  };
  const container = new FakeContainer(now, opts.bootMs ?? 0);
  const logs: Record<string, unknown>[] = [];
  const pending: Promise<unknown>[] = [];
  let syncs = 0;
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
    expect(first).toEqual({ ready: false, reason: 'starting', retryAfterSec: 5 });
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
