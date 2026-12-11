import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { DirectusContainer, secretValues, settingsFingerprint, type Env } from '../src/index';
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
  return {
    map,
    get: async (k: string) => map.get(k),
    put: async (k: string, v: unknown) => void map.set(k, structuredClone(v)),
    delete: async (k: string) => map.delete(k),
  };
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
beforeEach(() => {
  fetched.length = 0;
  logged = [];
  // the network checks call fetch(); keep them off the network and record what they asked for
  vi.stubGlobal('fetch', async (input: string) => (fetched.push(String(input)), new Response(null, { status: 403 })));
  vi.spyOn(console, 'log').mockImplementation((l: string) => void logged.push(l));
  vi.spyOn(console, 'error').mockImplementation((l: string) => void logged.push(l));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
    durableObject(container, env());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.timeouts).toEqual([300_000]);
    expect(container.startCalls).toBe(0);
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
    await settle();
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

  it('does not start the container and says which secret to fix, without the key', async () => {
    vi.stubGlobal('fetch', async (input: string) => {
      fetched.push(String(input));
      return String(input).includes('r2.cloudflarestorage.com')
        ? new Response(denied, { status: 403 })
        : new Response(null, { status: 200 });
    });
    const container = new FakeContainer(Date.now);
    const storage = memoryStorage();
    const d = durableObject(container, env(), storage);
    const r = await d.fetch(page());
    expect(r.status).toBe(503);
    expect(r.headers.get('retry-after')).toBeNull();
    const html = await r.text();
    expect(html).toContain('R2 拒絕容器使用的 S3 金鑰（SignatureDoesNotMatch，HTTP 403）');
    expect(html).toContain('CMS_R2_SECRET_ACCESS_KEY');
    expect(html).toContain('<form method="post" action="/__cms/retry">');
    expect(container.startCalls).toBe(0);
    await settle();
    expect(storage.map.get('cms_failed')).toMatchObject({ fingerprint: await settingsFingerprint(env()) });
    const lines = logged.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.find((l) => l.event === 'cms_preflight_r2_key')).toMatchObject({
      verdict: 'rejected',
      status: 403,
      code: 'SignatureDoesNotMatch',
    });
    for (const secret of secretValues(env())) expect(logged.join('\n')).not.toContain(secret);
  });

  it('starts after the R2 secrets change', async () => {
    let refuse = true;
    vi.stubGlobal('fetch', async (input: string) =>
      refuse && String(input).includes('r2.cloudflarestorage.com')
        ? new Response(denied, { status: 403 })
        : new Response('<ListBucketResult/>', { status: 200 }),
    );
    const storage = memoryStorage();
    await durableObject(new FakeContainer(Date.now), env(), storage).fetch(page());
    await settle();
    refuse = false;
    const container = new FakeContainer(Date.now);
    const fixed = env({ CMS_R2_SECRET_ACCESS_KEY: 'y'.repeat(64) });
    const r = await durableObject(container, fixed, storage).fetch(page());
    expect(r.status).toBe(200);
    expect(container.startCalls).toBe(1);
  });
});
