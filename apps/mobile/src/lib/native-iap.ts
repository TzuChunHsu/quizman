/**
 * The device side of store purchases (ADR 0032, ADR 0040): StoreKit on iPhone and Google Play Billing on Android, both
 * through expo-iap. The module is loaded on first use, so the web preview and a build without it keep working with
 * top-ups closed. The app never grants anything; see native-iap.logic.ts.
 */
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { api, newKey } from './api';
import { purchaseForIntent, recoverNativePurchases } from './native-iap.logic';
import type { NativeApi, NativeSettleStatus, NativeStore, RecoveryResult, StorePurchase } from './native-iap.logic';

const android = Platform.OS === 'android';
export const storePlatform = android ? 'play_store' : 'app_store';

/** Whether this build can talk to its store. */
export const nativeIapLinked = (): boolean =>
  (android || Platform.OS === 'ios') && requireOptionalNativeModule('ExpoIap') !== null;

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

type Purchase = Awaited<ReturnType<ExpoIap['getAvailablePurchases']>>[number];
/** purchaseToken is Apple's signed transaction on iPhone and Google's purchase token on Android. */
const toStorePurchase = (p: Purchase): StorePurchase | null =>
  p.purchaseToken ? { productId: p.productId, evidence: p.purchaseToken, handle: p } : null;
/** The purchase intent the store echoes back. */
const intentOf = (p: Purchase): string | null | undefined =>
  'appAccountToken' in p ? p.appAccountToken : 'obfuscatedAccountIdAndroid' in p ? p.obfuscatedAccountIdAndroid : null;

/** Purchases the store still holds for this app: every product here is consumed once the server has settled it. */
async function held(iap: ExpoIap): Promise<Purchase[]> {
  return (android ? await iap.getAvailablePurchases() : await iap.getPendingTransactionsIOS()) as Purchase[];
}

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
        request: {
          apple: { sku: productId, appAccountToken },
          google: { skus: [productId], obfuscatedAccountId: appAccountToken },
        },
        type: 'in-app',
      });
      const purchases = (Array.isArray(result) ? result : result ? [result] : []) as Purchase[];
      const match = purchaseForIntent(purchases, productId, appAccountToken, intentOf);
      if (match) return toStorePurchase(match);
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      if (code === iap.ErrorCode.UserCancelled) return null;
      // an earlier purchase of this product has not been delivered yet: deliver it instead of charging again
      if (code === iap.ErrorCode.AlreadyOwned) throw new Error('上一筆付款還在入帳，請稍候再試。');
      throw e;
    }
    // Some store paths report the purchase only to the transaction queue; pick it up from there.
    const queued = purchaseForIntent(await held(iap), productId, appAccountToken, intentOf);
    return queued ? toStorePurchase(queued) : null;
  },
  async unfinished() {
    return (await held(await expoIap())).flatMap((p) => toStorePurchase(p) ?? []);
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
      body: { platform: storePlatform, productId },
      idempotencyKey: newKey(),
    }),
  submit: (evidence) =>
    api<{ status: NativeSettleStatus }>('/v1/iap/transactions', {
      method: 'POST',
      body: {
        platform: storePlatform,
        ...(android ? { purchaseToken: evidence } : { signedTransaction: evidence }),
      },
      idempotencyKey: newKey(),
    }),
};

let busy = false;
/** Runs one store operation at a time, so a recovery never competes with a purchase for the same transaction. */
export async function withStore<T>(work: () => Promise<T>): Promise<T | null> {
  if (busy) return null;
  busy = true;
  try {
    return await work();
  } finally {
    busy = false;
  }
}

/** Deliver what the store still holds (a purchase interrupted by a closed app or a lost connection). */
export const recoverStorePurchases = (): Promise<RecoveryResult | null> =>
  nativeIapLinked() ? withStore(() => recoverNativePurchases(nativeApi, nativeStore)) : Promise.resolve(null);
