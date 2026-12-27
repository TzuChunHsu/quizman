import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BUNDLED_ART } from './bundled-art.js';
import { launchProducts, launchReport, launchShop, relabelShop } from './launch.js';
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

test('全部上架 gives the imported rows their names and new prices, and leaves what the Owner typed', () => {
  const seeds = JSON.parse(readFileSync(new URL('../../../schema/seed-items.json', import.meta.url), 'utf8'))
    .items.filter((s) => s.collection === 'ka_shop_items')
    .map((s) => s.item);
  const r = (id, type, rarity, name, o = {}) => ({
    id,
    type,
    rarity,
    name,
    status: 'approved',
    price_version: 1,
    ...o,
  });
  const gems = (price) => ({ currency: 'gems', price });
  const out = relabelShop(
    [
      r('nameplate-legendary-162', 'nameplate', 'legendary', 'Nameplate Legendary 162', { unlock_only: true }),
      r('frame-legendary-156', 'frame', 'legendary', 'Frame Legendary 156', { unlock_only: true }),
      r('frame-legendary-164', 'frame', 'legendary', 'Frame Legendary 164', { unlock_only: true }),
      r('avatar-food-101', 'avatar', 'common', 'Avatar Food 101', { currency: 'coins', price: 300 }),
      r('bg', 'profile_background', 'common', 'Profile Bg Pb 13'),
      r('frame-city', 'frame', 'epic', '城市夜框', gems(220)),
      r('frame-mine', 'frame', 'epic', '我改過的', gems(240)),
      r('frame-old', 'frame', 'epic', 'Frame Epic 105', { ...gems(220), status: 'retired' }),
    ],
    seeds,
  );
  const by = Object.fromEntries(out.map((x) => [x.id, x.patch]));
  assert.equal(by['nameplate-legendary-162'].name, '星鯨');
  assert.equal(by['nameplate-legendary-162'].price, 680);
  assert.equal(by['nameplate-legendary-162'].unlock_only, false);
  assert.deepEqual(by['nameplate-legendary-162'].acquisition, ['SHOP']);
  // only in 皇家典藏箱: named, never priced
  assert.equal(by['frame-legendary-156'].unlock_only, true);
  assert.equal(by['frame-legendary-156'].price, undefined);
  assert.deepEqual(by['frame-legendary-164'], { name: '傳說頭像框 164' });
  assert.deepEqual(by['avatar-food-101'], { name: '美食頭像 101' });
  assert.equal(by.bg.name, '普通玩家檔案背景 13');
  assert.deepEqual(by['frame-city'], { price: 260, price_version: 2 });
  assert.equal(by['frame-mine'], undefined);
  assert.equal(by['frame-old'], undefined);
});

test('the bundled art list names every animal the app ships', () => {
  const read = (f) => readFileSync(new URL(`../../../../../packages/shared/src/${f}`, import.meta.url), 'utf8');
  const pets = [...read('cosmetics/tug-pets.ts').matchAll(/\['([\w-]+)', '/g)].map((m) => m[1]);
  const planned = [...read('planned-items.ts').matchAll(/\['tug-pet-([\w-]+)', '/g)].map((m) => m[1]);
  assert.deepEqual(
    BUNDLED_ART.filter((a) => a.startsWith('tug_pet-')),
    [...pets, ...planned].map((k) => `tug_pet-${k}`),
  );
});

test('the first backgrounds and emote packs get a Chinese title; a title somebody typed stays', () => {
  const row = (id, name) => ({ id, name, type: 'emote_pack', rarity: 'common', status: 'approved', currency: 'coins' });
  const out = relabelShop(
    [
      row('emote-pack-set06-calico-sass', 'Emote Pack Set06 Calico Sass'),
      row('profile-bg-pb-13', 'Profile Bg Pb 13'),
      row('emote-pack-set05-blackcat-prestige', '我取的名字'),
    ],
    [],
  );
  assert.deepEqual(
    out.map((x) => [x.id, x.patch.name]),
    [
      ['emote-pack-set06-calico-sass', '三花貓傲嬌'],
      ['profile-bg-pb-13', '窗邊貓咪'],
    ],
  );
});

test('personal cosmetics and theme bundles move once from the original version, including imported scenes', () => {
  const seeds = JSON.parse(readFileSync(new URL('../../../schema/seed-items.json', import.meta.url), 'utf8'))
    .items.filter((r) => r.collection === 'ka_shop_items')
    .map((r) => r.item);
  const fx = seeds.find((r) => r.type === 'answer_effect' && r.rarity === 'rare');
  const bg = seeds.find((r) => r.type === 'battle_background' && r.rarity === 'epic');
  const set = seeds.find((r) => r.id === 'bundle-dragon-hall');
  const legacy = {
    id: 'profile-bg-pb-13',
    type: 'profile_background',
    rarity: 'common',
    currency: 'coins',
    price: 500,
  };
  const rows = [{ ...fx, price: 2400 }, { ...bg, price: 320 }, { ...set, price: 2550 }, legacy].map((r) => ({
    ...r,
    status: 'approved',
    price_version: 1,
  }));
  const patches = relabelShop(rows, seeds);
  assert.deepEqual(
    patches.map((x) => x.patch.price),
    [1600, 240, 2120, 400],
  );
  assert.ok(patches.every((x) => x.patch.price_version === 2));
  assert.deepEqual(
    relabelShop(
      rows.map((r, i) => ({ ...r, ...patches[i].patch })),
      seeds,
    ),
    [],
  );
  for (const change of [
    { status: 'retired' },
    { price_version: 2 },
    { price: 333 },
    { unlock_only: true },
    { is_default: true },
  ]) {
    assert.deepEqual(
      relabelShop(
        rows.map((r) => ({ ...r, ...change })),
        seeds,
      ),
      [],
    );
  }
  assert.deepEqual(relabelShop([{ ...rows[2], bundle_items: ['custom'] }], seeds), []);
  assert.deepEqual(relabelShop(rows, []), []);
});
