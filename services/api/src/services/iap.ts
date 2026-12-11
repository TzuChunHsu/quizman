/**
 * In-app purchases via RevenueCat webhooks (plan §04 IAP, §09 webhooks, T07-02..05).
 * - The client never grants gems; only a verified server-to-server webhook does.
 * - Every event is first written to an inbox (idempotent on provider+event_id), then processed.
 * - Gems come from the append-only SKU history (old purchases keep their mapping even if a release changes prices).
 * - A refund reverses the grant; if gems were already spent, the shortfall becomes wallet debt (never negative balance).
 * - Webhooks are not ordered: a refund that arrives first is kept (economy.early_refunds) and the late purchase is
 *   recorded as REFUNDED without a grant (KI-REV-05). Both paths take the same per-transaction advisory lock.
 * - Sandbox events are accepted only where the deployment's storeEnvironment is SANDBOX.
 */
import type { Sql } from '@ka/db';
import { ApiError, timingSafeEqualHex, sha256 } from '@ka/shared';
import { z } from 'zod';
import { newId } from '../lib/ids';
import { credit, ensureWallets, reverseWithDebt } from './wallet';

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
  opts: { storeEnvironment: 'SANDBOX' | 'PRODUCTION'; now: number },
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
  opts: { storeEnvironment: 'SANDBOX' | 'PRODUCTION'; now: number },
): Promise<WebhookOutcome> {
  if (e.type === 'TEST') return { status: 'IGNORED', detail: 'test event' };
  if (e.environment !== opts.storeEnvironment)
    return { status: 'IGNORED', detail: `environment ${e.environment} not accepted here` };
  const platform = platformFor(e.store);
  if (!platform) return { status: 'IGNORED', detail: 'unsupported store' };
  if (!e.app_user_id || !UUID_RE.test(e.app_user_id))
    return { status: 'IGNORED', detail: 'anonymous RevenueCat id (not linked to a player)' };
  if (!e.transaction_id || !e.product_id) return { status: 'IGNORED', detail: 'missing transaction/product' };
  const userId = e.app_user_id;
  const txId = e.transaction_id;
  const productId = e.product_id;

  // One lock per store transaction, so a purchase and its refund processed at the same time cannot both miss each other.
  const lockKey = `iap:${platform}:${e.environment}:${txId}`;

  if (e.type === 'NON_RENEWING_PURCHASE' || e.type === 'INITIAL_PURCHASE') {
    return sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      const [sku] = await tx<
        { gems: number }[]
      >`SELECT gems FROM content.store_sku_history WHERE platform = ${platform} AND product_id = ${productId}`;
      if (!sku) return { status: 'IGNORED' as const, detail: 'unknown product' };
      const [p] = await tx<
        { is_guest: boolean; deleted_at: Date | null }[]
      >`SELECT is_guest, deleted_at FROM game.profiles WHERE user_id = ${userId}`;
      if (!p || p.deleted_at) return { status: 'IGNORED' as const, detail: 'unknown or deleted player' };
      // Owner decision 2026-12-11: buying needs a Google, Facebook or Apple sign-in. The app asks a guest to link
      // first; a guest purchase that still arrives (modified client) grants nothing and stays in the inbox as IGNORED
      // with the store transaction id, so support can settle it after the player links.
      if (p.is_guest)
        return { status: 'IGNORED' as const, detail: 'guest account (link Google, Facebook or Apple to buy)' };
      const [early] = await tx<{ user_id: string }[]>`
        SELECT user_id FROM economy.early_refunds
        WHERE platform = ${platform} AND store_transaction_id = ${txId} AND environment = ${e.environment} FOR UPDATE`;
      if (early) {
        const rec = await tx`
          INSERT INTO economy.store_transactions (platform, store_transaction_id, environment, user_id, product_id, gems, status, event_id, purchased_at)
          VALUES (${platform}, ${txId}, ${e.environment}, ${userId}, ${productId}, ${sku.gems}, 'REFUNDED', ${e.id}, ${e.purchased_at_ms ? new Date(e.purchased_at_ms) : null})
          ON CONFLICT DO NOTHING RETURNING store_transaction_id`;
        if (rec.length === 0) return { status: 'IGNORED' as const, detail: 'transaction already recorded' };
        await tx`UPDATE economy.early_refunds SET matched_at = ${new Date(opts.now)}
                 WHERE platform = ${platform} AND store_transaction_id = ${txId} AND environment = ${e.environment}`;
        await tx`INSERT INTO economy.refund_adjustments (platform, store_transaction_id, environment, user_id, gems_reversed, debt_added)
                 VALUES (${platform}, ${txId}, ${e.environment}, ${userId}, 0, 0) ON CONFLICT DO NOTHING`;
        return { status: 'PROCESSED' as const, detail: 'purchase was refunded before it arrived; nothing granted' };
      }
      const ins = await tx`
        INSERT INTO economy.store_transactions (platform, store_transaction_id, environment, user_id, product_id, gems, status, event_id, purchased_at)
        VALUES (${platform}, ${txId}, ${e.environment}, ${userId}, ${productId}, ${sku.gems}, 'GRANTED', ${e.id}, ${e.purchased_at_ms ? new Date(e.purchased_at_ms) : null})
        ON CONFLICT DO NOTHING RETURNING store_transaction_id`;
      if (ins.length === 0) return { status: 'IGNORED' as const, detail: 'transaction already granted' };
      await ensureWallets(tx, userId);
      await credit(tx, userId, 'gems', sku.gems, {
        sourceType: 'IAP',
        sourceId: `${platform}:${e.environment}:${txId}`,
        transactionGroup: newId(),
      });
      await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op, payload) VALUES ('purchase', ${txId}, 'UPSERT', ${tx.json({ userId, productId, gems: sku.gems, platform })})`;
      return { status: 'PROCESSED' as const };
    });
  }

  if (e.type === 'CANCELLATION' || e.type === 'REFUND') {
    if (e.type === 'CANCELLATION' && e.cancel_reason !== 'CUSTOMER_SUPPORT' && e.cancel_reason !== 'REFUND')
      return { status: 'IGNORED', detail: 'non-refund cancellation' };
    return sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      const [t] = await tx<{ user_id: string; gems: number; status: string }[]>`
        SELECT user_id, gems, status FROM economy.store_transactions
        WHERE platform = ${platform} AND store_transaction_id = ${txId} AND environment = ${e.environment} FOR UPDATE`;
      if (!t) {
        const kept = await tx`
          INSERT INTO economy.early_refunds (platform, store_transaction_id, environment, user_id, product_id, event_id)
          VALUES (${platform}, ${txId}, ${e.environment}, ${userId}, ${productId}, ${e.id})
          ON CONFLICT DO NOTHING RETURNING store_transaction_id`;
        return kept.length
          ? { status: 'PROCESSED' as const, detail: 'refund kept until its purchase arrives' }
          : { status: 'IGNORED' as const, detail: 'already refunded' };
      }
      if (t.status === 'REFUNDED') return { status: 'IGNORED' as const, detail: 'already refunded' };
      const r = await reverseWithDebt(tx, t.user_id, 'gems', t.gems, {
        sourceType: 'IAP_REFUND',
        sourceId: `${platform}:${e.environment}:${txId}`,
        transactionGroup: newId(),
      });
      await tx`UPDATE economy.store_transactions SET status = 'REFUNDED' WHERE platform = ${platform} AND store_transaction_id = ${txId} AND environment = ${e.environment}`;
      await tx`INSERT INTO economy.refund_adjustments (platform, store_transaction_id, environment, user_id, gems_reversed, debt_added)
               VALUES (${platform}, ${txId}, ${e.environment}, ${t.user_id}, ${r.reversed}, ${r.debtAdded})`;
      return { status: 'PROCESSED' as const, detail: r.debtAdded > 0 ? `debt ${r.debtAdded}` : undefined };
    });
  }
  return { status: 'IGNORED', detail: `event type ${e.type} not used` };
}
