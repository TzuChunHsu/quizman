/**
 * Store top-up controls (ADR 0030, ADR 0040).
 *
 * New store top-ups (儲值與禮包: App Store / Google Play products) are offered only when all of these hold:
 *
 * - flags.purchases is on (the global shop switch; off also closes the 造型館),
 * - shop.iap.enabled is on (the top-up switch; off leaves the 造型館 open),
 * - this deployment can verify purchases of the player's store ({@link storeReady}): without the store's keys a payment
 *   could be taken but never confirmed, so nothing is sold there.
 *
 * and the existing per-player rules still apply on top (guests cannot buy; see /v1/shop).
 *
 * 造型館 purchases with 柯基幣 or 汪鑽 follow flags.purchases alone and never read shop.iap.
 *
 * Neither switch stops settlement: store notifications, transactions the app still has to deliver, refunds, Club Pass
 * days and inventory keep working whatever they say. A store transaction is granted at most once because
 * economy.store_transactions is keyed by (platform, store_transaction_id, environment).
 */
import type { GameConfig } from '@ka/shared';
import type { Deps } from '../deps';
import type { StorePlatform } from './store-settlement';

type IapConfig = Pick<GameConfig, 'flags'> & { shop: Pick<GameConfig['shop'], 'iap'> };

/** Whether new store top-ups may be offered under this configuration. Anything malformed fails closed. */
export function topUpsOpen(config: IapConfig): boolean {
  return config.flags?.purchases === true && config.shop?.iap?.enabled === true;
}

/** Whether this deployment holds what it needs to verify purchases of a store. */
export function storeReady(d: Pick<Deps, 'appleVerifier' | 'playApi'>, platform: StorePlatform): boolean {
  return platform === 'app_store' ? !!d.appleVerifier : !!d.playApi;
}

/** Whether 造型館 purchases with in-game currency are open. Deliberately independent of shop.iap. */
export function cosmeticPurchasesOpen(config: Pick<GameConfig, 'flags'>): boolean {
  return config.flags?.purchases === true;
}
