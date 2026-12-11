/**
 * Local development server (Node). Reads services/api/.dev.vars-style variables from process.env.
 * Not used in production. Runs scheduled tasks every 60 s like the Worker cron.
 */
import { serve } from '@hono/node-server';
import { createLocalAuth } from './dev/local-auth';
import { createApp } from './app';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MediaStore } from './deps';
import { depsFromEnv, signedRealtimeClient, type EnvBindings } from './env';
import { runScheduled } from './jobs/tasks';

const env = process.env as unknown as EnvBindings;
const environment = env.ENVIRONMENT ?? 'development';
if (environment !== 'development') throw new Error('dev:node must run in development');
if (process.env.DEV_LOCAL_ACCOUNTS) {
  const loopback = (value: string | undefined) => {
    const host = value ? new URL(value).hostname : '';
    return ['127.0.0.1', 'localhost', '[::1]'].includes(host);
  };
  if (
    !loopback(env.DATABASE_URL) ||
    !loopback(env.JWT_ISSUER) ||
    env.SUPABASE_JWKS_URL ||
    env.STORE_ENVIRONMENT === 'PRODUCTION'
  ) {
    throw new Error('DEV_LOCAL_ACCOUNTS requires a loopback database, a loopback issuer and sandbox settings');
  }
}
// Local covers and image prompts: a folder of content-hashed files stands in for the R2 bucket (development only).
const mediaDir = process.env.DEV_MEDIA_DIR;
const devMediaStore: MediaStore | null = mediaDir
  ? {
      async get(key) {
        if (!/^[a-f0-9]{64}\.(webp|png|jpg)$/.test(key)) return null;
        const file = join(mediaDir, key);
        if (!existsSync(file)) return null;
        const type = key.endsWith('.webp') ? 'image/webp' : key.endsWith('.png') ? 'image/png' : 'image/jpeg';
        return { body: new Uint8Array(await readFile(file)), contentType: type };
      },
      async put(key, bytes) {
        if (!/^[a-f0-9]{64}\.webp$/.test(key)) throw new Error('bad media key');
        await writeFile(join(mediaDir, key), bytes);
      },
    }
  : null;
const deps = depsFromEnv(
  { ...env, ENVIRONMENT: environment },
  {
    ...(devMediaStore ? { mediaStore: devMediaStore } : {}),
    realtime: signedRealtimeClient(
      (path, init) => {
        const url = process.env.REALTIME_INTERNAL_URL;
        if (!url) throw new Error('REALTIME_INTERNAL_URL not set');
        return fetch(url + path, init);
      },
      env.SERVICE_SIGNING_SECRET!,
      () => Date.now(),
    ),
  },
);
const port = Number(process.env.PORT ?? 8787);
const hostname = process.env.DEV_BIND_HOST;
const auth = createLocalAuth({
  accounts: process.env.DEV_LOCAL_ACCOUNTS,
  issuer: env.JWT_ISSUER,
  secret: env.SUPABASE_JWT_SECRET,
});
const app = createApp(deps);

// Web preview (ADR 0018) runs in a browser on another loopback port. Only this development server answers CORS,
// only for one configured loopback origin; the Worker (staging, production) never does.
const webOrigin = process.env.DEV_WEB_ORIGIN;
if (webOrigin && !['127.0.0.1', 'localhost'].includes(new URL(webOrigin).hostname))
  throw new Error('DEV_WEB_ORIGIN must be a loopback origin');
const withCors = async (request: Request, response: Response | Promise<Response>) => {
  const res = await response;
  if (!webOrigin || request.headers.get('origin') !== webOrigin) return res;
  const headers = new Headers(res.headers);
  headers.set('Access-Control-Allow-Origin', webOrigin);
  headers.set('Vary', 'Origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
};
const preflight = (request: Request) =>
  webOrigin && request.method === 'OPTIONS' && request.headers.get('origin') === webOrigin
    ? new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': webOrigin,
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers':
            request.headers.get('access-control-request-headers') ?? 'content-type, authorization',
          'Access-Control-Max-Age': '600',
          Vary: 'Origin',
        },
      })
    : null;
serve({
  fetch: (request) => preflight(request) ?? withCors(request, auth(request) ?? app.fetch(request)),
  port,
  hostname,
});
setInterval(() => void runScheduled(deps.sql, deps.now(), deps.log), 60_000);
deps.log('info', `api listening on http://127.0.0.1:${port}`);
