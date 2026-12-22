/**
 * Store purchases (ADR 0031, 0032, 0040), the same on both platforms. The app never grants anything: it asks the server
 * for a purchase intent, passes the intent's token to the store (StoreKit appAccountToken, Play obfuscatedAccountId),
 * sends the store's evidence to the server, and finishes the store transaction only after a definite answer. A held
 * answer (VERIFIED) or an unpaid one (PENDING) leaves it unfinished, so the store returns it and it is sent again.
 *
 * Pure flow only: the store binding (native-iap.ts) and the API calls are passed in, so this runs in vitest.
 */

/** The server's answer for one purchase (services/api iap-ledger.ts StoreTransactionResult). */
/** PENDING: Google Play waits for the payment (for example cash at a shop) */
export type NativeSettleStatus = 'PENDING' | 'VERIFIED' | 'GRANTED' | 'REFUNDED' | 'REJECTED' | 'OTHER_ACCOUNT';
export type NativeBuyResult = NativeSettleStatus | 'CANCELLED';

/** Answers after which the store may forget the transaction. VERIFIED (held for review) and PENDING are not. */
export const FINAL_STATUSES: ReadonlySet<NativeSettleStatus> = new Set([
  'GRANTED',
  'REFUNDED',
  'REJECTED',
  'OTHER_ACCOUNT',
]);

export interface StorePurchase {
  productId: string;
  /** Apple's signed transaction or Google's purchase token. Sent as is, never decoded or trusted on the device. */
  evidence: string;
  /** the opaque store purchase, handed back to finish() */
  handle: unknown;
}

export interface NativeStore {
  /** localised prices by product id; products the store does not know are left out */
  prices(productIds: string[]): Promise<Record<string, string>>;
  /** null when the player cancelled or the purchase waits for approval (Ask to Buy); the store returns it later */
  purchase(productId: string, appAccountToken: string): Promise<StorePurchase | null>;
  /** purchases the store still holds, sent again on launch */
  unfinished(): Promise<StorePurchase[]>;
  finish(purchase: StorePurchase): Promise<void>;
}

export interface NativeApi {
  intent(productId: string): Promise<{ appAccountToken: string }>;
  /** POST /v1/iap/transactions with a fresh Idempotency-Key per attempt (the grant is unique per transaction) */
  submit(evidence: string): Promise<{ status: NativeSettleStatus }>;
}

const KNOWN: ReadonlySet<string> = new Set(['PENDING', 'VERIFIED', ...FINAL_STATUSES]);

/** Send one purchase and finish it in the store only after a definite answer. */
export async function settleNativePurchase(
  api: NativeApi,
  store: NativeStore,
  purchase: StorePurchase,
): Promise<NativeSettleStatus> {
  const { status } = await api.submit(purchase.evidence);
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
  // No assertActive here: the store already charged, and the server settles by the intent's owner whoever is signed in.
  return settleNativePurchase(api, store, purchase);
}

export interface RecoveryResult {
  granted: number;
  refunded: number;
  held: number;
  closed: number;
  failed: number;
}

/** Settle every purchase the store still holds. One failure never stops the others; each is retried next time. */
export async function recoverNativePurchases(api: NativeApi, store: NativeStore): Promise<RecoveryResult> {
  const result: RecoveryResult = { granted: 0, refunded: 0, held: 0, closed: 0, failed: 0 };
  for (const purchase of await store.unfinished()) {
    try {
      const status = await settleNativePurchase(api, store, purchase);
      if (status === 'GRANTED') result.granted++;
      else if (status === 'REFUNDED') result.refunded++;
      else if (status === 'VERIFIED' || status === 'PENDING') result.held++;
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
    case 'PENDING':
      return { kind: 'info', text: '付款還沒完成，付清後會自動入帳。' };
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

/** A store can return an older purchase of the same product. Only the current intent belongs to this buy.
 * Letter case in the intent id is not significant. Other purchases stay for recovery and server verification. */
export function purchaseForIntent<T extends { productId: string; purchaseToken?: string | null }>(
  purchases: readonly T[],
  productId: string,
  token: string,
  intentOf: (purchase: T) => string | null | undefined,
): T | undefined {
  if (!token) return undefined;
  return purchases.find(
    (p) => p.productId === productId && !!p.purchaseToken && intentOf(p)?.toLowerCase() === token.toLowerCase(),
  );
}
