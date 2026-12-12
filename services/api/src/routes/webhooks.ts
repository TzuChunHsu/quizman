/** Store webhooks (plan §09 /webhooks/revenuecat). Auth = shared Authorization header configured in RevenueCat. */
import { Hono } from 'hono';
import { ApiError } from '@ka/shared';
import type { AppEnv } from '../app';
import { ok } from '../lib/http';
import { loadActiveConfig } from '../services/config-provider';
import { handleRevenueCatEvent, verifyWebhookAuth } from '../services/iap';
import { admobKeys, verifyAdPlacement, verifyAdmobSsv } from '../services/ads';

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
    const now = d.now();
    // store products with extras (starter pack, club pass) are read from the live config; gems never depend on it
    // A transient config failure must not turn a bundle purchase or refund into a permanent gems-only grant.
    const { config } = await loadActiveConfig(d.sql, now);
    const out = await handleRevenueCatEvent(d.sql, raw, { storeEnvironment: d.storeEnvironment, now, config });
    d.log('info', 'revenuecat webhook', { status: out.status });
    return ok(c, out);
  });
  /**
   * AdMob rewarded-ad server-side verification callback (GET, signed by Google, no shared secret). Only used when
   * config shop.ads.provider = 'admob'. Only the opaque session ID is sent as custom_data.
   * NOT VERIFIED end to end: no AdMob account or ad unit exists yet (docs/ADS_AND_IAP_INTEGRATION_STATUS.md).
   */
  r.get('/admob-ssv', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now);
    if (config.shop.ads.provider !== 'admob') throw new ApiError('FEATURE_UNAVAILABLE', 'AdMob is not enabled');
    const rawQuery = new URL(c.req.url).search;
    const params = await verifyAdmobSsv(rawQuery, await admobKeys(fetch, now));
    if (!params) throw new ApiError('SIGNATURE_INVALID', 'bad AdMob signature');
    const status = await d.sql.begin((tx) => verifyAdPlacement(tx, params, d.admobUnits ?? {}, now));
    d.log('info', 'admob ssv', { status });
    return ok(c, { status });
  });
  return r;
}
