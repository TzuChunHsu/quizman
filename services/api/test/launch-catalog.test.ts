/** The whole launch catalog, approved at once (全部上架), makes a release the API accepts. */
import { describe, expect, it } from 'vitest';
import { GameConfigSchema, DEFAULT_CONFIG } from '@ka/shared';
import seeds from '../../../infra/directus/schema/seed-items.json';
// @ts-expect-error plain JS of the CMS hook
import { BUNDLED_ART } from '../../../infra/directus/extensions/ka-publish/src/bundled-art.js';
// @ts-expect-error plain JS of the CMS hook
import { launchProducts, launchShop } from '../../../infra/directus/extensions/ka-publish/src/launch.js';
// @ts-expect-error plain JS of the CMS hook
import { buildManifest } from '../../../infra/directus/extensions/ka-publish/src/manifest.js';
import {
  storeProductProblem,
  storeSkusOf,
  withStoreProducts,
  // @ts-expect-error plain JS of the CMS hook
} from '../../../infra/directus/extensions/ka-publish/src/store-products.js';
import { ManifestZ, validateManifest } from '../src/services/releases';

type Row = Record<string, any>;
const rows = (c: string): Row[] =>
  (seeds.items as { collection: string; item: Row }[]).filter((s) => s.collection === c).map((s) => ({ ...s.item }));

describe('launch catalog', () => {
  it('publishes every item with a picture, all store products, achievements and missions', async () => {
    const all = rows('ka_shop_items');
    const shop = launchShop(all, new Set(BUNDLED_ART));
    // in the hosted CMS the avatars, frames and nameplates already carry approved art
    const ready = new Set([
      ...shop.approve,
      ...all.filter((r) => ['avatar', 'frame', 'nameplate'].includes(r.type)).map((r) => r.id),
    ]);
    const products = rows('ka_store_products').map((r) => ({ ...r, id: r.id as string, status: 'approved' }));
    for (const p of products) expect(storeProductProblem(null, p, ready), p.id).toBeNull();
    expect(launchProducts(rows('ka_store_products'), ready).waiting).toEqual([]);
    const cfg = withStoreProducts({ flags: { achievementRewards: true, missions: true } }, products);
    expect(
      GameConfigSchema.safeParse({ ...DEFAULT_CONFIG, shop: { ...DEFAULT_CONFIG.shop, ...cfg.shop } }).success,
    ).toBe(true);
    const manifest = buildManifest(
      {
        topics: [],
        questions: [],
        prompts: [],
        variants: [],
        options: [],
        media: [],
        shopItems: all.filter((r) => ready.has(r.id)).map((r) => ({ ...r, status: 'approved' })),
        cosmeticAssets: [],
        skus: storeSkusOf([], products),
        announcements: [],
        offers: [],
        achievements: rows('ka_achievements').map((r) => ({ ...r, status: 'approved' })),
        missions: rows('ka_missions').map((r) => ({ ...r, status: 'approved' })),
        cfg,
      },
      { release_id: 'launch', seq: 1, approvals: ['owner'], now: 0 },
    );
    const parsed = ManifestZ.parse(manifest);
    const report = await validateManifest(parsed, 'warn');
    expect(report.errors).toEqual([]);
    expect(parsed.storeSkus).toHaveLength(26);
    expect(parsed.shopItems.filter((s) => s.type === 'tug_pet')).toHaveLength(22);
  });
});
