import { describe, expect, it, vi } from 'vitest';
import { checkPendingReceipt } from './receipt-recovery';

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
