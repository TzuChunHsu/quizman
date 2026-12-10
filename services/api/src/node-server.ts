/**
 * Local development server (Node). Reads services/api/.dev.vars-style variables from process.env.
 * Not used in production. Runs scheduled tasks every 60 s like the Worker cron.
 */
import { serve } from '@hono/node-server';
import { createLocalAuth } from './dev/local-auth';
import { createApp } from './app';
import { depsFromEnv, type EnvBindings } from './env';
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
const deps = depsFromEnv(
  { ...env, ENVIRONMENT: environment },
  {
    realtime: {
      async createRoom(input) {
        const url = process.env.REALTIME_INTERNAL_URL;
        if (!url) throw new Error('REALTIME_INTERNAL_URL not set');
        const { signRequest } = await import('@ka/shared');
        const body = JSON.stringify(input);
        const path = `/internal/rooms/${input.roomId}/init`;
        const ts = Date.now();
        const res = await fetch(url + path, {
          method: 'POST',
          body,
          headers: {
            'Content-Type': 'application/json',
            'X-KA-Timestamp': String(ts),
            'X-KA-Signature': await signRequest(env.SERVICE_SIGNING_SECRET!, 'POST', path, body, ts),
          },
        });
        if (!res.ok) throw new Error(`realtime init failed ${res.status}`);
      },
    },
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
serve({ fetch: (request) => auth(request) ?? app.fetch(request), port, hostname });
setInterval(() => void runScheduled(deps.sql, deps.now(), deps.log), 60_000);
deps.log('info', `api listening on http://127.0.0.1:${port}`);
