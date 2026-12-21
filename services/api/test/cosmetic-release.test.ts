/**
 * Release manifest checks for cosmetic art (ASSET-05 §8.3): every error case, the warnings, and the golden hash of a
 * manifest without cosmetics.
 */
import { COSMETIC_TYPE_DATA } from '@ka/shared';
import { describe, expect, it } from 'vitest';
import { syntheticManifest } from '../src/dev/synthetic';
import { ManifestZ, PreviewManifestZ, manifestHash, validateManifest } from '../src/services/releases';
import { cosmeticVersion, shopItem } from './cosmetic-fixtures';

const NOW = Date.parse('2026-12-17T12:00:00Z');

function manifest(extra: { cosmeticAssets?: unknown[]; shopItems?: unknown[]; flag?: boolean } = {}) {
  const base = syntheticManifest({
    releaseId: 'r-cosmetic-check',
    seq: 1,
    config: extra.flag ? { flags: { cosmeticAssets: true } } : {},
  }) as Record<string, unknown>;
  return ManifestZ.parse({
    ...base,
    shopItems: extra.shopItems ?? [],
    ...(extra.cosmeticAssets ? { cosmeticAssets: extra.cosmeticAssets } : {}),
  });
}

it('accepts a pending preview but never publishes with zero approvals', () => {
  const pending = { ...manifest(), approvedBy: [] };
  expect(PreviewManifestZ.safeParse(pending).success).toBe(true);
  expect(ManifestZ.safeParse(pending).success).toBe(false);
  expect(PreviewManifestZ.safeParse({ ...pending, seq: 0 }).success).toBe(false);
  expect(PreviewManifestZ.safeParse({ ...pending, approvedBy: [false] }).success).toBe(false);
});

async function cosmeticErrors(m: ReturnType<typeof manifest>) {
  const r = await validateManifest(m, 'warn', NOW);
  return {
    errors: r.errors.filter((e) => /^(shop|cosmetic) /.test(e)),
    warnings: r.warnings.filter((e) => /^(shop|cosmetic) /.test(e)),
  };
}

describe('manifest hash (ASSET-05)', () => {
  it('keeps the hash of a manifest without cosmetic art', async () => {
    const m = ManifestZ.parse(syntheticManifest({ releaseId: 'golden-cosmetics', seq: 1, shop: true }));
    expect(m.cosmeticAssets).toBeUndefined();
    expect(m.shopItems.every((s) => s.assetVersionId === undefined)).toBe(true);
    // value taken on the commit before ASSET-05 (d1787f4); a schema default added to the new fields would change it
    expect(await manifestHash(m)).toBe('39c62ea64aec0db96a605f512a8ad2bd2ff4c53ed7e8f36433db15fcb786c559');
  });
});

describe('cosmetic validation errors (ASSET-05 §8.3)', () => {
  it('accepts a complete avatar version on sale', async () => {
    const v = cosmeticVersion('avatar', 'avatar-ok');
    const m = manifest({
      cosmeticAssets: [v],
      shopItems: [shopItem('av-ok', 'avatar', 'avatar-ok', { assetVersionId: v.assetVersionId })],
    });
    expect(await cosmeticErrors(m)).toEqual({ errors: [], warnings: [] });
  });

  it('rejects an asset version that is not in cosmeticAssets', async () => {
    const v = cosmeticVersion('avatar', 'avatar-x');
    const m = manifest({ shopItems: [shopItem('av-x', 'avatar', 'avatar-x', { assetVersionId: v.assetVersionId })] });
    expect((await cosmeticErrors(m)).errors).toEqual([
      `shop av-x: asset version ${v.assetVersionId} is not in this release's cosmeticAssets`,
    ]);
  });

  it('rejects a type or asset id mismatch between the item and its version', async () => {
    const v = cosmeticVersion('avatar', 'avatar-y');
    const m = manifest({
      cosmeticAssets: [v],
      shopItems: [shopItem('fr-y', 'frame', 'frame-y', { assetVersionId: v.assetVersionId })],
    });
    expect((await cosmeticErrors(m)).errors).toEqual([
      'shop fr-y: asset version is a avatar, the item is a frame',
      'shop fr-y: asset version is for avatar-y, the item uses frame-y',
    ]);
  });

  it('rejects a missing variant, wrong dimensions, an oversize file and an unknown variant', async () => {
    const v = cosmeticVersion('avatar', 'avatar-bad');
    delete v.files.full;
    v.files.icon = { ...v.files.icon!, width: 95 };
    v.files.thumb = { ...v.files.thumb!, bytes: 80_001 };
    v.files.huge = { ...v.files.icon!, width: 96 };
    const m = manifest({
      cosmeticAssets: [v],
      shopItems: [shopItem('av-bad', 'avatar', 'avatar-bad', { assetVersionId: v.assetVersionId })],
    });
    expect((await cosmeticErrors(m)).errors).toEqual([
      'cosmetic avatar-bad v1: missing variant full',
      'cosmetic avatar-bad v1: icon must be 96×96 (got 95×96)',
      'cosmetic avatar-bad v1: thumb is 80001 bytes, over the 80000 limit',
      'cosmetic avatar-bad v1: unknown variant huge',
    ]);
  });

  it('rejects invalid render parameters', async () => {
    const v = cosmeticVersion('frame', 'frame-render', { render: { holeRadiusRatio: 2 } });
    const m = manifest({
      cosmeticAssets: [v],
      shopItems: [shopItem('fr-r', 'frame', 'frame-render', { assetVersionId: v.assetVersionId })],
    });
    const { errors } = await cosmeticErrors(m);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^cosmetic frame-render v1: render\.holeRadiusRatio: /);
  });

  /**
   * Every registered type is drawn by the app since operations-ready §5, so the "cannot be sold yet" rule protects
   * future types only. These tests mark one type as not drawn for their duration to keep the rule covered.
   */
  async function withUndrawn<T>(type: 'profile_background' | 'bundle', run: () => Promise<T>): Promise<T> {
    const data = COSMETIC_TYPE_DATA[type] as { renderedByClient: boolean };
    const was = data.renderedByClient;
    data.renderedByClient = false;
    try {
      return await run();
    } finally {
      data.renderedByClient = was;
    }
  }

  it('lets every registered type be sold now that the app draws them all', async () => {
    expect(Object.values(COSMETIC_TYPE_DATA).every((t) => t.renderedByClient)).toBe(true);
    const v = cosmeticVersion('profile_background', 'profile_background-sky');
    const onSale = manifest({
      cosmeticAssets: [v],
      shopItems: [
        shopItem('bg-sky', 'profile_background', 'profile_background-sky', { assetVersionId: v.assetVersionId }),
      ],
    });
    expect((await cosmeticErrors(onSale)).errors).toEqual([]);
  });

  it('rejects an on-sale item of a type the app does not draw, but allows it as not for sale', async () => {
    const v = cosmeticVersion('profile_background', 'profile_background-sky');
    const item = (o: Record<string, unknown>) =>
      shopItem('bg-sky', 'profile_background', 'profile_background-sky', { assetVersionId: v.assetVersionId, ...o });
    await withUndrawn('profile_background', async () => {
      const onSale = manifest({ cosmeticAssets: [v], shopItems: [item({})] });
      expect((await cosmeticErrors(onSale)).errors).toEqual([
        'shop bg-sky: profile_background items cannot be sold yet (the app does not draw this type); list it as not for sale',
      ]);
      const retired = manifest({ cosmeticAssets: [v], shopItems: [item({ availableTo: '2026-12-01T00:00:00Z' })] });
      expect((await cosmeticErrors(retired)).errors).toEqual([]);
    });
  });

  it('applies the unsupported-type rule to every item once the flag is on, and not before', async () => {
    const items = [shopItem('bg-plain', 'profile_background', 'profile_background-plain')];
    await withUndrawn('profile_background', async () => {
      expect((await cosmeticErrors(manifest({ shopItems: items }))).errors).toEqual([]);
      expect((await cosmeticErrors(manifest({ shopItems: items, flag: true }))).errors).toEqual([
        'shop bg-plain: profile_background items cannot be sold yet (the app does not draw this type); list it as not for sale',
      ]);
    });
  });

  it('rejects a bundle on sale that contains an off-sale or retired item', async () => {
    const items = [
      shopItem('av-a', 'avatar', 'avatar-a'),
      shopItem('av-old', 'avatar', 'avatar-old', { availableTo: '2026-12-01T00:00:00Z' }),
      shopItem('set-1', 'bundle', 'bundle-set', { bundleItems: ['av-a', 'av-old', 'av-missing'] }),
    ];
    const { errors } = await cosmeticErrors(manifest({ shopItems: items, flag: true }));
    expect(errors).toEqual([
      'shop set-1: bundle item av-old is off sale or retired',
      'shop set-1: bundle item av-missing is not in this release',
    ]);
  });

  it('checks an emote pack sticker pair', async () => {
    const v = cosmeticVersion('emote_pack', 'emote_pack-hi');
    const m = manifest({ cosmeticAssets: [v] });
    expect((await cosmeticErrors(m)).errors).toContain(
      'cosmetic emote_pack-hi v1: an emote pack needs at least one sticker',
    );
  });

  it('warns about files over the warning size and versions no item uses', async () => {
    const v = cosmeticVersion('avatar', 'avatar-heavy');
    v.files.full = { ...v.files.full!, bytes: 151_000 };
    const m = manifest({ cosmeticAssets: [v] });
    expect(await cosmeticErrors(m)).toEqual({
      errors: [],
      warnings: [
        'cosmetic avatar-heavy v1: full is 151000 bytes, over the 150000 warning size',
        'cosmetic avatar-heavy v1: not used by any shop item in this release',
      ],
    });
  });
});
