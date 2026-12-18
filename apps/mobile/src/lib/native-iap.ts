/**
 * StoreKit binding for native purchases (IAP-05, ADR 0032). expo-iap is excluded from autolinking in every build but
 * the native-iap TestFlight profile, so this module first asks whether the native module is linked and only then
 * loads expo-iap. RevenueCat (purchases.ts) stays the store client everywhere else; the two are never used together.
 */
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { api, newKey } from './api';
import { purchaseForIntent } from './native-iap.logic';
import type { NativeApi, NativeSettleStatus, NativeStore, StorePurchase } from './native-iap.logic';

/** Whether this build carries the native StoreKit module (only the native-iap profile on iOS). */
export const nativeIapLinked = (): boolean => Platform.OS === 'ios' && requireOptionalNativeModule('ExpoIap') !== null;

type ExpoIap = typeof import('expo-iap');
let loaded: Promise<ExpoIap> | null = null;
function expoIap(): Promise<ExpoIap> {
  if (!nativeIapLinked()) return Promise.reject(new Error('購買尚未開放'));
  loaded ??= import('expo-iap').then(async (iap) => {
    await iap.initConnection();
    return iap;
  });
  loaded.catch(() => {
    loaded = null;
  });
  return loaded;
}

type Purchase = Awaited<ReturnType<ExpoIap['getPendingTransactionsIOS']>>[number];
const toStorePurchase = (p: Purchase): StorePurchase | null =>
  p.purchaseToken ? { productId: p.productId, signedTransaction: p.purchaseToken, handle: p } : null;

export const nativeStore: NativeStore = {
  async prices(productIds) {
    if (productIds.length === 0) return {};
    const iap = await expoIap();
    const products = (await iap.fetchProducts({ skus: productIds, type: 'in-app' })) ?? [];
    return Object.fromEntries(products.map((p) => [p.id, p.displayPrice]));
  },
  async purchase(productId, appAccountToken) {
    const iap = await expoIap();
    try {
      const result = await iap.requestPurchase({
        request: { apple: { sku: productId, appAccountToken } },
        type: 'in-app',
      });
      const purchases = (Array.isArray(result) ? result : result ? [result] : []) as Purchase[];
      const match = purchaseForIntent(purchases, productId, appAccountToken);
      if (match) return toStorePurchase(match);
    } catch (e) {
      if ((e as { code?: unknown }).code === iap.ErrorCode.UserCancelled) return null;
      throw e;
    }
    // Some StoreKit paths report the purchase only to the transaction queue; pick it up from there.
    const pending = await iap.getPendingTransactionsIOS();
    const queued = purchaseForIntent(pending, productId, appAccountToken);
    return queued ? toStorePurchase(queued) : null;
  },
  async unfinished() {
    const iap = await expoIap();
    return (await iap.getPendingTransactionsIOS()).flatMap((p) => toStorePurchase(p) ?? []);
  },
  async finish(purchase) {
    const iap = await expoIap();
    await iap.finishTransaction({ purchase: purchase.handle as Purchase, isConsumable: true });
  },
};

export const nativeApi: NativeApi = {
  intent: (productId) =>
    api<{ appAccountToken: string }>('/v1/iap/intents', {
      method: 'POST',
      body: { platform: 'app_store', productId },
      idempotencyKey: newKey(),
    }),
  submit: (signedTransaction) =>
    api<{ status: NativeSettleStatus }>('/v1/iap/transactions', {
      method: 'POST',
      body: { platform: 'app_store', signedTransaction },
      idempotencyKey: newKey(),
    }),
};
