/**
 * Platform purchases through RevenueCat. The app never grants anything itself: 汪鑽, 破冰首儲包 extras and 俱樂部月卡
 * days come ONLY from the server's verified webhook, and the app then refreshes its own balance. Every product is a
 * one-time (non-renewing) purchase, the 30-day pass included.
 */
import { Platform } from 'react-native';
import Purchases from 'react-native-purchases';
import { useSession } from '../state/session';
import { APP_CONFIG } from './config';
import { createPurchaseAccountGate } from './purchase-account';

export const storePlatform = Platform.OS === 'ios' ? 'app_store' : 'play_store';

/** Purchases are possible in this build only when a RevenueCat public key is configured for the platform. */
export const purchasesConfigured = () =>
  (Platform.OS === 'ios' || Platform.OS === 'android') &&
  !!(Platform.OS === 'ios' ? APP_CONFIG.revenuecatAppleKey : APP_CONFIG.revenuecatGoogleKey);

const forAccount = createPurchaseAccountGate(
  {
    configure(userId) {
      const apiKey = Platform.OS === 'ios' ? APP_CONFIG.revenuecatAppleKey : APP_CONFIG.revenuecatGoogleKey;
      if (!purchasesConfigured() || !apiKey) throw new Error('購買尚未開放');
      Purchases.configure({ apiKey, appUserID: userId });
    },
    logIn: (userId) => Purchases.logIn(userId),
  },
  (userId) => {
    const { signedIn, me } = useSession.getState();
    return signedIn && !!me && !me.isGuest && me.userId === userId;
  },
);

/** Localised store prices for product ids, or an empty map when the store can't answer (not set up yet). */
export async function storePrices(
  userId: string,
  productIds: string[],
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  if (!purchasesConfigured() || productIds.length === 0) return {};
  try {
    return await forAccount(
      userId,
      async (assertActive) => {
        const products = await Purchases.getProducts(productIds, Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION);
        assertActive();
        return Object.fromEntries(products.map((p) => [p.identifier, p.priceString]));
      },
      signal,
    );
  } catch {
    return {};
  }
}

/** Buy one product; resolves after the store charged. The caller polls the server for the grant. */
export async function buyProduct(userId: string, productId: string) {
  return forAccount(userId, async (assertActive) => {
    const products = await Purchases.getProducts([productId], Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION);
    const product = products.find((candidate) => candidate.identifier === productId);
    if (!product) throw new Error('商品暫時無法購買');
    assertActive();
    const receipt = await Purchases.purchaseStoreProduct(product);
    // Keep the original account's receipt even if the user signs out while the native sheet is open.
    return receipt.transaction.transactionIdentifier;
  });
}
