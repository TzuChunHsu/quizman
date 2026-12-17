/** Builders for cosmetic asset versions in tests (ASSET-05). Hashes are fake but well-formed. */
import { createHash, randomUUID } from 'node:crypto';
import { COSMETIC_TYPE_DATA, type CosmeticType } from '@ka/shared';
import type { CosmeticAssetVersion } from '../src/services/cosmetic-release';

export const fakeSha = (seed: string) => createHash('sha256').update(seed).digest('hex');

export function cosmeticVersion(
  type: CosmeticType,
  assetId: string,
  o: Partial<CosmeticAssetVersion> = {},
): CosmeticAssetVersion {
  const files: CosmeticAssetVersion['files'] = {};
  for (const v of COSMETIC_TYPE_DATA[type].variants)
    files[v.name] = {
      sha256: fakeSha(`${assetId}:${v.name}`),
      width: v.width,
      height: v.height,
      bytes: v.budget.targetBytes,
    };
  return {
    assetVersionId: randomUUID(),
    assetId,
    version: 1,
    type,
    files,
    render: {},
    minAppVersion: '0.1.0',
    rightsRef: 'art/LICENSES.md#test',
    ...o,
  };
}

export function shopItem(itemId: string, type: string, assetId: string, o: Record<string, unknown> = {}) {
  return {
    itemId,
    type,
    name: itemId,
    description: '',
    rarity: 'common',
    currency: 'coins',
    price: 100,
    priceVersion: 1,
    assetId,
    sort: 0,
    isDefault: false,
    bundleItems: [] as string[],
    ...o,
  };
}
