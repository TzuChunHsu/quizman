import { COSMETIC_TYPES } from './cosmetic-registry';
import { describe, expect, it } from 'vitest';
import {
  acquisitionText,
  bundleSelection,
  tryShopLook,
  cosmeticUseHint,
  catalogSections,
  currencyShelf,
  lowBalanceRoute,
  priceState,
  shortfall,
} from './shop-sections.logic';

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
  it('keeps catalog order and rights while filtering by confirmed sale currency', () => {
    const records = [
      item({ itemId: 'coin' }),
      item({ itemId: 'owned', currency: 'coins', owned: true }),
      item({ itemId: 'gem', currency: 'gems' }),
      item({ itemId: 'award', currency: null, price: null, unlockOnly: true }),
      item({ itemId: 'malformed', currency: 'coins', price: null, unlockOnly: true }),
    ];
    expect(currencyShelf(records, null)).toEqual(records);
    expect(currencyShelf(records, 'coins').map((x) => x.itemId)).toEqual(['coin', 'owned']);
    expect(currencyShelf(records, 'gems').map((x) => x.itemId)).toEqual(['gem']);
    expect(records[3]?.unlockOnly).toBe(true);
  });
  it('names acquisition channels', () => {
    expect(acquisitionText(['SHOP', 'ACHIEVEMENT', 'SHOP', 'WEIRD'])).toBe('取得方式：造型館、成就獎勵');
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

describe('preview artwork', () => {
  it('keeps the matching list still and merges the detail sheet for replay', async () => {
    const { artworkForPreview } = await import('./shop-sections.logic');
    const detail = { av: 'v2', f: { sprite: 'sheet' }, render: { fps: 12 } };
    expect(artworkForPreview(detail, { av: 'v2', f: { static: 'still' } })).toEqual({
      ...detail,
      f: { static: 'still', sprite: 'sheet' },
    });
    expect(artworkForPreview(detail, { av: 'v1', f: { static: 'stale' } })).toEqual(detail);
  });
});

describe('rotation caps its independent item cards', () => {
  it('shows a rotating item on the first shelf even if it is not on the catalog page', async () => {
    const { rotationShelfItems } = await import('./shop-sections.logic');
    expect(rotationShelfItems([item({ itemId: 'page-item' })], [item({ itemId: 'rotation-item' })], null)).toEqual([
      item({ itemId: 'page-item' }),
      item({ itemId: 'rotation-item' }),
    ]);
  });
  it('deduplicates a loaded item and applies the same category selection to rotation cards', async () => {
    const { rotationShelfItems } = await import('./shop-sections.logic');
    const onPage = item({ itemId: 'avatar', owned: true });
    expect(
      rotationShelfItems([onPage], [item({ itemId: 'avatar' }), item({ itemId: 'frame', type: 'frame' })], 'avatar'),
    ).toEqual([onPage]);
  });
});

describe('wearing shop sets', () => {
  const parts = ['avatar', 'avatar', 'frame', 'nameplate'].map((type, n) => ({
    type,
    name: type + n,
    itemId: type + n,
    assetId: type + n,
    owned: n === 0,
    art: { av: 'v' + n, f: { thumb: 'a'.repeat(64) } },
  }));
  it('lets a buyer choose the second avatar without dropping the rest or sending an unrelated choice', () => {
    const choices = { avatar: 'avatar1', frame: 'other', title: 'unknown' };
    expect(bundleSelection(parts, {})).toEqual({ avatar: 'avatar0', frame: 'frame2', nameplate: 'nameplate3' });
    expect(bundleSelection(parts, choices)).toEqual({ avatar: 'avatar1', frame: 'frame2', nameplate: 'nameplate3' });
    const current = { title: { assetId: 'keep', name: 'title' }, avatar: { assetId: 'old', name: 'avatar' } };
    const detail = { av: 'v2', f: { full: 'a'.repeat(64) } };
    const look = tryShopLook(current, parts, choices, parts[2], detail, 'cdn');
    expect(look.avatar?.itemId).toBe('avatar1');
    expect(look.avatar?.art).toBe(parts[1]?.art);
    expect(look.frame?.art).toBe(detail);
    expect(look.nameplate?.itemId).toBe('nameplate3');
    expect(look.title).toEqual(current.title);
    expect(current.avatar.assetId).toBe('old');
    expect(parts[1]?.owned).toBe(false);
  });
  it('rejects empty, nested and unsupported sets and explains every registered type', () => {
    expect(bundleSelection([], {})).toBeNull();
    for (const type of ['bundle', 'other', '__proto__'])
      expect(bundleSelection([...parts, { ...parts[0]!, type }], {})).toBeNull();
    for (const type of COSMETIC_TYPES) expect(cosmeticUseHint(type)).not.toBe('');
  });
});
