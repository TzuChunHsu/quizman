/**
 * Store top-up controls (config flags.purchases, shop.iap.enabled and shop.iap.provider, ADR 0030).
 *
 * New store top-ups (儲值與禮包: App Store / Google Play products) are offered only when all of these hold:
 *
 * - flags.purchases is on (the global shop switch; off also closes the 造型館),
 * - shop.iap.enabled is on (the top-up switch; off leaves the 造型館 open),
 * - the selected provider is available in this build ('revenuecat' is; 'native' is not built yet,
 *   {@link NATIVE_IAP_AVAILABLE}),
 *
 * and the existing per-player rules still apply on top (guests cannot buy; see /v1/shop).
 *
 * 造型館 purchases with 柯基幣 or 汪鑽 follow flags.purchases alone and never read shop.iap.
 *
 * None of these switches stops settlement. /webhooks/revenuecat stays mounted and grants or revokes what the stores
 * already sold, /v1/shop/delivery keeps answering pending-receipt checks, refunds and refund reversals are applied,
 * and bought Club Pass days and inventory stay valid. A store transaction is granted at most once across both
 * providers because economy.store_transactions is keyed by (platform, store_transaction_id, environment).
 */
import type { GameConfig } from '@ka/shared';

/** Flipped only by the PR that ships the native purchase path, with its tests. */
export const NATIVE_IAP_AVAILABLE = false;

type IapConfig = Pick<GameConfig, 'flags'> & { shop: Pick<GameConfig['shop'], 'iap'> };

/** Whether the configured provider can sell in this build. Unknown values are never available (fail closed). */
export function iapProviderAvailable(provider: unknown): boolean {
  switch (provider) {
    case 'revenuecat':
      return true;
    case 'native':
      return NATIVE_IAP_AVAILABLE;
    default:
      return false;
  }
}

/** Whether new store top-ups may be offered under this configuration. Anything malformed fails closed. */
export function topUpsOpen(config: IapConfig): boolean {
  if (config.flags?.purchases !== true) return false;
  const iap = config.shop?.iap as { enabled?: unknown; provider?: unknown } | undefined;
  if (iap?.enabled !== true) return false;
  return iapProviderAvailable(iap.provider);
}

/** Whether 造型館 purchases with in-game currency are open. Deliberately independent of shop.iap. */
export function cosmeticPurchasesOpen(config: Pick<GameConfig, 'flags'>): boolean {
  return config.flags?.purchases === true;
}

/** Release-validation errors for the provider setting (empty when the release may be published). */
export function iapProviderErrors(config: IapConfig): string[] {
  const provider = (config.shop?.iap as { provider?: unknown } | undefined)?.provider;
  if (provider === 'native' && !NATIVE_IAP_AVAILABLE)
    return ['shop.iap.provider: "native" is not available in this build (ADR 0030); use "revenuecat"'];
  if (!iapProviderAvailable(provider))
    return [`shop.iap.provider: unsupported value ${JSON.stringify(provider ?? null)}; use "revenuecat"`];
  return [];
}
