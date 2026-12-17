/**
 * RevenueCat adapter for store purchases (plan §04 IAP, §09 webhooks, T07-02..05; ADR 0031).
 * - The client never grants gems; only a verified server-to-server webhook does.
 * - Every event is first written to an inbox (idempotent on provider+event_id), then processed.
 * - Sandbox events are accepted only where the deployment's storeEnvironment is SANDBOX.
 * - Granting, deduplication, refunds, early refunds and product extras are provider-neutral and live in
 *   ./store-settlement.ts, shared with the native Apple adapter (./iap-apple.ts).
 */
import type { Sql } from '@ka/db';
import { ApiError, timingSafeEqualHex, sha256, type GameConfig } from '@ka/shared';
import { z } from 'zod';
import { settlePurchase, settleRefund } from './store-settlement';

const RcEventZ = z.object({
  event: z.object({
    id: z.string().min(1).max(128),
    type: z.string().min(1).max(64),
    app_user_id: z.string().max(128).optional().nullable(),
    product_id: z.string().max(128).optional().nullable(),
    transaction_id: z.string().max(128).optional().nullable(),
    environment: z.enum(['SANDBOX', 'PRODUCTION']),
    store: z.string().max(32).optional().nullable(),
    purchased_at_ms: z.number().optional().nullable(),
    cancel_reason: z.string().max(64).optional().nullable(),
  }),
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function verifyWebhookAuth(header: string | undefined, expected: string): Promise<boolean> {
  if (!header || !expected) return false;
  // constant-time compare over digests (length-independent)
  return timingSafeEqualHex(await sha256(header), await sha256(expected));
}

function platformFor(store: string | null | undefined): 'app_store' | 'play_store' | null {
  if (store === 'APP_STORE') return 'app_store';
  if (store === 'PLAY_STORE') return 'play_store';
  return null;
}

export type WebhookOutcome = { status: 'PROCESSED' | 'IGNORED' | 'DUPLICATE'; detail?: string };

export async function handleRevenueCatEvent(
  sql: Sql,
  raw: unknown,
  opts: { storeEnvironment: 'SANDBOX' | 'PRODUCTION'; now: number; config?: GameConfig },
): Promise<WebhookOutcome> {
  const parsed = RcEventZ.safeParse(raw);
  if (!parsed.success) throw new ApiError('VALIDATION_FAILED', 'unrecognised webhook payload');
  const e = parsed.data.event;
  // minimal, redacted copy for audit — no receipts, no emails
  const redacted = {
    type: e.type,
    product_id: e.product_id ?? null,
    store: e.store ?? null,
    environment: e.environment,
    cancel_reason: e.cancel_reason ?? null,
  };
  const inserted = await sql`
    INSERT INTO economy.store_event_inbox (provider, event_id, environment, event_type, app_user_id, payload_redacted)
    VALUES ('revenuecat', ${e.id}, ${e.environment}, ${e.type}, ${e.app_user_id ?? null}, ${sql.json(redacted)})
    ON CONFLICT DO NOTHING RETURNING event_id`;
  if (inserted.length === 0) {
    const [prev] = await sql<
      { status: string }[]
    >`SELECT status FROM economy.store_event_inbox WHERE provider = 'revenuecat' AND event_id = ${e.id}`;
    if (prev?.status !== 'FAILED' && prev?.status !== 'PENDING') return { status: 'DUPLICATE' };
  }
  // Two deliveries of one event can both get here while the row is PENDING. The grant itself is unique per store
  // transaction, so only one of them grants; the status writes below never turn PROCESSED back into IGNORED or FAILED.
  try {
    const out = await process(sql, e, opts);
    await sql`UPDATE economy.store_event_inbox SET status = ${out.status === 'PROCESSED' ? 'PROCESSED' : 'IGNORED'}, processed_at = ${new Date(opts.now)},
              attempts = attempts + 1, error = ${out.detail ?? null}
              WHERE provider = 'revenuecat' AND event_id = ${e.id} AND status <> 'PROCESSED'`;
    return out;
  } catch (err) {
    await sql`UPDATE economy.store_event_inbox SET status = 'FAILED', attempts = attempts + 1, error = ${String((err as Error).message).slice(0, 300)}
              WHERE provider = 'revenuecat' AND event_id = ${e.id} AND status <> 'PROCESSED'`;
    throw err;
  }
}

async function process(
  sql: Sql,
  e: z.infer<typeof RcEventZ>['event'],
  opts: { storeEnvironment: 'SANDBOX' | 'PRODUCTION'; now: number; config?: GameConfig },
): Promise<WebhookOutcome> {
  if (e.type === 'TEST') return { status: 'IGNORED', detail: 'test event' };
  if (e.environment !== opts.storeEnvironment)
    return { status: 'IGNORED', detail: `environment ${e.environment} not accepted here` };
  const platform = platformFor(e.store);
  if (!platform) return { status: 'IGNORED', detail: 'unsupported store' };
  if (!e.app_user_id || !UUID_RE.test(e.app_user_id))
    return { status: 'IGNORED', detail: 'anonymous RevenueCat id (not linked to a player)' };
  if (!e.transaction_id || !e.product_id) return { status: 'IGNORED', detail: 'missing transaction/product' };
  const ref = {
    platform,
    txId: e.transaction_id,
    environment: e.environment,
    userId: e.app_user_id,
    productId: e.product_id,
    eventId: e.id,
  };
  const settle = { now: opts.now, config: opts.config };

  if (e.type === 'NON_RENEWING_PURCHASE' || e.type === 'INITIAL_PURCHASE') {
    const purchasedAt = e.purchased_at_ms ? new Date(e.purchased_at_ms) : null;
    return sql.begin((tx) => settlePurchase(tx, { ...ref, purchasedAt }, settle));
  }

  if (e.type === 'CANCELLATION' || e.type === 'REFUND') {
    if (e.type === 'CANCELLATION' && e.cancel_reason !== 'CUSTOMER_SUPPORT' && e.cancel_reason !== 'REFUND')
      return { status: 'IGNORED', detail: 'non-refund cancellation' };
    return sql.begin((tx) => settleRefund(tx, ref, settle));
  }
  return { status: 'IGNORED', detail: `event type ${e.type} not used` };
}
