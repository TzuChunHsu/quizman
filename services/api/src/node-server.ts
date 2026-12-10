/**
 * Local development server (Node). Reads services/api/.dev.vars-style variables from process.env.
 * Not used in production. Runs scheduled tasks every 60 s like the Worker cron.
 */
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { depsFromEnv, type EnvBindings } from './env';
import { runScheduled } from './jobs/tasks';

const env = process.env as unknown as EnvBindings;
const deps = depsFromEnv(
  { ...env, ENVIRONMENT: env.ENVIRONMENT ?? 'development' },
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
serve({ fetch: createApp(deps).fetch, port });
setInterval(() => void runScheduled(deps.sql, deps.now(), deps.log), 60_000);
deps.log('info', `api listening on http://127.0.0.1:${port}`);
