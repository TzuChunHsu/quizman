/**
 * Provider-neutral store settlement (ADR 0031, task IAP-02). The only code that grants or reverses a store purchase.
 *
 * Every store adapter (App Store in ./iap-apple.ts, Google Play in ./iap-google.ts, both through ./iap-ledger.ts) parses and
 * verifies its own input, then calls {@link settlePurchase} or {@link settleRefund} inside a database transaction.
 * The rules live here once:
 * - Gems come from the append-only SKU history; old purchases keep their mapping when a release changes prices.
 * - A store transaction is granted at most once across all providers, keyed by
 *   (platform, store_transaction_id, environment) in economy.store_transactions.
 * - Guests and deleted accounts are never granted (Owner decision 2026-12-11: buying needs a linked account).
 * - A refund reverses the grant; if gems were already spent, the shortfall becomes wallet debt (never negative).
 * - Purchases and refunds are not ordered: a refund that arrives first is kept in economy.early_refunds and the late
 *   purchase is recorded as REFUNDED without a grant (KI-REV-05). Both take the same per-transaction advisory lock
 *   ({@link storeLock}); the lock is re-entrant, so an adapter may take it first to read its own records.
 * - Store products with extras (config shop.products): the extras are recorded once per transaction in
 *   economy.store_grants and reversed from that record on refund; over a product's purchase limit only the gems are
 *   granted, and a refunded purchase still counts toward the limit (Owner D2).
 */
import type { AnySql, TxSql } from '@ka/db';
import type { GameConfig, StoreProductKind } from '@ka/shared';
import { newId } from '../lib/ids';
import { grantClubPass, refundClubPass } from './club';
import { clawbackCredits, grantCredits, policyFrom } from './credits';

import { credit, ensureWallets, reverseWithDebt } from './wallet';

export type StorePlatform = 'app_store' | 'play_store';
export type StoreEnvironment = 'SANDBOX' | 'PRODUCTION';

export interface StoreTransactionRef {
  platform: StorePlatform;
  txId: string;
  environment: StoreEnvironment;
}

export interface StorePurchase extends StoreTransactionRef {
  userId: string;
  productId: string;
  /** provider event or evidence reference, stored on the grant record for support */
  eventId: string;
  purchasedAt: Date | null;
}

export type StoreRefund = Omit<StorePurchase, 'purchasedAt'>;

export interface SettlementOutcome {
  status: 'PROCESSED' | 'IGNORED';
  detail?: string;
}

export interface SettlementOptions {
  now: number;
  config?: GameConfig;
}

/** Whether a store product's extras are on: the starter pack and the club pass have their own switches. */
export function storeProductLive(flags: { starterPack: boolean; clubPass: boolean }, kind: StoreProductKind): boolean {
  if (kind === 'STARTER') return flags.starterPack;
  return kind === 'CLUB_PASS' ? flags.clubPass : true;
}

/** One lock per store transaction, so a purchase and its refund settled at the same time cannot miss each other. */
export async function storeLock(tx: TxSql, ref: StoreTransactionRef): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`iap:${ref.platform}:${ref.environment}:${ref.txId}`}, 0))`;
}

const sourceIdOf = (ref: StoreTransactionRef) => `${ref.platform}:${ref.environment}:${ref.txId}`;

/** The grant record's status for a store transaction, if any (read under the caller's lock). */
export async function grantStatus(tx: TxSql, ref: StoreTransactionRef): Promise<'GRANTED' | 'REFUNDED' | null> {
  const [row] = await tx<{ status: 'GRANTED' | 'REFUNDED' }[]>`
    SELECT status FROM economy.store_transactions
    WHERE platform = ${ref.platform} AND store_transaction_id = ${ref.txId} AND environment = ${ref.environment}`;
  return row?.status ?? null;
}

/** Grant a verified store purchase once. Call inside a transaction; takes the per-transaction lock itself. */
export async function settlePurchase(tx: TxSql, p: StorePurchase, opts: SettlementOptions): Promise<SettlementOutcome> {
  await storeLock(tx, p);
  const [sku] = await tx<
    { gems: number }[]
  >`SELECT gems FROM content.store_sku_history WHERE platform = ${p.platform} AND product_id = ${p.productId}`;
  if (!sku) return { status: 'IGNORED', detail: 'unknown product' };
  const [profile] = await tx<
    { is_guest: boolean; deleted_at: Date | null }[]
  >`SELECT is_guest, deleted_at FROM game.profiles WHERE user_id = ${p.userId}`;
  if (!profile || profile.deleted_at) return { status: 'IGNORED', detail: 'unknown or deleted player' };
  // Owner decision 2026-12-11: buying needs a Google, Facebook or Apple sign-in. The app asks a guest to link first; a
  // guest purchase that still arrives (modified client) grants nothing and stays recorded by the adapter with the store
  // transaction id, so support or a later retry can settle it after the player links.
  if (profile.is_guest) return { status: 'IGNORED', detail: 'guest account (link Google, Facebook or Apple to buy)' };
  const [early] = await tx<{ user_id: string }[]>`
    SELECT user_id FROM economy.early_refunds
    WHERE platform = ${p.platform} AND store_transaction_id = ${p.txId} AND environment = ${p.environment} FOR UPDATE`;
  if (early) {
    const rec = await tx`
      INSERT INTO economy.store_transactions (platform, store_transaction_id, environment, user_id, product_id, gems, status, event_id, purchased_at)
      VALUES (${p.platform}, ${p.txId}, ${p.environment}, ${p.userId}, ${p.productId}, ${sku.gems}, 'REFUNDED', ${p.eventId}, ${p.purchasedAt})
      ON CONFLICT DO NOTHING RETURNING store_transaction_id`;
    if (rec.length === 0) return { status: 'IGNORED', detail: 'transaction already recorded' };
    await tx`UPDATE economy.early_refunds SET matched_at = ${new Date(opts.now)}
             WHERE platform = ${p.platform} AND store_transaction_id = ${p.txId} AND environment = ${p.environment}`;
    await tx`INSERT INTO economy.refund_adjustments (platform, store_transaction_id, environment, user_id, gems_reversed, debt_added)
             VALUES (${p.platform}, ${p.txId}, ${p.environment}, ${p.userId}, 0, 0) ON CONFLICT DO NOTHING`;
    return { status: 'PROCESSED', detail: 'purchase was refunded before it arrived; nothing granted' };
  }
  const ins = await tx`
    INSERT INTO economy.store_transactions (platform, store_transaction_id, environment, user_id, product_id, gems, status, event_id, purchased_at)
    VALUES (${p.platform}, ${p.txId}, ${p.environment}, ${p.userId}, ${p.productId}, ${sku.gems}, 'GRANTED', ${p.eventId}, ${p.purchasedAt})
    ON CONFLICT DO NOTHING RETURNING store_transaction_id`;
  if (ins.length === 0) return { status: 'IGNORED', detail: 'transaction already granted' };
  await ensureWallets(tx, p.userId);
  await credit(tx, p.userId, 'gems', sku.gems, {
    sourceType: 'IAP',
    sourceId: sourceIdOf(p),
    transactionGroup: newId(),
  });
  const extras = await grantProductExtras(tx, opts.config, {
    platform: p.platform,
    txId: p.txId,
    environment: p.environment,
    userId: p.userId,
    productId: p.productId,
    now: opts.now,
  });
  await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op, payload) VALUES ('purchase', ${p.txId}, 'UPSERT', ${tx.json({ userId: p.userId, productId: p.productId, gems: sku.gems, platform: p.platform })})`;
  return { status: 'PROCESSED', detail: extras };
}

/**
 * Reverse a refunded store purchase once. Call inside a transaction; takes the per-transaction lock itself. A refund
 * for a purchase not seen yet is kept until the purchase arrives; `r.userId` and `r.productId` are only used then.
 */
export async function settleRefund(tx: TxSql, r: StoreRefund, opts: SettlementOptions): Promise<SettlementOutcome> {
  await storeLock(tx, r);
  const [t] = await tx<{ user_id: string; gems: number; status: string }[]>`
    SELECT user_id, gems, status FROM economy.store_transactions
    WHERE platform = ${r.platform} AND store_transaction_id = ${r.txId} AND environment = ${r.environment} FOR UPDATE`;
  if (!t) {
    const kept = await tx`
      INSERT INTO economy.early_refunds (platform, store_transaction_id, environment, user_id, product_id, event_id)
      VALUES (${r.platform}, ${r.txId}, ${r.environment}, ${r.userId}, ${r.productId}, ${r.eventId})
      ON CONFLICT DO NOTHING RETURNING store_transaction_id`;
    return kept.length
      ? { status: 'PROCESSED', detail: 'refund kept until its purchase arrives' }
      : { status: 'IGNORED', detail: 'already refunded' };
  }
  if (t.status === 'REFUNDED') return { status: 'IGNORED', detail: 'already refunded' };
  const rev = await reverseWithDebt(tx, t.user_id, 'gems', t.gems, {
    sourceType: 'IAP_REFUND',
    sourceId: sourceIdOf(r),
    transactionGroup: newId(),
  });
  await reverseProductExtras(tx, opts.config, {
    platform: r.platform,
    txId: r.txId,
    environment: r.environment,
    userId: t.user_id,
    now: opts.now,
  });
  await tx`UPDATE economy.store_transactions SET status = 'REFUNDED' WHERE platform = ${r.platform} AND store_transaction_id = ${r.txId} AND environment = ${r.environment}`;
  await tx`INSERT INTO economy.refund_adjustments (platform, store_transaction_id, environment, user_id, gems_reversed, debt_added)
           VALUES (${r.platform}, ${r.txId}, ${r.environment}, ${t.user_id}, ${rev.reversed}, ${rev.debtAdded})`;
  return { status: 'PROCESSED', detail: rev.debtAdded > 0 ? `debt ${rev.debtAdded}` : undefined };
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
  if (!storeProductLive(cfg.flags, product.kind))
    return product.kind === 'STARTER' ? 'starter pack off: gems only' : 'club pass off: gems only';

  const [prior] = await tx`
    SELECT 1 FROM economy.store_grants WHERE platform = ${k.platform} AND store_transaction_id = ${k.txId} AND environment = ${k.environment}`;
  if (prior) return 'extras already granted';
  let overLimit = false;
  if (product.purchaseLimit > 0) {
    // Owner D2 (2026-12-12): a refunded purchase still uses up the limit, so buy → refund → buy again cannot
    // collect the extras twice; only the gems come with a repeat buy.
    const [n] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.store_grants
      WHERE user_id = ${k.userId} AND product_id = ${k.productId} AND NOT over_limit`;
    overLimit = (n?.n ?? 0) >= product.purchaseLimit;
  }
  const sourceId = `${k.platform}:${k.environment}:${k.txId}`;
  let passId: string | null = null;
  // what this purchase really gave: only these come back on a refund
  const granted: string[] = [];
  let { bonusGems, coins } = product;
  if (!overLimit) {
    for (const itemId of product.itemIds) {
      const [added] = await tx`
        INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${k.userId}, ${itemId}, 'PURCHASE')
        ON CONFLICT DO NOTHING RETURNING item_id`;
      if (added) granted.push(itemId);
    }
    const twice = await ownedItemValue(
      tx,
      product.itemIds.filter((id) => !granted.includes(id)),
    );
    bonusGems += twice.gems;
    coins += twice.coins;
    const bonus = { sourceType: 'IAP_BUNDLE', sourceId, transactionGroup: newId() };
    if (bonusGems > 0) await credit(tx, k.userId, 'gems', bonusGems, bonus);
    if (coins > 0) await credit(tx, k.userId, 'coins', coins, bonus);
    if (product.credits > 0)
      await grantCredits(
        tx,
        k.userId,
        policyFrom(cfg),
        product.credits,
        { sourceType: 'IAP_BUNDLE', sourceId, lotSource: 'FREE_GRANT' },
        k.now,
      );
    if (product.kind === 'CLUB_PASS')
      passId = (await grantClubPass(tx, k.userId, sourceId, product.passDays, k.now)).passId;
  }
  await tx`
    INSERT INTO economy.store_grants (platform, store_transaction_id, environment, user_id, product_id, kind, gems, coins, credits, item_ids, pass_id, over_limit)
    VALUES (${k.platform}, ${k.txId}, ${k.environment}, ${k.userId}, ${k.productId}, ${product.kind},
            ${overLimit ? 0 : bonusGems}, ${overLimit ? 0 : coins}, ${overLimit ? 0 : product.credits}, ${granted}, ${passId}, ${overLimit})`;
  return overLimit ? 'over purchase limit: gems only' : undefined;
}

/**
 * What a pack pays for an item its buyer already has (Owner 2026-12-23): the item's price in the shop today. An item
 * that is never sold on its own is worth nothing here, so the monthly pass does not pay for its cat every month.
 */
export async function ownedItemValue(tx: AnySql, itemIds: readonly string[]): Promise<{ gems: number; coins: number }> {
  const out = { gems: 0, coins: 0 };
  if (!itemIds.length) return out;
  for (const r of await tx<{ currency: 'gems' | 'coins'; price: number }[]>`
    SELECT i.currency, i.price FROM content.release_shop_items i
    JOIN content.active_release a ON a.release_id = i.release_id
    WHERE i.item_id = ANY(${[...itemIds]}::text[]) AND i.price > 0 AND i.currency IS NOT NULL AND NOT i.unlock_only
      AND (i.available_to IS NULL OR i.available_to > now())`)
    out[r.currency] += Number(r.price);
  return out;
}

/**
 * Undo what grantProductExtras gave: bonus 汪鑽 and 柯基幣 back (a shortfall becomes debt), 靈感 back (never below zero),
 * the looks this purchase added taken off and out of the wardrobe (Owner 2026-12-23, replacing D2's "stay"), the pass
 * ends, gems claimed from it reversed.
 */
async function reverseProductExtras(tx: TxSql, cfg: GameConfig | undefined, k: GrantKey): Promise<void> {
  const [g] = await tx<
    {
      gems: number;
      coins: number;
      credits: number;
      item_ids: string[];
      pass_id: string | null;
      reversed_at: Date | null;
    }[]
  >`
    SELECT gems, coins, credits, item_ids, pass_id, reversed_at FROM economy.store_grants
    WHERE platform = ${k.platform} AND store_transaction_id = ${k.txId} AND environment = ${k.environment} FOR UPDATE`;
  if (!g || g.reversed_at) return;
  const sourceId = `${k.platform}:${k.environment}:${k.txId}`;
  for (const [currency, amount] of [
    ['gems', Number(g.gems)],
    ['coins', Number(g.coins)],
  ] as const)
    if (amount > 0)
      await reverseWithDebt(tx, k.userId, currency, amount, {
        sourceType: 'IAP_BUNDLE_REFUND',
        sourceId,
        transactionGroup: newId(),
      });
  if (g.credits > 0 && cfg)
    await clawbackCredits(tx, k.userId, policyFrom(cfg), { sourceType: 'IAP_BUNDLE', sourceId }, k.now);
  if (g.item_ids.length) {
    await tx`DELETE FROM economy.equipment WHERE user_id = ${k.userId} AND item_id = ANY(${g.item_ids}::text[])`;
    await tx`DELETE FROM economy.inventory
             WHERE user_id = ${k.userId} AND item_id = ANY(${g.item_ids}::text[]) AND source = 'PURCHASE'`;
  }
  if (g.pass_id) {
    await refundClubPass(tx, g.pass_id, k.now);
    const daily = await tx<{ currency: 'gems' | 'coins'; total: string }[]>`
      SELECT currency, sum(delta)::text AS total FROM economy.ledger
      WHERE user_id = ${k.userId} AND source_type = 'PASS_DAILY' AND source_id LIKE ${`${g.pass_id}:%`}
      GROUP BY currency`;
    for (const d of daily)
      await reverseWithDebt(tx, k.userId, d.currency, Number(d.total), {
        sourceType: 'PASS_REFUND',
        sourceId,
        transactionGroup: newId(),
      });
  }
  await tx`UPDATE economy.store_grants SET reversed_at = ${new Date(k.now)}
           WHERE platform = ${k.platform} AND store_transaction_id = ${k.txId} AND environment = ${k.environment}`;
}
