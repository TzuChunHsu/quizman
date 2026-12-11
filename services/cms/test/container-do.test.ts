import { describe, expect, it } from 'vitest';
import worker, { DirectusContainer, secretValues, type Env } from '../src/index';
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

function durableObject(container: FakeContainer | undefined, e: Env) {
  const waits: Promise<unknown>[] = [];
  const ctx = {
    container,
    waitUntil: (p: Promise<unknown>) => waits.push(p),
    blockConcurrencyWhile: <T>(f: () => Promise<T>) => f(),
  } as unknown as DurableObjectState;
  return new DirectusContainer(ctx, e);
}

const page = (path = '/admin') => new Request(`https://quizman-cms.example.workers.dev${path}`);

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
    expect(await r.text()).toContain('the container did not start');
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
