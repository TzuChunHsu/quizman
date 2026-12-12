/**
 * Platform purchases through RevenueCat. The app never grants anything itself: 汪鑽, 破冰首儲包 extras and 俱樂部月卡
 * days come ONLY from the server's verified webhook, and the app then refreshes its own balance. Every product is a
 * one-time (non-renewing) purchase, the 30-day pass included.
 */
import { Platform } from 'react-native';
import Purchases from 'react-native-purchases';
import { APP_CONFIG } from './config';

let rcUser: string | null = null;

export const storePlatform = Platform.OS === 'ios' ? 'app_store' : 'play_store';

/** Purchases are possible in this build only when a RevenueCat public key is configured for the platform. */
export const purchasesConfigured = () =>
  (Platform.OS === 'ios' || Platform.OS === 'android') &&
  !!(Platform.OS === 'ios' ? APP_CONFIG.revenuecatAppleKey : APP_CONFIG.revenuecatGoogleKey);

export async function ensureRevenueCat(userId: string) {
  if (rcUser === userId) return;
  if (rcUser) {
    // another account signed in since the SDK was set up: purchases must go to the account that is signed in now
    await Purchases.logIn(userId);
    rcUser = userId;
    return;
  }
  const apiKey = Platform.OS === 'ios' ? APP_CONFIG.revenuecatAppleKey : APP_CONFIG.revenuecatGoogleKey;
  if (!apiKey) throw new Error('購買尚未開放');
  Purchases.configure({ apiKey, appUserID: userId }); // fixed app_user_id = our user id
  rcUser = userId;
}

/** Localised store prices for product ids, or an empty map when the store can't answer (not set up yet). */
export async function storePrices(userId: string, productIds: string[]): Promise<Record<string, string>> {
  if (!purchasesConfigured() || productIds.length === 0) return {};
  try {
    await ensureRevenueCat(userId);
    const ps = await Purchases.getProducts(productIds, Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION);
    return Object.fromEntries(ps.map((p) => [p.identifier, p.priceString]));
  } catch {
    return {};
  }
}

/** Buy one product; resolves after the store charged. The caller polls the server for the grant. */
export async function buyProduct(userId: string, productId: string) {
  await ensureRevenueCat(userId);
  const products = await Purchases.getProducts([productId], Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION);
  const p = products[0];
  if (!p) throw new Error('商品暫時無法購買');
  if (p.identifier !== productId || rcUser !== userId) throw new Error('帳號或商品已變更，請重新確認。');
  const receipt = await Purchases.purchaseStoreProduct(p);
  return receipt.transaction.transactionIdentifier;
}
