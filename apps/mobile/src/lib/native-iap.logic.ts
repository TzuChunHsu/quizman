/**
 * Native App Store purchases (IAP-05, ADR 0031 and ADR 0032). The app never grants anything: it asks the server for a
 * purchase intent, passes the intent's token to StoreKit as appAccountToken, sends Apple's signed transaction to the
 * server, and finishes the StoreKit transaction only after a definite answer. A held answer (VERIFIED) leaves the
 * transaction unfinished, so StoreKit replays it and the server's reconciliation can still settle it.
 *
 * Pure flow only: the StoreKit binding (native-iap.ts) and the API calls are passed in, so this runs in vitest.
 */

/** The server's answer for one signed transaction (services/api iap-apple.ts AppleTransactionResult). */
export type NativeSettleStatus = 'VERIFIED' | 'GRANTED' | 'REFUNDED' | 'REJECTED' | 'OTHER_ACCOUNT';
export type NativeBuyResult = NativeSettleStatus | 'CANCELLED';

/** Answers after which StoreKit may forget the transaction. VERIFIED (held for review or reconciliation) is not one. */
export const FINAL_STATUSES: ReadonlySet<NativeSettleStatus> = new Set([
  'GRANTED',
  'REFUNDED',
  'REJECTED',
  'OTHER_ACCOUNT',
]);

export interface StorePurchase {
  productId: string;
  /** Apple's signed transaction (JWS). Sent to the server as is, never decoded or trusted on the device. */
  signedTransaction: string;
  /** the opaque StoreKit purchase, handed back to finish() */
  handle: unknown;
}

export interface NativeStore {
  /** localised prices by product id; products the store does not know are left out */
  prices(productIds: string[]): Promise<Record<string, string>>;
  /** null when the player cancelled or the purchase waits for approval (Ask to Buy); StoreKit replays it later */
  purchase(productId: string, appAccountToken: string): Promise<StorePurchase | null>;
  /** unfinished StoreKit transactions, replayed on launch and when the store page opens */
  unfinished(): Promise<StorePurchase[]>;
  finish(purchase: StorePurchase): Promise<void>;
}

export interface NativeApi {
  intent(productId: string): Promise<{ appAccountToken: string }>;
  /** POST /v1/iap/transactions with a fresh Idempotency-Key per attempt (the grant is unique per transaction) */
  submit(signedTransaction: string): Promise<{ status: NativeSettleStatus }>;
}

const KNOWN: ReadonlySet<string> = new Set(['VERIFIED', ...FINAL_STATUSES]);

/** Send one signed transaction and finish it in StoreKit only after a definite answer. */
export async function settleNativePurchase(
  api: NativeApi,
  store: NativeStore,
  purchase: StorePurchase,
): Promise<NativeSettleStatus> {
  const { status } = await api.submit(purchase.signedTransaction);
  // An answer this build does not know is treated as held: never finish what the server did not settle.
  if (!KNOWN.has(status)) return 'VERIFIED';
  if (FINAL_STATUSES.has(status)) await store.finish(purchase);
  return status;
}

/** Buy one product for the signed-in, linked account. The intent binds the purchase to that account on the server. */
export async function buyNativeProduct(
  api: NativeApi,
  store: NativeStore,
  productId: string,
  assertActive: () => void,
): Promise<NativeBuyResult> {
  const { appAccountToken } = await api.intent(productId);
  assertActive();
  const purchase = await store.purchase(productId, appAccountToken);
  if (!purchase) return 'CANCELLED';
  if (purchase.productId !== productId) throw new Error('商店回傳的商品不符，請稍後再試。');
  // No assertActive here: StoreKit already charged, and the server settles by the intent's owner whoever is signed in.
  return settleNativePurchase(api, store, purchase);
}

export interface RecoveryResult {
  granted: number;
  refunded: number;
  held: number;
  closed: number;
  failed: number;
}

/** Settle every unfinished StoreKit transaction. One failure never stops the others; each is retried next time. */
export async function recoverNativePurchases(api: NativeApi, store: NativeStore): Promise<RecoveryResult> {
  const result: RecoveryResult = { granted: 0, refunded: 0, held: 0, closed: 0, failed: 0 };
  for (const purchase of await store.unfinished()) {
    try {
      const status = await settleNativePurchase(api, store, purchase);
      if (status === 'GRANTED') result.granted++;
      else if (status === 'REFUNDED') result.refunded++;
      else if (status === 'VERIFIED') result.held++;
      else result.closed++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

/** Player-facing text for a finished buy (zh-TW). */
export function nativeResultText(result: NativeBuyResult): { kind: 'success' | 'info' | 'error'; text: string } | null {
  switch (result) {
    case 'GRANTED':
      return { kind: 'success', text: '已確認入帳，請查看錢包與背包。' };
    case 'REFUNDED':
      return { kind: 'info', text: '這筆訂單已退款。' };
    case 'VERIFIED':
      return { kind: 'info', text: '付款已收到，正在確認中，完成後會自動入帳。' };
    case 'OTHER_ACCOUNT':
      return { kind: 'info', text: '這筆購買屬於另一個帳號，已入帳到原本購買的帳號。' };
    case 'REJECTED':
      return { kind: 'error', text: '這筆交易無法入帳，請聯絡客服。' };
    case 'CANCELLED':
      return null;
  }
}

/** StoreKit can replay an older transaction for the same SKU. Only the current intent belongs to this buy.
 * Apple UUID casing is not significant. Other transactions stay available for recovery and server verification. */
export function purchaseForIntent<
  T extends { productId: string; appAccountToken?: string | null; purchaseToken?: string | null },
>(purchases: readonly T[], productId: string, token: string): T | undefined {
  if (!token) return undefined;
  return purchases.find(
    (p) =>
      p.productId === productId &&
      !!p.purchaseToken &&
      typeof p.appAccountToken === 'string' &&
      p.appAccountToken.toLowerCase() === token.toLowerCase(),
  );
}
