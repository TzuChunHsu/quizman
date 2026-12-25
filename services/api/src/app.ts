/**
 * Hono application (plan §09 API). One factory, used by the Worker entry, the Node dev server and the tests.
 * Response envelope: { data, error, request_id, server_time }. Errors are mapped from ApiError codes;
 * unexpected errors become INTERNAL without leaking details.
 */
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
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

export const PLAYER_BODY_LIMIT_BYTES = 16 * 1024;
export const WEBHOOK_BODY_LIMIT_BYTES = 64 * 1024;

/**
 * `source` is the deps themselves (tests, the Node server) or finds them in the request's bindings: the Worker builds
 * its routes once per isolate and only the deps, with their database client, once per request.
 */
export function createApp(source: Deps | ((env: unknown) => Deps)) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const rid = c.req.header('X-Request-Id');
    c.set('requestId', rid && /^[A-Za-z0-9_-]{8,64}$/.test(rid) ? rid : crypto.randomUUID());
    c.set('deps', typeof source === 'function' ? source(c.env) : source);
    await next();
    c.header('X-Request-Id', c.get('requestId'));
    c.header('X-Content-Type-Options', 'nosniff');
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  app.onError((err, c) => {
    const deps = c.get('deps');
    const requestId = c.get('requestId') ?? 'unknown';
    if (err instanceof ApiError) {
      const status = ERROR_STATUS[err.code];
      if (c.req.path === '/v1/config' && err.details?.reason === 'NO_ACTIVE_RELEASE') {
        c.header('X-QuizMan-Status', 'NO_ACTIVE_RELEASE');
        c.header('Cache-Control', 'no-store');
      }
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
        server_time: new Date(c.get('deps').now()).toISOString(),
      },
      404,
    ),
  );

  // B11: player and webhook bodies are small JSON (the largest player field is a 500-character note); a larger body is
  // refused before it is buffered or parsed. Internal routes carry release manifests and are HMAC-signed, so they are
  // left to the platform's own request limit.
  const tooLarge = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: () => {
        throw new ApiError('VALIDATION_FAILED', 'request body too large', { maxBytes: maxSize });
      },
    });
  app.use('/v1/*', tooLarge(PLAYER_BODY_LIMIT_BYTES));
  app.use('/webhooks/*', tooLarge(WEBHOOK_BODY_LIMIT_BYTES));

  app.route('/', publicRoutes());
  app.route('/v1', playerRoutes());
  app.route('/internal', internalRoutes());
  app.route('/webhooks', webhookRoutes());
  return app;
}
