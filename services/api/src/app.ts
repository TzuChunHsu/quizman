/**
 * Hono application (plan §09 API). One factory, used by the Worker entry, the Node dev server and the tests.
 * Response envelope: { data, error, request_id, server_time }. Errors are mapped from ApiError codes;
 * unexpected errors become INTERNAL without leaking details.
 */
import { Hono } from 'hono';
import { ApiError, ERROR_STATUS } from '@ka/shared';
import type { Deps } from './deps';
import type { AuthUser } from './lib/auth';
import { mask } from './lib/http';
import type { ProfileRow } from './services/profiles';
import { internalRoutes } from './routes/internal';
import { playerRoutes } from './routes/player';
import { publicRoutes } from './routes/public';
import { webhookRoutes } from './routes/webhooks';

export interface AppEnv {
  Variables: {
    requestId: string;
    deps: Deps;
    user: AuthUser;
    profile: ProfileRow;
  };
}

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const rid = c.req.header('X-Request-Id');
    c.set('requestId', rid && /^[A-Za-z0-9_-]{8,64}$/.test(rid) ? rid : crypto.randomUUID());
    c.set('deps', deps);
    await next();
    c.header('X-Request-Id', c.get('requestId'));
    c.header('X-Content-Type-Options', 'nosniff');
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  app.onError((err, c) => {
    const requestId = c.get('requestId') ?? 'unknown';
    if (err instanceof ApiError) {
      const status = ERROR_STATUS[err.code];
      if (status >= 500) deps.log('error', err.message, mask({ code: err.code, requestId }));
      return c.json(
        {
          data: null,
          error: { code: err.code, message: err.message, details: err.details ?? null },
          request_id: requestId,
          server_time: new Date(deps.now()).toISOString(),
        },
        status as 400,
      );
    }
    deps.log(
      'error',
      'unhandled error',
      mask({ requestId, name: (err as Error).name, message: (err as Error).message }),
    );
    return c.json(
      {
        data: null,
        error: { code: 'INTERNAL', message: 'internal error', details: null },
        request_id: requestId,
        server_time: new Date(deps.now()).toISOString(),
      },
      500,
    );
  });

  app.notFound((c) =>
    c.json(
      {
        data: null,
        error: { code: 'NOT_FOUND', message: 'route not found', details: null },
        request_id: c.get('requestId'),
        server_time: new Date(deps.now()).toISOString(),
      },
      404,
    ),
  );

  app.route('/', publicRoutes());
  app.route('/v1', playerRoutes());
  app.route('/internal', internalRoutes());
  app.route('/webhooks', webhookRoutes());
  return app;
}
