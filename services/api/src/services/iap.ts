/**
 * In-app purchases via RevenueCat webhooks (plan §04 IAP, §09 webhooks, T07-02..05).
 * - The client never grants gems; only a verified server-to-server webhook does.
 * - Every event is first written to an inbox (idempotent on provider+event_id), then processed.
 * - Gems come from the append-only SKU history (old purchases keep their mapping even if a release changes prices).
 * - A refund reverses the grant; if gems were already spent, the shortfall becomes wallet debt (never negative balance).
 * - Webhooks are not ordered: a refund that arrives first is kept (economy.early_refunds) and the late purchase is
 *   recorded as REFUNDED without a grant (KI-REV-05). Both paths take the same per-transaction advisory lock.
 * - Sandbox events are accepted only where the deployment's storeEnvironment is SANDBOX.
 * - Store products with extras (破冰首儲包, QuizMan 俱樂部月卡; config shop.products, 2026Q4 rework): the gems still
 *   come from the SKU history; the extras (靈感, items, the 30-day pass) are recorded once per transaction in
 *   economy.store_grants and reversed from that record on refund. Over a product's purchase limit only the gems are
 *   granted. A refunded item stays in the inventory (ka_api has no DELETE there; documented in ECONOMY_REWORK_2026Q4),
 *   and a refunded purchase still counts toward the limit (Owner D2), so refunding cannot reopen the starter pack.
 */
import type { Sql, TxSql } from '@ka/db';
import { ApiError, timingSafeEqualHex, sha256, type GameConfig } from '@ka/shared';
import { z } from 'zod';
import { newId } from '../lib/ids';
import { grantClubPass, refundClubPass } from './club';
import { clawbackCredits, grantCredits, policyFrom } from './credits';
import { liveOpsAvailable } from './schema-caps';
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
      const extras = await grantProductExtras(tx, opts.config, {
        platform,
        txId,
        environment: e.environment,
        userId,
        productId,
        now: opts.now,
      });
      await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op, payload) VALUES ('purchase', ${txId}, 'UPSERT', ${tx.json({ userId, productId, gems: sku.gems, platform })})`;
      return { status: 'PROCESSED' as const, detail: extras };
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
      await reverseProductExtras(tx, opts.config, {
        platform,
        txId,
        environment: e.environment,
        userId: t.user_id,
        now: opts.now,
      });
      await tx`UPDATE economy.store_transactions SET status = 'REFUNDED' WHERE platform = ${platform} AND store_transaction_id = ${txId} AND environment = ${e.environment}`;
      await tx`INSERT INTO economy.refund_adjustments (platform, store_transaction_id, environment, user_id, gems_reversed, debt_added)
               VALUES (${platform}, ${txId}, ${e.environment}, ${t.user_id}, ${r.reversed}, ${r.debtAdded})`;
      return { status: 'PROCESSED' as const, detail: r.debtAdded > 0 ? `debt ${r.debtAdded}` : undefined };
    });
  }
  return { status: 'IGNORED', detail: `event type ${e.type} not used` };
}

interface GrantKey {
  platform: string;
  txId: string;
  environment: string;
  userId: string;
  now: number;
}

/** Extras of a configured store product, once per store transaction. Returns a short detail for the inbox. */
async function grantProductExtras(
  tx: TxSql,
  cfg: GameConfig | undefined,
  k: GrantKey & { productId: string },
): Promise<string | undefined> {
  const product = cfg?.shop.products.find((p) => p.productId === k.productId);
  if (!product || !cfg) return undefined;
  if (product.kind === 'STARTER' && !cfg.flags.starterPack) return 'starter pack off: gems only';
  if (product.kind === 'CLUB_PASS' && !cfg.flags.clubPass) return 'club pass off: gems only';
  if (!(await liveOpsAvailable(tx))) return 'extras need migration 0033: gems only';
  const [prior] = await tx`
    SELECT 1 FROM economy.store_grants WHERE platform = ${k.platform} AND store_transaction_id = ${k.txId} AND environment = ${k.environment}`;
  if (prior) return 'extras already granted';
  let overLimit = false;
  if (product.purchaseLimit > 0) {
    // Owner D2 (2026-12-12): a refunded purchase still uses up the limit, so buy → refund → buy again cannot
    // collect the extras twice. The refunded frame stays in the inventory; only the gems come with a repeat buy.
    const [n] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.store_grants
      WHERE user_id = ${k.userId} AND product_id = ${k.productId} AND NOT over_limit`;
    overLimit = (n?.n ?? 0) >= product.purchaseLimit;
  }
  const sourceId = `${k.platform}:${k.environment}:${k.txId}`;
  let passId: string | null = null;
  if (!overLimit) {
    if (product.credits > 0)
      await grantCredits(
        tx,
        k.userId,
        policyFrom(cfg),
        product.credits,
        { sourceType: 'IAP_BUNDLE', sourceId, lotSource: 'FREE_GRANT' },
        k.now,
      );
    for (const itemId of product.itemIds)
      await tx`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${k.userId}, ${itemId}, 'PURCHASE') ON CONFLICT DO NOTHING`;
    if (product.kind === 'CLUB_PASS')
      passId = (await grantClubPass(tx, k.userId, sourceId, product.passDays, k.now)).passId;
  }
  await tx`
    INSERT INTO economy.store_grants (platform, store_transaction_id, environment, user_id, product_id, kind, credits, item_ids, pass_id, over_limit)
    VALUES (${k.platform}, ${k.txId}, ${k.environment}, ${k.userId}, ${k.productId}, ${product.kind},
            ${overLimit ? 0 : product.credits}, ${overLimit ? [] : product.itemIds}, ${passId}, ${overLimit})`;
  return overLimit ? 'over purchase limit: gems only' : undefined;
}

/** Undo what grantProductExtras gave: 靈感 back (never below zero), the pass ends, gems claimed from it reversed. */
async function reverseProductExtras(tx: TxSql, cfg: GameConfig | undefined, k: GrantKey): Promise<void> {
  if (!(await liveOpsAvailable(tx))) return;
  const [g] = await tx<{ credits: number; pass_id: string | null; reversed_at: Date | null }[]>`
    SELECT credits, pass_id, reversed_at FROM economy.store_grants
    WHERE platform = ${k.platform} AND store_transaction_id = ${k.txId} AND environment = ${k.environment} FOR UPDATE`;
  if (!g || g.reversed_at) return;
  const sourceId = `${k.platform}:${k.environment}:${k.txId}`;
  if (g.credits > 0 && cfg)
    await clawbackCredits(tx, k.userId, policyFrom(cfg), { sourceType: 'IAP_BUNDLE', sourceId }, k.now);
  if (g.pass_id) {
    await refundClubPass(tx, g.pass_id, k.now);
    const [daily] = await tx<{ total: string | null }[]>`
      SELECT sum(delta)::text AS total FROM economy.ledger
      WHERE user_id = ${k.userId} AND currency = 'gems' AND source_type = 'PASS_DAILY' AND source_id LIKE ${`${g.pass_id}:%`}`;
    const claimed = Number(daily?.total ?? 0);
    if (claimed > 0)
      await reverseWithDebt(tx, k.userId, 'gems', claimed, {
        sourceType: 'PASS_REFUND',
        sourceId,
        transactionGroup: newId(),
      });
  }
  await tx`UPDATE economy.store_grants SET reversed_at = ${new Date(k.now)}
           WHERE platform = ${k.platform} AND store_transaction_id = ${k.txId} AND environment = ${k.environment}`;
}
