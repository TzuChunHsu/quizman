/** Store webhooks (plan §09 /webhooks/revenuecat). Auth = shared Authorization header configured in RevenueCat. */
import { Hono } from 'hono';
import { ApiError } from '@ka/shared';
import type { AppEnv } from '../app';
import { ok } from '../lib/http';
import { handleRevenueCatEvent, verifyWebhookAuth } from '../services/iap';

export function webhookRoutes() {
  const r = new Hono<AppEnv>();
  r.post('/revenuecat', async (c) => {
    const d = c.get('deps');
    if (!(await verifyWebhookAuth(c.req.header('Authorization'), d.secrets.revenuecatWebhookAuth)))
      throw new ApiError('SIGNATURE_INVALID', 'bad webhook authorization');
    const text = await c.req.text();
    if (text.length > 64 * 1024) throw new ApiError('VALIDATION_FAILED', 'payload too large');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new ApiError('VALIDATION_FAILED', 'invalid JSON');
    }
    const out = await handleRevenueCatEvent(d.sql, raw, { storeEnvironment: d.storeEnvironment, now: d.now() });
    d.log('info', 'revenuecat webhook', { status: out.status });
    return ok(c, out);
  });
  return r;
}
