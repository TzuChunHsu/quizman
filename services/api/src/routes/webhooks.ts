import { authenticateLevelPlay, recordLevelPlay } from '../services/levelplay';
/** Store and ad callbacks. Each one is authenticated by the sender's own signature (Apple, Google, LevelPlay). */
import { Hono } from 'hono';
import { ApiError } from '@ka/shared';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { ok } from '../lib/http';
import { loadActiveConfig } from '../services/config-provider';
import { handleGoogleNotification } from '../services/iap-google';
import { handleAppleNotification } from '../services/iap-notifications';
import {
  admobKeys,
  isAdmobSetupProbe,
  parseSignedAdmobQuery,
  verifyAdPlacement,
  verifyAdmobSsv,
} from '../services/ads';

const PubSubZ = z.object({
  message: z.object({ messageId: z.string().min(1).max(256), data: z.string().min(1).max(65536) }),
});

export function webhookRoutes() {
  const r = new Hono<AppEnv>();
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
  /**
   * Google Play Real-time Developer Notifications, pushed by Cloud Pub/Sub (ADR 0040). Like Apple's, independent of the
   * purchase switches. Any answer but 2xx makes Pub/Sub deliver again, so an unreadable message is acknowledged with a
   * warning instead of returning forever.
   */
  r.post('/google', async (c) => {
    const d = c.get('deps');
    if (!d.playApi || !d.playPush) throw new ApiError('FEATURE_UNAVAILABLE', 'Google Play is not configured');
    if (!(await d.playPush(c.req.header('Authorization'))))
      throw new ApiError('SIGNATURE_INVALID', 'bad push authorization');
    const parsed = PubSubZ.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      d.log('warn', 'google play notification unreadable');
      return ok(c, { outcome: 'IGNORED', duplicate: false });
    }
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now);
    try {
      const out = await handleGoogleNotification(
        d.sql,
        d.playApi,
        parsed.data.message,
        { storeEnvironment: d.storeEnvironment, now, config },
        d.log,
      );
      d.log('info', 'google play notification', { outcome: out.outcome, duplicate: out.duplicate });
      return ok(c, { outcome: out.outcome, duplicate: out.duplicate });
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'VALIDATION_FAILED') throw e;
      d.log('warn', 'google play notification refused', { reason: e.message });
      return ok(c, { outcome: 'IGNORED', duplicate: false });
    }
  });
  r.get('/levelplay-ssv', async (c) => {
    c.header('Cache-Control', 'no-store');
    const d = c.get('deps');
    const receipt = authenticateLevelPlay(new URL(c.req.url).searchParams, d.levelplay ?? []);
    if (receipt.probe) return c.text(receipt.event + ':OK');
    // Accept receipts for existing sessions during a cutover. Claim still checks the global kill switch.
    const status = await d.sql.begin((tx) => recordLevelPlay(tx, receipt, d.now()));
    d.log('info', 'levelplay ssv', { status });
    return c.text(receipt.event + ':OK');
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
    if (isAdmobSetupProbe(params, units)) {
      d.log('info', 'admob ssv', { status: 'SETUP_VERIFIED' });
      return ok(c, { status: 'SETUP_VERIFIED' });
    }

    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    if (!config.flags.rewardedAds) throw new ApiError('FEATURE_UNAVAILABLE', 'AdMob is not enabled');
    const status = await d.sql.begin((tx) => verifyAdPlacement(tx, params, units, now));
    d.log('info', 'admob ssv', { status });
    return ok(c, { status });
  });
  return r;
}
