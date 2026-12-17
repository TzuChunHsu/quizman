/**
 * Platform purchase provider (config shop.iap.provider, ADR 0029).
 *
 * - flags.purchases=false is the stop switch ("disabled"): it closes every purchase (store top-ups and 造型館). Store
 *   webhooks keep running, so late grants, refunds and refund reversals are still processed and bought Club Pass days
 *   stay valid.
 * - The provider only affects store top-ups (/v1/shop purchasesEnabled and gemPacks); 造型館 purchases with 柯基幣 or
 *   汪鑽 follow flags.purchases alone.
 * - 'revenuecat': the current path (react-native-purchases + /webhooks/revenuecat).
 * - 'native': the self-hosted App Store / Google Play path. It is not built yet ({@link NATIVE_IAP_AVAILABLE}), so a
 *   release that selects it is refused at validation, and if one were active anyway the shop stays closed.
 *
 * Switching providers never stops the old path from settling what it already sold: /webhooks/revenuecat stays
 * mounted, and a store transaction is granted at most once across both paths because
 * economy.store_transactions is keyed by (platform, store_transaction_id, environment).
 */
import type { GameConfig } from '@ka/shared';

/** Flipped only by the PR that ships the native purchase path, with its tests. */
export const NATIVE_IAP_AVAILABLE = false;

type IapConfig = Pick<GameConfig, 'flags'> & { shop: Pick<GameConfig['shop'], 'iap'> };

/** Whether new store top-ups (App Store / Google Play products) may be offered under this configuration. */
export function purchasesOpen(config: IapConfig): boolean {
  if (!config.flags.purchases) return false;
  switch (config.shop.iap.provider) {
    case 'revenuecat':
      return true;
    case 'native':
      return NATIVE_IAP_AVAILABLE;
  }
}

/** Release-validation errors for the provider setting (empty when the release may be published). */
export function iapProviderErrors(config: IapConfig): string[] {
  if (config.shop.iap.provider === 'native' && !NATIVE_IAP_AVAILABLE)
    return ['shop.iap.provider: "native" is not available in this build (ADR 0029); use "revenuecat"'];
  return [];
}
