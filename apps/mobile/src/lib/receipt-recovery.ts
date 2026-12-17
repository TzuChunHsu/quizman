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

// v1 held one receipt per account, so a second unfinished purchase overwrote the first. v2 keeps a list keyed by store
// transaction id; the v1 slot is read once, merged into v2 and removed (docs/IAP_02_PLAN.md §3.6).
const legacyKey = (userId: string) => `quizman.pending-receipt.v1.${userId}`;
const storageKey = (userId: string) => `quizman.pending-receipts.v2.${userId}`;
/**
 * More unfinished receipts than any real player has. Dropping the oldest beyond it only loses the in-app confirmation:
 * the server settles a purchase from the store whether or not the app still holds the receipt.
 */
export const MAX_PENDING_RECEIPTS = 20;

function parseReceipt(data: unknown, userId: string): PendingReceipt {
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

async function readList(storage: ReceiptStorage, userId: string): Promise<PendingReceipt[]> {
  const saved = await storage.getItem(storageKey(userId));
  if (saved === null) return [];
  const data: unknown = JSON.parse(saved);
  if (!Array.isArray(data)) throw new Error('invalid stored receipt');
  return data.map((r) => parseReceipt(r, userId));
}

async function writeList(storage: ReceiptStorage, userId: string, list: PendingReceipt[]): Promise<void> {
  if (list.length === 0) await storage.removeItem(storageKey(userId));
  else await storage.setItem(storageKey(userId), JSON.stringify(list.slice(-MAX_PENDING_RECEIPTS)));
}

const same = (a: PendingReceipt, b: PendingReceipt) =>
  a.transactionId === b.transactionId && a.productId === b.productId;

/** Every unfinished receipt of this account, oldest first. Moves a v1 receipt into the list on first read. */
export async function restorePendingReceipts(storage: ReceiptStorage, userId: string): Promise<PendingReceipt[]> {
  const list = await readList(storage, userId);
  const legacy = await storage.getItem(legacyKey(userId));
  if (legacy === null) return list;
  const old = parseReceipt(JSON.parse(legacy), userId);
  const merged = list.some((r) => same(r, old)) ? list : [old, ...list];
  await writeList(storage, userId, merged);
  await storage.removeItem(legacyKey(userId));
  return merged;
}

/** The oldest unfinished receipt of this account, or null. */
export async function restorePendingReceipt(storage: ReceiptStorage, userId: string): Promise<PendingReceipt | null> {
  return (await restorePendingReceipts(storage, userId))[0] ?? null;
}

export async function savePendingReceipt(storage: ReceiptStorage, receipt: PendingReceipt): Promise<void> {
  const list = await restorePendingReceipts(storage, receipt.userId);
  await writeList(storage, receipt.userId, [...list.filter((r) => r.transactionId !== receipt.transactionId), receipt]);
}

/** Remove exactly this receipt; other unfinished receipts stay. */
export async function clearPendingReceipt(storage: ReceiptStorage, receipt: PendingReceipt): Promise<void> {
  const list = await restorePendingReceipts(storage, receipt.userId);
  const rest = list.filter((r) => !same(r, receipt));
  if (rest.length !== list.length) await writeList(storage, receipt.userId, rest);
}
