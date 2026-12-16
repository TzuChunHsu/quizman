import { describe, expect, it, vi } from 'vitest';
import { createPurchaseAccountGate } from './purchase-account';

function deferred() {
  let done!: () => void;
  const promise = new Promise<void>((resolve) => {
    done = resolve;
  });
  return { promise, done };
}

describe('isolated RevenueCat SDK account lifecycle', () => {
  it('does not switch the native SDK while a store purchase owns its original account', async () => {
    let active: string | null = 'a';
    const nativePurchase = deferred();
    const entered = vi.fn();
    const sdk = { configure: vi.fn(), logIn: vi.fn(async () => {}) };
    const run = createPurchaseAccountGate(sdk, (id) => active === id);
    const purchase = run('a', async (assertActive) => {
      assertActive();
      entered();
      await nativePurchase.promise;
      return 'receipt-for-a';
    });
    await vi.waitFor(() => expect(entered).toHaveBeenCalled());
    active = 'b';
    const prices = run('b', async () => 'prices-for-b');
    await Promise.resolve();
    expect(sdk.logIn).not.toHaveBeenCalled();
    nativePurchase.done();
    expect(await purchase).toBe('receipt-for-a');
    expect(await prices).toBe('prices-for-b');
    expect(sdk.logIn.mock.calls).toEqual([['b']]);
  });

  it('does not open the billing dialog after the initiating account is replaced during lookup', async () => {
    let active: string | null = 'a';
    const products = deferred();
    const entered = vi.fn();
    const nativeCharge = vi.fn();
    const sdk = { configure: vi.fn(), logIn: vi.fn(async () => {}) };
    const run = createPurchaseAccountGate(sdk, (id) => active === id);
    const purchase = run('a', async (assertActive) => {
      entered();
      await products.promise;
      assertActive();
      nativeCharge();
    });
    const rejected = expect(purchase).rejects.toThrow(/帳號/);
    await vi.waitFor(() => expect(entered).toHaveBeenCalled());
    active = 'b';
    products.done();
    await rejected;
    expect(nativeCharge).not.toHaveBeenCalled();
    expect(await run('b', async () => 'retry-ready')).toBe('retry-ready');
  });

  it('rechecks a queued identity before switching and recovers after an ambiguous native login failure', async () => {
    let active: string | null = 'a';
    const sdk = { configure: vi.fn(), logIn: vi.fn(async () => {}).mockRejectedValueOnce(new Error('bridge')) };
    const run = createPurchaseAccountGate(sdk, (id) => active === id);
    await run('a', async () => {});
    active = 'b';
    await expect(run('b', async () => {})).rejects.toThrow('bridge');
    active = 'a';
    await expect(run('b', async () => {})).rejects.toThrow(/帳號/);
    await run('a', async () => {});
    expect(sdk.logIn.mock.calls).toEqual([['b'], ['a']]);
    expect(sdk.configure.mock.calls).toEqual([['a']]);
  });
});
