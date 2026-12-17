import { describe, expect, it, vi } from 'vitest';
import {
  checkPendingReceipt,
  clearPendingReceipt,
  MAX_PENDING_RECEIPTS,
  restorePendingReceipt,
  restorePendingReceipts,
  savePendingReceipt,
} from './receipt-recovery';

const pending = { userId: 'member', transactionId: 'existing-receipt', productId: 'gem-pack' };
const isCurrentAccount = (id: string) => id === pending.userId;

describe('store receipt recovery', () => {
  it('keeps a receipt pending after a network failure and rechecks the same receipt by hand', async () => {
    const check = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ status: 'GRANTED' });
    expect(await checkPendingReceipt(pending, [500], isCurrentAccount, check, async () => {})).toBe('PENDING');
    expect(await checkPendingReceipt(pending, [0], isCurrentAccount, check)).toBe('GRANTED');
    expect(check.mock.calls).toEqual([[pending], [pending]]);
  });

  it('ignores a response that arrives after the account has changed', async () => {
    let active = true;
    const check = vi.fn(async () => {
      active = false;
      return { status: 'GRANTED' as const };
    });
    expect(await checkPendingReceipt(pending, [0, 0], () => active, check)).toBe('ACCOUNT_CHANGED');
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('stops after a confirmed refund', async () => {
    const check = vi.fn(async () => ({ status: 'REFUNDED' as const }));
    expect(await checkPendingReceipt(pending, [0, 0], isCurrentAccount, check)).toBe('REFUNDED');
    expect(check).toHaveBeenCalledTimes(1);
  });
});

describe('secure receipt journal', () => {
  it('restores only the signed-in account receipt and removes only the exact completed receipt', async () => {
    const entries = new Map<string, string>();
    const storage = {
      getItem: async (key: string) => entries.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        entries.set(key, value);
      },
      removeItem: async (key: string) => {
        entries.delete(key);
      },
    };
    await savePendingReceipt(storage, pending);
    const freshSession = await restorePendingReceipt(storage, pending.userId);
    expect(freshSession).toEqual(pending);
    expect(await restorePendingReceipt(storage, 'another-member')).toBeNull();
    await clearPendingReceipt(storage, { ...pending, transactionId: 'older' });
    expect(await restorePendingReceipt(storage, pending.userId)).toEqual(pending);
    await clearPendingReceipt(storage, pending);
    expect(await restorePendingReceipt(storage, pending.userId)).toBeNull();
  });

  it('fails closed when stored data names another account', async () => {
    const store = {
      getItem: async () => JSON.stringify({ ...pending, userId: 'another-member' }),
      setItem: async () => {},
      removeItem: async () => {},
    };
    await expect(restorePendingReceipt(store, pending.userId)).rejects.toThrow('invalid stored receipt');
  });
});

describe('pending receipt list (v2)', () => {
  const memory = () => {
    const entries = new Map<string, string>();
    return {
      entries,
      getItem: async (key: string) => entries.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        entries.set(key, value);
      },
      removeItem: async (key: string) => {
        entries.delete(key);
      },
    };
  };
  const a = { userId: 'member-1', transactionId: 'tx-a', productId: 'gems_60' };
  const b = { userId: 'member-1', transactionId: 'tx-b', productId: 'gems_300' };

  it('keeps a second unfinished purchase instead of overwriting the first', async () => {
    const storage = memory();
    await savePendingReceipt(storage, a);
    await savePendingReceipt(storage, b);
    await savePendingReceipt(storage, a);
    expect(await restorePendingReceipts(storage, 'member-1')).toEqual([b, a]);
    await clearPendingReceipt(storage, a);
    expect(await restorePendingReceipts(storage, 'member-1')).toEqual([b]);
    await clearPendingReceipt(storage, b);
    expect(await restorePendingReceipts(storage, 'member-1')).toEqual([]);
    expect(storage.entries.size).toBe(0);
  });

  it('moves the v1 single receipt into the list once and keeps it until it is confirmed', async () => {
    const storage = memory();
    storage.entries.set('quizman.pending-receipt.v1.member-1', JSON.stringify(a));
    await savePendingReceipt(storage, b);
    expect(storage.entries.has('quizman.pending-receipt.v1.member-1')).toBe(false);
    expect(await restorePendingReceipts(storage, 'member-1')).toEqual([a, b]);
    expect(await restorePendingReceipt(storage, 'member-1')).toEqual(a);
    expect(await restorePendingReceipts(storage, 'member-2')).toEqual([]);
  });

  it('caps the list and fails closed on a stored list that names another account', async () => {
    const storage = memory();
    for (let i = 0; i < MAX_PENDING_RECEIPTS + 3; i++)
      await savePendingReceipt(storage, { userId: 'member-1', transactionId: `tx-${i}`, productId: 'gems_60' });
    const list = await restorePendingReceipts(storage, 'member-1');
    expect(list).toHaveLength(MAX_PENDING_RECEIPTS);
    expect(list.at(-1)?.transactionId).toBe(`tx-${MAX_PENDING_RECEIPTS + 2}`);
    storage.entries.set('quizman.pending-receipts.v2.member-1', JSON.stringify([{ ...a, userId: 'member-9' }]));
    await expect(restorePendingReceipts(storage, 'member-1')).rejects.toThrow('invalid stored receipt');
  });
});
