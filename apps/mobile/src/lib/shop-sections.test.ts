import { describe, expect, it } from 'vitest';
import { acquisitionText, catalogSections, lowBalanceRoute, priceState, shortfall } from './shop-sections.logic';

const item = (p: Partial<Parameters<typeof priceState>[0]> = {}) => ({
  itemId: 'a',
  type: 'avatar',
  owned: false,
  price: 300,
  currency: 'coins' as const,
  ...p,
});

describe('shop sections', () => {
  it('groups catalog items by section and leaves out unpriced items the player does not own', () => {
    const s = catalogSections([
      item({ itemId: 'p', shopSection: 'PERMANENT' }),
      item({ itemId: 'b', shopSection: 'BUNDLE', currency: 'gems' }),
      item({ itemId: 'e', shopSection: 'EVENT', price: null, currency: null }),
      item({ itemId: 'r', shopSection: 'ROTATION' }),
    ]);
    expect(s.map((x) => x.key)).toEqual(['bundle', 'permanent']);
  });
  it('names acquisition channels', () => {
    expect(acquisitionText(['SHOP', 'ACHIEVEMENT', 'SHOP', 'WEIRD'])).toBe('取得方式：造型館購買獲得、成就獎勵');
    expect(acquisitionText(null)).toBe('');
  });
  it('shows owned, unlock-only and real discounts only', () => {
    expect(priceState(item({ owned: true })).kind).toBe('owned');
    expect(priceState(item(), undefined, ['a']).kind).toBe('owned');
    expect(priceState(item({ unlockOnly: true, price: null, currency: null })).kind).toBe('unlock_only');
    expect(priceState(item(), { pct: 20, price: 240, originalPrice: 300 })).toEqual({
      kind: 'price',
      price: 240,
      currency: 'coins',
      originalPrice: 300,
      pct: 20,
    });
    expect(priceState(item(), { pct: 0, price: 300, originalPrice: 300 })).toEqual({
      kind: 'price',
      price: 300,
      currency: 'coins',
    });
  });
  it('computes the shortfall and where to top up', () => {
    expect(shortfall(100, 300)).toBe(200);
    expect(shortfall(undefined, 300)).toBe(0);
    expect(lowBalanceRoute('gems').route).toBe('/store');
    expect(lowBalanceRoute('coins').route).toBe('/missions');
  });
});
