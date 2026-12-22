import { describe, expect, it, vi } from 'vitest';
import {
  purchaseForIntent,
  buyNativeProduct,
  nativeResultText,
  recoverNativePurchases,
  settleNativePurchase,
  type NativeApi,
  type NativeSettleStatus,
  type NativeStore,
  type StorePurchase,
} from './native-iap.logic';

const tx = (productId: string, n = 1): StorePurchase => ({
  productId,
  evidence: `h.${productId}.${n}`,
  handle: { productId, n },
});

function fakes(answers: Record<string, NativeSettleStatus | Error>, bought: StorePurchase | null = tx('gems_60')) {
  const finished: string[] = [];
  const submitted: string[] = [];
  const store: NativeStore = {
    prices: vi.fn(async () => ({})),
    purchase: vi.fn(async () => bought),
    unfinished: vi.fn(async () => []),
    finish: vi.fn(async (p) => {
      finished.push(p.evidence);
    }),
  };
  const api: NativeApi = {
    intent: vi.fn(async () => ({ appAccountToken: 'intent-1' })),
    submit: vi.fn(async (signed) => {
      submitted.push(signed);
      const answer = answers[signed];
      if (answer instanceof Error) throw answer;
      return { status: answer ?? 'VERIFIED' };
    }),
  };
  return { store, api, finished, submitted };
}

describe('store purchases', () => {
  it('buys with the intent token and finishes only after the server granted', async () => {
    const f = fakes({ 'h.gems_60.1': 'GRANTED' });
    expect(await buyNativeProduct(f.api, f.store, 'gems_60', () => undefined)).toBe('GRANTED');
    expect(f.api.intent).toHaveBeenCalledWith('gems_60');
    expect(f.store.purchase).toHaveBeenCalledWith('gems_60', 'intent-1');
    expect(f.finished).toEqual(['h.gems_60.1']);
  });

  it.each(['REFUNDED', 'REJECTED', 'OTHER_ACCOUNT'] as const)('finishes on the definite answer %s', async (status) => {
    const f = fakes({ 'h.gems_60.1': status });
    expect(await settleNativePurchase(f.api, f.store, tx('gems_60'))).toBe(status);
    expect(f.finished).toEqual(['h.gems_60.1']);
  });

  it('leaves a held, unpaid or unknown answer unfinished so the store returns it', async () => {
    const held = fakes({ 'h.gems_60.1': 'VERIFIED' });
    expect(await settleNativePurchase(held.api, held.store, tx('gems_60'))).toBe('VERIFIED');
    const odd = fakes({ 'h.gems_60.1': 'SOMETHING_NEW' as NativeSettleStatus });
    expect(await settleNativePurchase(odd.api, odd.store, tx('gems_60'))).toBe('VERIFIED');
    const unpaid = fakes({ 'h.gems_60.1': 'PENDING' });
    expect(await settleNativePurchase(unpaid.api, unpaid.store, tx('gems_60'))).toBe('PENDING');
    expect([...held.finished, ...odd.finished, ...unpaid.finished]).toEqual([]);
  });

  it('a server error leaves the transaction unfinished and surfaces the error', async () => {
    const f = fakes({ 'h.gems_60.1': new Error('network') });
    await expect(buyNativeProduct(f.api, f.store, 'gems_60', () => undefined)).rejects.toThrow('network');
    expect(f.finished).toEqual([]);
  });

  it('a cancelled sheet sends nothing; a changed account stops before StoreKit opens', async () => {
    const cancelled = fakes({}, null);
    expect(await buyNativeProduct(cancelled.api, cancelled.store, 'gems_60', () => undefined)).toBe('CANCELLED');
    expect(cancelled.submitted).toEqual([]);
    const switched = fakes({});
    await expect(
      buyNativeProduct(switched.api, switched.store, 'gems_60', () => {
        throw new Error('帳號已變更');
      }),
    ).rejects.toThrow('帳號已變更');
    expect(switched.store.purchase).not.toHaveBeenCalled();
  });

  it('refuses a purchase for another product than the one asked for, without finishing it', async () => {
    const f = fakes({}, tx('gems_300'));
    await expect(buyNativeProduct(f.api, f.store, 'gems_60', () => undefined)).rejects.toThrow('商品不符');
    expect(f.submitted).toEqual([]);
    expect(f.finished).toEqual([]);
  });

  it('recovers every unfinished transaction and keeps going past a failure', async () => {
    const f = fakes({
      'h.a.1': 'GRANTED',
      'h.b.1': new Error('offline'),
      'h.c.1': 'VERIFIED',
      'h.d.1': 'REFUNDED',
      'h.e.1': 'OTHER_ACCOUNT',
    });
    f.store.unfinished = vi.fn(async () => ['a', 'b', 'c', 'd', 'e'].map((id) => tx(id)));
    expect(await recoverNativePurchases(f.api, f.store)).toEqual({
      granted: 1,
      refunded: 1,
      held: 1,
      closed: 1,
      failed: 1,
    });
    expect(f.finished).toEqual(['h.a.1', 'h.d.1', 'h.e.1']);
  });

  it('tells the player what happened in plain zh-TW', () => {
    expect(nativeResultText('GRANTED')?.kind).toBe('success');
    expect(nativeResultText('VERIFIED')?.text).toContain('確認中');
    expect(nativeResultText('PENDING')?.text).toContain('付清');
    expect(nativeResultText('REJECTED')?.kind).toBe('error');
    expect(nativeResultText('CANCELLED')).toBeNull();
  });
});

it('matches the current intent despite UUID casing and skips unrelated or unsigned replays', () => {
  const token = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const current = { productId: 'gems', appAccountToken: token.toUpperCase(), purchaseToken: 'signed' };
  const intentOf = (p: { appAccountToken?: string | null }) => p.appAccountToken;
  const other = [
    { ...current, appAccountToken: 'other' },
    { ...current, productId: 'pack' },
    { ...current, purchaseToken: null },
    { ...current, appAccountToken: null },
  ];
  expect(purchaseForIntent(other, 'gems', token, intentOf)).toBeUndefined();
  expect(purchaseForIntent([...other, current], 'gems', token, intentOf)).toBe(current);
});
