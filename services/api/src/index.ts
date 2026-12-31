/** Cloudflare Worker entry: HTTP via Hono, cron via scheduled(). A fresh DB client per invocation (Workers best practice). */
import { createApp } from './app';
import { depsFromEnv, type EnvBindings } from './env';
import { runScheduled } from './jobs/tasks';
import type { Deps } from './deps';
import { loadActiveConfig } from './services/config-provider';

/** Building the routes takes about 2 ms of CPU, so an isolate does it once; the deps travel with the bindings. */
const DEPS = Symbol('deps');
const app = createApp((env) => (env as { [DEPS]: Deps })[DEPS]);

export default {
  async fetch(req: Request, env: EnvBindings, ctx: ExecutionContext): Promise<Response> {
    const deps = depsFromEnv(env);
    const res = await app.fetch(req, { ...env, [DEPS]: deps }, ctx);
    ctx.waitUntil(deps.sql.end({ timeout: 5 }));
    return res;
  },
  async scheduled(_event: ScheduledEvent, env: EnvBindings, ctx: ExecutionContext): Promise<void> {
    const deps = depsFromEnv(env);
    ctx.waitUntil(
      runScheduled(deps.sql, deps.now(), deps.log, {
        revokeRealtimeAccount: env.REALTIME ? deps.realtime?.revokeAccount : undefined,
        appleSignIn: deps.appleSignIn ?? null,
        push: deps.push ?? null,
        iap: deps.appleServerApi
          ? {
              verifiers: { primary: deps.appleVerifier ?? null, sandbox: deps.appleSandboxVerifier ?? null },
              serverApi: deps.appleServerApi,
              playApi: deps.playApi ?? null,
              storeEnvironment: deps.storeEnvironment,
              config: async () => (await loadActiveConfig(deps.sql, deps.now())).config,
            }
          : undefined,
      })
        .then((r) => deps.log('info', 'scheduled', r))
        .finally(() => deps.sql.end({ timeout: 5 })),
    );
  },
};
