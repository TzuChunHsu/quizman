/** Store webhooks (plan §09 /webhooks/revenuecat). Auth = shared Authorization header configured in RevenueCat. */
import { Hono } from 'hono';
import { ApiError } from '@ka/shared';
import type { AppEnv } from '../app';
import { ok } from '../lib/http';
import { loadActiveConfig } from '../services/config-provider';
import { handleRevenueCatEvent, verifyWebhookAuth } from '../services/iap';
import { handleAppleNotification } from '../services/iap-notifications';
import {
  ADMOB_SETUP_MARKER,
  admobKeys,
  parseSignedAdmobQuery,
  verifyAdPlacement,
  verifyAdmobSsv,
} from '../services/ads';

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
   * App Store Server Notifications V2 (IAP-04, ADR 0032). Apple's signature is the authentication; the same URL serves
   * Production and Sandbox (the payload's environment picks the verifier, which then checks it). Active whenever a
   * verifier and migration 0058 are present, independent of the purchase switches, so refunds of earlier purchases
   * are never missed (ADR 0030 §6). 401 for data that is not genuine, 503 when verification must be retried.
   */
  r.post('/apple', async (c) => {
    const d = c.get('deps');
    const text = await c.req.text();
    let signedPayload: unknown;
    try {
      signedPayload = (JSON.parse(text) as { signedPayload?: unknown }).signedPayload;
    } catch {
      throw new ApiError('VALIDATION_FAILED', 'invalid JSON');
    }
    if (typeof signedPayload !== 'string' || signedPayload.length < 16 || signedPayload.length > 60 * 1024)
      throw new ApiError('VALIDATION_FAILED', 'signedPayload required');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now);
    const out = await handleAppleNotification(
      d.sql,
      { primary: d.appleVerifier ?? null, sandbox: d.appleSandboxVerifier ?? null },
      signedPayload,
      { storeEnvironment: d.storeEnvironment, source: 'webhook', now, config },
    );
    d.log('info', 'apple notification', { outcome: out.outcome, duplicate: out.duplicate });
    return ok(c, { outcome: out.outcome, duplicate: out.duplicate });
  });
  /** Google-signed rewarded callback. A signed setup probe has no session and cannot touch the database. */
  r.get('/admob-ssv', async (c) => {
    c.header('Cache-Control', 'no-store');
    const d = c.get('deps');
    const now = d.now();
    const units = d.admobUnits ?? {};
    const rawQuery = new URL(c.req.url).search;
    const signed = parseSignedAdmobQuery(rawQuery);
    if (!signed) throw new ApiError('SIGNATURE_INVALID', 'malformed AdMob signature');
    const params = await verifyAdmobSsv(rawQuery, await admobKeys(fetch, now, signed.keyId));
    if (!params) throw new ApiError('SIGNATURE_INVALID', 'bad AdMob signature');
    if (params.custom_data === ADMOB_SETUP_MARKER) {
      if (!Object.values(units).some((allowed) => allowed.includes(params.ad_unit ?? '')))
        throw new ApiError('FORBIDDEN', 'unknown AdMob setup unit');
      d.log('info', 'admob ssv', { status: 'SETUP_VERIFIED' });
      return ok(c, { status: 'SETUP_VERIFIED' });
    }

    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    if (!config.flags.rewardedAds || config.shop.ads.provider !== 'admob')
      throw new ApiError('FEATURE_UNAVAILABLE', 'AdMob is not enabled');
    const status = await d.sql.begin((tx) => verifyAdPlacement(tx, params, units, now));
    d.log('info', 'admob ssv', { status });
    return ok(c, { status });
  });
  return r;
}
