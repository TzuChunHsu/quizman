type DeliveryStatus = 'PENDING' | 'GRANTED' | 'REFUNDED';
export type PendingReceipt = { userId: string; transactionId: string; productId: string };

/** Poll or manually recheck the same confirmed platform receipt, never initiating another purchase. */
export async function checkPendingReceipt(
  pending: PendingReceipt,
  delays: readonly number[],
  isCurrentAccount: (userId: string) => boolean,
  check: (receipt: PendingReceipt) => Promise<{ status: DeliveryStatus }>,
  wait = (delay: number) => new Promise<void>((resolve) => setTimeout(resolve, delay)),
): Promise<DeliveryStatus | 'ACCOUNT_CHANGED'> {
  for (const delay of delays) {
    if (delay > 0) await wait(delay);
    if (!isCurrentAccount(pending.userId)) return 'ACCOUNT_CHANGED';
    const receipt = await check(pending).catch(() => null);
    if (!isCurrentAccount(pending.userId)) return 'ACCOUNT_CHANGED';
    if (receipt?.status === 'GRANTED' || receipt?.status === 'REFUNDED') return receipt.status;
  }
  return 'PENDING';
}

interface ReceiptStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const storageKey = (userId: string) => `quizman.pending-receipt.v1.${userId}`;

export async function restorePendingReceipt(storage: ReceiptStorage, userId: string): Promise<PendingReceipt | null> {
  const saved = await storage.getItem(storageKey(userId));
  if (saved === null) return null;
  const data: unknown = JSON.parse(saved);
  if (
    !data ||
    typeof data !== 'object' ||
    !('userId' in data) ||
    data.userId !== userId ||
    !('transactionId' in data) ||
    typeof data.transactionId !== 'string' ||
    !data.transactionId ||
    !('productId' in data) ||
    typeof data.productId !== 'string' ||
    !data.productId
  )
    throw new Error('invalid stored receipt');
  return { userId, transactionId: data.transactionId, productId: data.productId };
}

export async function savePendingReceipt(storage: ReceiptStorage, receipt: PendingReceipt): Promise<void> {
  await storage.setItem(storageKey(receipt.userId), JSON.stringify(receipt));
}

export async function clearPendingReceipt(storage: ReceiptStorage, receipt: PendingReceipt): Promise<void> {
  const saved = await restorePendingReceipt(storage, receipt.userId);
  if (saved?.transactionId === receipt.transactionId && saved.productId === receipt.productId)
    await storage.removeItem(storageKey(receipt.userId));
}
