import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BUNDLED_ART } from './bundled-art.js';
import { launchProducts, launchReport, launchShop } from './launch.js';
import { storeProductProblem, storeSkusOf, withStoreProducts } from './store-products.js';

const row = (o = {}) => ({
  id: 'quizman.gems.600',
  kind: 'GEM_PACK',
  label: '汪鑽 600',
  gems: 600,
  bonus_gems: 600,
  purchase_limit: 1,
  pass_days: 0,
  items: null,
  recommended: true,
  sort: 2,
  status: 'approved',
  ...o,
});

test('approved store products replace the config list and map their 汪鑽 for both stores', () => {
  const cfg = { shop: { quoteTtlMs: 1 }, flags: {} };
  assert.equal(withStoreProducts(cfg, [row({ status: 'draft' })]), cfg);
  const out = withStoreProducts(cfg, [row(), row({ id: 'a.first', sort: 1, recommended: false })]);
  assert.deepEqual(
    out.shop.products.map((p) => p.productId),
    ['a.first', 'quizman.gems.600'],
  );
  assert.deepEqual(out.shop.recommendedProductIds, ['quizman.gems.600']);
  assert.equal(out.shop.quoteTtlMs, 1);
  const skus = storeSkusOf(
    [
      { platform: 'app_store', product_id: 'quizman.gems.600', gems: 1 },
      { platform: 'app_store', product_id: 'old', gems: 5 },
    ],
    [row()],
  );
  assert.deepEqual(
    skus.map((k) => [k.platform, k.product_id, k.gems]),
    [
      ['app_store', 'quizman.gems.600', 600],
      ['play_store', 'quizman.gems.600', 600],
      ['app_store', 'old', 5],
    ],
  );
});

test('a store product row is checked when it is saved', () => {
  const items = new Set(['tug-pet-golden']);
  assert.equal(storeProductProblem(null, row({ items: ['tug-pet-golden'] }), items), null);
  assert.match(storeProductProblem(null, row({ items: ['nope'] }), items), /nope/);
  assert.match(storeProductProblem(null, row({ kind: 'CLUB_PASS' }), items), /月卡天數/);
  assert.match(storeProductProblem(null, row({ gems: 0 }), items), /至少要 1/);
  assert.match(storeProductProblem(row(), row({ gems: 700 }), items), /不能改/);
  assert.equal(storeProductProblem(row(), row({ bonus_gems: 700 }), items), null);
  assert.equal(storeProductProblem(row({ status: 'draft' }), row({ gems: 700 }), items), null);
});

test('全部上架 approves what has a picture and leaves the rest as drafts', () => {
  const s = (id, type, o = {}) => ({ id, type, status: 'draft', asset_id: id, asset_version: null, ...o });
  const rows = [
    s('avatar-a', 'avatar', { status: 'approved' }),
    s('title-a', 'title'),
    s('fx', 'answer_effect'),
    s('fx2', 'answer_effect', { asset_version: 'v' }),
    s('pet', 'tug_pet', { asset_id: 'tug_pet-shiba' }),
    s('theme', 'home_theme'),
    s('b1', 'bundle', { bundle_items: ['avatar-a', 'title-a'] }),
    s('b2', 'bundle', { bundle_items: ['fx'] }),
  ];
  const shop = launchShop(rows, new Set(BUNDLED_ART));
  assert.deepEqual(shop.approve, ['title-a', 'fx2', 'pet', 'b1']);
  assert.deepEqual(shop.retire, ['theme']);
  assert.deepEqual(
    shop.waiting.map((r) => r.id),
    ['fx', 'b2'],
  );
  const p = launchProducts(
    [row({ status: 'draft' }), row({ id: 'x', status: 'draft', items: ['fx'] })],
    new Set(['pet']),
  );
  assert.deepEqual(p.approve, ['quizman.gems.600']);
  assert.equal(p.waiting.length, 1);
  const text = launchReport({
    items: 4,
    products: 1,
    productsWaiting: 1,
    achievements: 120,
    missions: 35,
    retired: 1,
    flags: ['missions'],
    waiting: shop.waiting,
  });
  assert.match(text, /答對特效 1 件、組合包 1 件/);
  assert.match(text, /flags\.missions/);
});

test('the bundled art list names every animal the app ships', () => {
  const src = readFileSync(
    new URL('../../../../../packages/shared/src/cosmetics/tug-pets.ts', import.meta.url),
    'utf8',
  );
  const pets = [...src.matchAll(/\['([\w-]+)', '/g)].map((m) => `tug_pet-${m[1]}`);
  assert.deepEqual(
    BUNDLED_ART.filter((a) => a.startsWith('tug_pet-')),
    pets,
  );
});
