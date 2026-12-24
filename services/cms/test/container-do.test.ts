import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, {
  DirectusContainer,
  deployFingerprint,
  secretValues,
  settingsFingerprint,
  type Env,
} from '../src/index';
import { IMAGE } from '../src/image';
import { FakeContainer } from './fake-container';

const LICENCE = 'LICENCE-canary-41d0aa';

function env(extra: Partial<Env> = {}): Env {
  return {
    PUBLIC_URL: 'https://quizman-cms.example.workers.dev',
    R2_ACCOUNT_ID: 'a'.repeat(32),
    CMS_BUCKET: 'quizman-cms-media',
    KA_API_URL: 'https://quizman-api.example.workers.dev',
    CMS_DB_HOST: 'db.example.supabase.co',
    CMS_DB_NAME: 'postgres',
    CMS_DB_USER: 'postgres',
    DIRECTUS_KEY: 'k'.repeat(48),
    DIRECTUS_SECRET: 's'.repeat(48),
    CMS_DB_PASSWORD: 'p'.repeat(48),
    CMS_DB_SSL_CA: `-----BEGIN CERTIFICATE-----\n${'QUJD'.repeat(16)}\n-----END CERTIFICATE-----\n`,
    CMS_R2_ACCESS_KEY_ID: 'r'.repeat(32),
    CMS_R2_SECRET_ACCESS_KEY: 'x'.repeat(64),
    KA_PUBLISH_SIGNING_SECRET: 'h'.repeat(48),
    DIRECTUS_LICENSE_KEY: LICENCE,
    ACCESS_TEAM_DOMAIN: 'https://quizman.cloudflareaccess.com',
    ACCESS_AUD: 'aud-tag',
    CMS_IDLE_MINUTES: '5',
    CMS: {
      idFromName: () => {
        throw new Error('the Durable Object must not be reached without Access');
      },
    } as unknown as Env['CMS'],
    ...extra,
  };
}

/** An R2 bucket whose calls take a few milliseconds, so the extension sync really yields like it does in production. */
function slowBucket(): R2Bucket {
  const wait = () => new Promise((r) => setTimeout(r, 5));
  return {
    list: async () => (await wait(), { objects: [], truncated: false, delimitedPrefixes: [] }),
    head: async () => (await wait(), null),
    put: async () => (await wait(), null),
    delete: async () => void (await wait()),
  } as unknown as R2Bucket;
}

/** ctx.storage as far as the CMS uses it: one key that survives a new Durable Object instance. */
export function memoryStorage(map = new Map<string, unknown>()) {
  const s = {
    map,
    alarm: null as number | null,
    get: async (k: string) => map.get(k),
    put: async (k: string, v: unknown) => void map.set(k, structuredClone(v)),
    delete: async (k: string) => map.delete(k),
    setAlarm: async (t: number) => void (s.alarm = t),
    getAlarm: async () => s.alarm,
    deleteAlarm: async () => void (s.alarm = null),
  };
  return s;
}

function durableObject(container: FakeContainer | undefined, e: Env, storage = memoryStorage()) {
  const waits: Promise<unknown>[] = [];
  const ctx = {
    container,
    storage,
    waitUntil: (p: Promise<unknown>) => waits.push(p),
    blockConcurrencyWhile: <T>(f: () => Promise<T>) => f(),
  } as unknown as DurableObjectState;
  return new DirectusContainer(ctx, e);
}

const page = (path = '/admin') => new Request(`https://quizman-cms.example.workers.dev${path}`);

const fetched: string[] = [];
let logged: string[] = [];
// Only drain preflight work. Other waitUntil tasks monitor the lifetime of the container.
const diagnostics: Promise<void>[] = [];
async function drainDiagnostics() {
  while (diagnostics.length) await Promise.all(diagnostics.splice(0));
}
beforeEach(() => {
  const prototype = DirectusContainer.prototype as unknown as { diagnose(): Promise<void> };
  const diagnose = prototype.diagnose;
  vi.spyOn(prototype, 'diagnose').mockImplementation(function (this: DirectusContainer) {
    const task = diagnose.call(this);
    diagnostics.push(task);
    return task;
  });
  fetched.length = 0;
  logged = [];
  // the network checks call fetch(); keep them off the network and record what they asked for
  vi.stubGlobal('fetch', async (input: string) => (fetched.push(String(input)), new Response(null, { status: 403 })));
  vi.spyOn(console, 'log').mockImplementation((l: string) => void logged.push(l));
  vi.spyOn(console, 'error').mockImplementation((l: string) => void logged.push(l));
});
afterEach(async () => {
  try {
    await drainDiagnostics();
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

const settle = () => new Promise((r) => setTimeout(r, 20));

describe('CMS Durable Object', () => {
  it('serves 100 requests that arrive at a sleeping CMS with one container start and no Error 1101', async () => {
    const container = new FakeContainer(Date.now);
    const d = durableObject(container, env({ CMS_FILES: slowBucket() }));
    const responses = await Promise.all(Array.from({ length: 100 }, (_, i) => d.fetch(page(`/items/${i}`))));
    expect(responses.map((r) => r.status)).toEqual(Array(100).fill(200));
    expect(container.startCalls).toBe(1);
    expect(container.forwarded).toHaveLength(100);
    expect(container.envs[0]?.LICENSE_KEY).toBe(LICENCE);
    expect(container.timeouts).toEqual([300_000]);
  });

  it('answers with a retryable page, not an exception, when start() fails', async () => {
    const container = new FakeContainer(Date.now);
    container.throwOnStart = new Error('container failed to start');
    const d = durableObject(container, env());
    const r = await d.fetch(page());
    expect(r.status).toBe(503);
    expect(r.headers.get('retry-after')).toBe('2');
    const html = await r.text();
    expect(html).toContain('容器沒有啟動成功');
    expect(html).toContain('start() failed: Error: container failed to start');
    expect(html).toContain('http-equiv="refresh"');
  });

  it('answers with a retryable page when a forwarded request is cut off, and checks Directus again next time', async () => {
    const container = new FakeContainer(Date.now);
    const d = durableObject(container, env());
    expect((await d.fetch(page())).status).toBe(200);
    container.stop();
    const r = await d.fetch(page());
    expect([200, 503]).toContain(r.status); // the container either restarted or the page asks to retry
    expect(container.startCalls).toBeLessThanOrEqual(2);
  });

  it('gives a running container back its idle timeout when the Durable Object restarts', async () => {
    const container = new FakeContainer(Date.now);
    container.alreadyRunning();
    // started by this same deploy
    const storage = memoryStorage();
    await storage.put('cms_boot_state', {
      startedAt: Date.now(),
      readySince: null,
      lastPingOkAt: null,
      failures: 0,
      retryAt: 0,
      lastError: null,
      startedWith: await deployFingerprint(env()),
    });
    durableObject(container, env(), storage);
    // adopt() reads the deploy fingerprint (a digest) first
    for (let i = 0; i < 100 && !container.timeouts.length; i++) await new Promise((r) => setTimeout(r, 10));
    expect(container.timeouts).toEqual([300_000]);
    expect(container.startCalls).toBe(0);
    expect(container.destroyCalls).toBe(0);
  });

  it('stops a running container from an earlier deploy when the Durable Object restarts after a deploy', async () => {
    const container = new FakeContainer(Date.now);
    container.alreadyRunning();
    const storage = memoryStorage();
    await storage.put('cms_boot_state', {
      startedAt: Date.now(),
      readySince: Date.now(),
      lastPingOkAt: null,
      failures: 0,
      retryAt: 0,
      lastError: null,
      startedWith: 'an-older-deploy',
    });
    const d = durableObject(container, env(), storage);
    for (let i = 0; i < 100 && !container.destroyCalls; i++) await new Promise((r) => setTimeout(r, 10));
    expect(container.destroyCalls).toBe(1);
    expect((await d.fetch(page())).status).toBe(200);
    expect(container.startCalls).toBe(1);
  });

  it('reports a missing container binding instead of throwing', async () => {
    const r = await durableObject(undefined, env()).fetch(page());
    expect(r.status).toBe(500);
  });

  it('lists every secret value so logs can remove them', () => {
    const values = secretValues(env());
    expect(values).toContain(LICENCE);
    expect(values).toContain('p'.repeat(48));
    expect(values).not.toContain('postgres');
  });
});

describe('CMS after repeated failed starts', () => {
  async function failThreeTimes(storage = memoryStorage()) {
    const container = new FakeContainer(Date.now);
    const d = durableObject(container, env(), storage);
    for (let i = 0; i < 3; i++) {
      container.throwOnStart = new Error('container failed to start');
      await d.fetch(page());
      // skip the backoff the way time would
      (d as unknown as { starter: { retryAt: number } }).starter.retryAt = 0;
    }
    await settle();
    return { container, d, storage };
  }

  it('shows a page that no longer refreshes itself, with the reason and a retry button', async () => {
    const { container, d, storage } = await failThreeTimes();
    const r = await d.fetch(page());
    expect(r.status).toBe(503);
    expect(r.headers.get('retry-after')).toBeNull();
    const html = await r.text();
    expect(html).not.toContain('http-equiv="refresh"');
    expect(html).toContain('連續失敗 3 / 3 次');
    expect(html).toContain('start() failed: Error: container failed to start');
    expect(html).toContain('<form method="post" action="/__cms/retry">');
    expect(container.startCalls).toBe(0);
    expect(storage.map.get('cms_failed')).toMatchObject({ attempts: 3, fingerprint: await settingsFingerprint(env()) });
  });

  it('starts again after the retry button is pressed, and refuses a retry posted from another site', async () => {
    const { container, d, storage } = await failThreeTimes();
    const foreign = await d.fetch(
      new Request('https://quizman-cms.example.workers.dev/__cms/retry', {
        method: 'POST',
        headers: { origin: 'https://evil.example' },
      }),
    );
    expect(foreign.status).toBe(403);
    expect(storage.map.has('cms_failed')).toBe(true);
    const r = await d.fetch(
      new Request('https://quizman-cms.example.workers.dev/__cms/retry', {
        method: 'POST',
        headers: { origin: 'https://quizman-cms.example.workers.dev' },
      }),
    );
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/');
    expect(storage.map.has('cms_failed')).toBe(false);
    expect((await d.fetch(page())).status).toBe(200);
    expect(container.startCalls).toBe(1);
  });

  it('stays FAILED in a new Durable Object instance with the same settings, and tries again after a setting changes', async () => {
    const { storage } = await failThreeTimes();
    const again = new FakeContainer(Date.now);
    const d2 = durableObject(again, env(), storage);
    await settle();
    expect((await d2.fetch(page())).status).toBe(503);
    expect(again.startCalls).toBe(0);

    const fixed = new FakeContainer(Date.now);
    const d3 = durableObject(fixed, env({ CMS_DB_PASSWORD: 'q'.repeat(48) }), storage);
    await settle();
    expect((await d3.fetch(page())).status).toBe(200);
    expect(fixed.startCalls).toBe(1);
  });

  it('logs the database, R2 and licence checks at each start without a secret', async () => {
    const container = new FakeContainer(Date.now);
    const d = durableObject(
      container,
      env({ CMS_DB_SSL_CA: `-----BEGIN CERTIFICATE----- ${'QUJD'.repeat(40)} -----END CERTIFICATE-----` }),
    );
    await d.fetch(page());
    await drainDiagnostics();
    const lines = logged.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.find((l) => l.event === 'cms_preflight_db_ca')).toEqual({
      event: 'cms_preflight_db_ca',
      verify: true,
      certificates: 1,
      repaired: true,
    });
    expect(lines.find((l) => l.event === 'cms_preflight_database')).toMatchObject({
      host: 'db.example.supabase.co',
      port: 5432,
    });
    expect(
      lines
        .filter((l) => l.event === 'cms_preflight_http')
        .map((l) => l.target)
        .sort(),
    ).toEqual(['licensing.directus.com']);
    expect(lines.find((l) => l.event === 'cms_preflight_r2_key')).toMatchObject({ verdict: 'inconclusive' });
    expect(fetched.sort()).toEqual([
      'https://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r2.cloudflarestorage.com/quizman-cms-media?list-type=2&max-keys=1&prefix=extensions%2F',
      'https://licensing.directus.com/',
    ]);
    for (const secret of secretValues(env())) expect(logged.join('\n')).not.toContain(secret);
  });
});

describe('CMS Worker entry', () => {
  it('still requires Cloudflare Access before anything reaches the container', async () => {
    const none = await worker.fetch(page(), env());
    expect(none.status).toBe(401);
    const forged = await worker.fetch(
      new Request('https://quizman-cms.example.workers.dev/admin', { headers: { 'Cf-Access-Jwt-Assertion': 'a.b.c' } }),
      env(),
    );
    expect(forged.status).toBe(401);
    expect(await forged.text()).not.toContain('a.b.c');
  });
});

describe('CMS with an R2 key that R2 refuses', () => {
  const denied = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match the signature you provided.</Message></Error>`;

  // On an empty database Directus installs before it reads R2 (see docs/CMS_RUNTIME_ROOT_CAUSE.md, Case D), so a
  // refused key is reported, never a reason to keep the container from starting.
  it('still starts the container, and stores and logs the refusal without the key', async () => {
    vi.stubGlobal('fetch', async (input: string) => {
      fetched.push(String(input));
      return String(input).includes('r2.cloudflarestorage.com')
        ? new Response(denied, { status: 403 })
        : new Response(null, { status: 200 });
    });
    const container = new FakeContainer(Date.now);
    const storage = memoryStorage();
    const d = durableObject(container, env(), storage);
    expect((await d.fetch(page())).status).toBe(200);
    await drainDiagnostics();
    expect(container.startCalls).toBe(1);
    const stored = { verdict: 'rejected', op: 'list', status: 403, code: 'SignatureDoesNotMatch' };
    expect(storage.map.get('cms_r2_check')).toMatchObject(stored);
    const json = await (await d.fetch(page('/__cms/boot-report'))).json();
    expect(json).toMatchObject({ r2Check: stored });
    const lines = logged.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.find((l) => l.event === 'cms_preflight_r2_key')).toMatchObject({ verdict: 'rejected' });
    for (const secret of secretValues(env())) {
      expect(logged.join('\n')).not.toContain(secret);
      expect(JSON.stringify(json)).not.toContain(secret);
    }
  });
});

const goodStages = [
  { stage: 'cms_db_ca', status: 'pass', certificates: 1 },
  { stage: 'cms_db_dns', status: 'pass', addresses: 1 },
  { stage: 'cms_db_tcp', status: 'pass' },
  { stage: 'cms_db_tls', status: 'pass', authorized: true },
];

function bootReport(over: Record<string, unknown> = {}) {
  return {
    version: 1,
    bootId: 'boot-1',
    startedAt: '2026-12-12T00:00:00.000Z',
    state: 'checking',
    phase: 'cms_db_auth',
    stages: goodStages,
    bootstrap: { phase: null, exitCode: null, signal: null, seconds: null, error: null, errorCode: null, lines: [] },
    directusTables: null,
    ...over,
  };
}

describe('CMS boot report', () => {
  it('starts the container through the boot supervisor', async () => {
    const container = new FakeContainer(Date.now);
    await durableObject(container, env()).fetch(page());
    const ep = container.entrypoints[0];
    expect(ep?.slice(0, 2)).toEqual(['node', '-e']);
    expect(ep?.[2]).toContain('/report');
    expect(ep?.[2]).toContain('cli.js');
  });

  it("turns a failed boot into a stopped container with the container's own reason, and no secret", async () => {
    vi.stubGlobal('fetch', async (input: string) =>
      String(input).includes('r2.cloudflarestorage.com')
        ? new Response('<Error><Code>InvalidAccessKeyId</Code></Error>', { status: 403 })
        : new Response(null, { status: 200 }),
    );
    const container = new FakeContainer(Date.now, 60_000);
    const pass = env().CMS_DB_PASSWORD;
    container.report = bootReport({
      state: 'failed',
      phase: 'bootstrap',
      stages: [
        ...goodStages,
        { stage: 'cms_db_auth', status: 'fail', code: '28P01', message: `password authentication failed (${pass})` },
        { stage: 'cms_bootstrap', status: 'fail', code: '28P01' },
      ],
      bootstrap: {
        phase: 'cli_init',
        exitCode: 1,
        signal: null,
        seconds: 21.7,
        error: 'error: password authentication failed for user "postgres"',
        errorCode: '28P01',
        lines: ['[redacted]', 'error: password authentication failed for user "postgres"'],
      },
      directusTables: 0,
    });
    const storage = memoryStorage();
    const d = durableObject(container, env(), storage);
    await settle(); // blockConcurrencyWhile(adopt) holds requests back in the runtime; the stub does not
    await d.fetch(page());
    await settle();
    // The R2 key check runs in waitUntil; wait for it instead of a fixed delay, which loses the race on a busy runner.
    await drainDiagnostics();
    expect(container.destroyCalls).toBe(1);
    expect(container.running).toBe(false);
    const r = await d.fetch(page());
    expect(r.status).toBe(503);
    const html = await r.text();
    expect(html).toContain('資料庫檢查在「資料庫登入」失敗：28P01');
    expect(html).toContain('Directus bootstrap 在「載入 Directus CLI');
    expect(html).toContain('以代碼 1 退出');
    expect(html).toContain('<td>資料庫登入</td><td>失敗</td><td>28P01</td>');
    expect(html).toContain('資料庫內 directus_ 資料表 0 張');
    expect(html).toContain('/__cms/boot-report');
    expect(html).toContain('R2 金鑰檢查：被拒絕：list InvalidAccessKeyId');
    const lines = logged.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.filter((l) => l.event === 'cms_db_auth')).toHaveLength(1);
    expect(lines.find((l) => l.event === 'cms_db_auth')).toMatchObject({ status: 'fail', code: '28P01' });
    expect(lines.find((l) => l.event === 'cms_boot_failed')).toBeDefined();
    const json = (await (await d.fetch(page('/__cms/boot-report'))).json()) as {
      bootReport: {
        stale: boolean;
        bootstrapExitCode: number;
        report: { stages: { stage: string }[]; bootstrap: { exitCode: number } };
      };
    };
    expect(json.bootReport.bootstrapExitCode).toBe(1);
    expect(json.bootReport.stale).toBe(true); // the container is stopped: its last report, not a live one
    expect(json.bootReport.report.stages.map((s) => s.stage)).toContain('cms_db_auth');
    for (const secret of secretValues(env())) {
      expect(logged.join('\n')).not.toContain(secret);
      expect(html).not.toContain(secret);
      expect(JSON.stringify(json)).not.toContain(secret);
    }
  });

  it('logs each stage of a boot once, however often the report is read', async () => {
    const container = new FakeContainer(Date.now);
    container.report = bootReport({ state: 'running', phase: 'running' });
    const d = durableObject(container, env());
    expect((await d.fetch(page())).status).toBe(200);
    await settle();
    container.stop(); // sleeps, and the next request starts it again while the same boot report is still served
    expect((await d.fetch(page())).status).toBe(200);
    await settle();
    expect(container.startCalls).toBe(2);
    expect(container.destroyCalls).toBe(0);
    const lines = logged.map((l) => JSON.parse(l) as Record<string, unknown>);
    for (const s of goodStages) expect(lines.filter((l) => l.event === s.stage)).toHaveLength(1);
  });

  it('answers the report path with nothing stored yet, without starting the container', async () => {
    const container = new FakeContainer(Date.now);
    const r = await durableObject(container, env()).fetch(page('/__cms/boot-report'));
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toMatchObject({ bootReport: null, previousBootReport: null, r2Check: null });
    expect(container.startCalls).toBe(0);
  });
});

describe('CMS boot report endpoint (2026-12-12 audit: tie a report to a deploy, a boot and its age)', () => {
  const COMMIT = 'a'.repeat(40);
  const meta = { id: '68d0e522-a014-4163-9922-4ebd5171ca6a', tag: '', timestamp: '2026-12-12T03:00:00Z' };

  it('names the deploy, the commit and the image, and reads a running container live', async () => {
    const container = new FakeContainer(Date.now);
    container.report = bootReport({
      version: 2,
      bootId: 'boot-live',
      state: 'ready',
      phase: 'application_ready',
      updatedAt: '2026-12-12T03:01:00.000Z',
      uptimeSeconds: 70,
      image: { directusVersion: '12.7.0', entrypointSha256: IMAGE.entrypointSha256, node: 'v26.13.1' },
      server: {
        pm2Exits: [],
        events: [],
        exitCode: null,
        signal: null,
        listeningAt: null,
        readyAt: null,
        lastPing: null,
        lastSuccessfulPingAt: '2026-12-12T03:01:00.000Z',
        error: null,
        errorCode: null,
        licence: null,
      },
      bootstrap: { phase: 'done', exitCode: 0, signal: null, seconds: 30, error: null, errorCode: null },
    });
    const d = durableObject(container, env({ CF_VERSION_METADATA: meta, BUILD_COMMIT: COMMIT }));
    expect((await d.fetch(page())).status).toBe(200);
    const j = (await (await d.fetch(page('/__cms/boot-report'))).json()) as Record<string, any>;
    expect(j.worker).toMatchObject({ versionId: meta.id, gitCommit: COMMIT, image: { ref: IMAGE.ref } });
    expect(j.worker.bootScriptDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(j.container).toMatchObject({ running: true, failures: 0 });
    expect(j.bootReport).toMatchObject({
      bootId: 'boot-live',
      historical: false,
      stale: false,
      currentPhase: 'application_ready',
      bootstrapExitCode: 0,
      serverExitCode: null,
      lastSuccessfulHealthCheck: '2026-12-12T03:01:00.000Z',
      startupElapsedSec: 70,
      imageMatches: true,
    });
    expect(j.bootReport.ageSeconds).toBeLessThan(5);
  });

  it('accepts only a full commit id', async () => {
    const container = new FakeContainer(Date.now);
    const d = durableObject(container, env({ BUILD_COMMIT: 'main; rm -rf' }));
    const j = (await (await d.fetch(page('/__cms/boot-report'))).json()) as Record<string, any>;
    expect(j.worker.gitCommit).toBeNull();
  });

  it("keeps the last boot's report as history once a new boot reports, and marks a stopped container's report stale", async () => {
    const container = new FakeContainer(Date.now);
    const storage = memoryStorage();
    container.report = bootReport({ bootId: 'boot-old', state: 'running', phase: 'running' });
    const d = durableObject(container, env(), storage);
    expect((await d.fetch(page())).status).toBe(200);
    await settle();
    container.stop();
    container.report = bootReport({ bootId: 'boot-new', version: 2, state: 'starting', phase: 'cli_init' });
    let j = (await (await d.fetch(page('/__cms/boot-report'))).json()) as Record<string, any>;
    expect(j.bootReport).toMatchObject({ bootId: 'boot-old', stale: true, historical: false });
    expect(container.startCalls).toBe(1); // reading the report never starts the container
    expect((await d.fetch(page())).status).toBe(200);
    await settle();
    j = (await (await d.fetch(page('/__cms/boot-report'))).json()) as Record<string, any>;
    expect(j.bootReport).toMatchObject({ bootId: 'boot-new', stale: false });
    expect(j.previousBootReport).toMatchObject({ bootId: 'boot-old', historical: true, stale: true });
  });

  it('reads a report stored by an older deploy (the bare v1 report)', async () => {
    const container = new FakeContainer(Date.now);
    const storage = memoryStorage();
    await storage.put('cms_boot_report', bootReport({ bootId: 'boot-v1', state: 'failed', phase: 'bootstrap' }));
    const j = (await (
      await durableObject(container, env(), storage).fetch(page('/__cms/boot-report'))
    ).json()) as Record<string, any>;
    expect(j.bootReport).toMatchObject({ bootId: 'boot-v1', stale: true, fetchedAt: null });
  });

  it('follows a slow boot by alarm and stops setting alarms once Directus answers', async () => {
    const container = new FakeContainer(Date.now, 300);
    container.report = bootReport({ version: 2, state: 'starting', phase: 'cli_init' });
    const storage = memoryStorage();
    const d = durableObject(container, env(), storage);
    await settle();
    await d.fetch(page());
    await settle();
    expect(storage.alarm).not.toBeNull();
    storage.alarm = null;
    await new Promise((r) => setTimeout(r, 350));
    await d.alarm();
    expect(storage.alarm).toBeNull(); // ready: no next alarm
    expect(await storage.get('cms_boot_state')).toMatchObject({ failures: 0 });
  });

  it('stays awake while pictures are rendered, then sleeps; an alarm never starts a stopped container', async () => {
    const container = new FakeContainer(Date.now);
    let busy = true;
    container.answer = (req) =>
      new URL(req.url).pathname === '/ka-publish/work' ? Response.json({ busy }) : new Response('ok');
    const storage = memoryStorage();
    const d = durableObject(container, env(), storage);
    await d.fetch(page());
    storage.alarm = null; // the look that follows the boot
    await d.fetch(page());
    expect(storage.alarm! - Date.now()).toBeGreaterThan(500_000); // one look, ten minutes after a request
    const alarm = async () => {
      storage.alarm = null;
      await d.alarm();
    };
    const before = container.timeouts.length;
    await alarm();
    expect(container.timeouts.length).toBe(before + 1);
    expect(storage.alarm).not.toBeNull();
    busy = false;
    await alarm();
    expect(container.timeouts.length).toBe(before + 1);
    expect(storage.alarm).toBeNull();
    container.stop();
    await settle();
    await alarm();
    expect(container.running).toBe(false);
    expect(container.startCalls).toBe(1);
  });
});

describe('CMS forwarding to Directus (2026-12-12 report: ping answered, every page got "Directus did not answer")', () => {
  it('forwards an https browser request to the container over http, never as https', async () => {
    const container = new FakeContainer(Date.now);
    const d = durableObject(container, env());
    const r = await d.fetch(page('/admin/content?bookmark=3'));
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('directus /admin/content');
    const sent = container.requests.at(-1);
    expect(sent?.url).toBe('http://cms/admin/content?bookmark=3');
    expect(sent?.headers.get('x-forwarded-proto')).toBe('https');
    expect(sent?.headers.get('x-forwarded-host')).toBe('quizman-cms.example.workers.dev');
    expect(logged.some((l) => l.includes('cms_forward_failed'))).toBe(false);
  });

  it('carries a login POST and hands back its session cookie and redirect', async () => {
    const container = new FakeContainer(Date.now);
    container.answer = async (req) => {
      const body = (await req.json()) as { email: string };
      const headers = new Headers({ location: 'http://cms/admin/content', 'content-type': 'application/json' });
      headers.append('set-cookie', 'directus_session_token=t; Path=/; HttpOnly; SameSite=Lax');
      return new Response(JSON.stringify({ for: body.email, method: req.method }), { status: 302, headers });
    };
    const d = durableObject(container, env());
    await settle();
    const r = await d.fetch(
      new Request('https://quizman-cms.example.workers.dev/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: 'directus_session_token=s; CF_Authorization=x' },
        body: JSON.stringify({ email: 'owner@example.com', password: 'pw', mode: 'session' }),
      }),
    );
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('https://quizman-cms.example.workers.dev/admin/content');
    expect((r.headers as Headers & { getSetCookie(): string[] }).getSetCookie()).toEqual([
      'directus_session_token=t; Path=/; HttpOnly; SameSite=Lax',
    ]);
    expect(await r.json()).toEqual({ for: 'owner@example.com', method: 'POST' });
    expect(container.requests.at(-1)?.headers.get('cookie')).toBe('directus_session_token=s');
  });
});
