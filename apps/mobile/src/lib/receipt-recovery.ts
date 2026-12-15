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
