/**
 * The launch cosmetic catalog (spec section 9) against real PostgreSQL: every draft row the CMS seeds from
 * art/manifest.json fits content.release_shop_items, all 11 item types list in the shop, a bundle grants its contents,
 * and each equippable type fits its slot. Prices here are test values only; real prices are Owner decisions.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credit } from '../src/services/wallet';
import { DEFAULT_CONFIG } from '@ka/shared';
import { purchase, quote } from '../src/services/shop';
import { newId } from '../src/lib/ids';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

interface SeedRow {
  collection: string;
  source?: string;
  fill?: string[];
  item: {
    id: string;
    type: string;
    name: string;
    description?: string;
    rarity: string;
    asset_id: string;
    sort?: number;
    status: string;
    bundle_items?: string[];
    price?: number;
    currency?: string;
  };
}

const seeds = JSON.parse(
  readFileSync(new URL('../../../infra/directus/schema/seed-items.json', import.meta.url), 'utf8'),
) as { items: SeedRow[] };
// the imported art, plus one tug-of-war corgi, whose art ships with the app
const art = seeds.items
  .filter((s) => s.source === 'art-manifest' || s.item.id === 'tug-pet-coat-ink')
  .map((s) => s.item);
const TYPES = [
  'avatar',
  'frame',
  'nameplate',
  'title',
  'emote_pack',
  'bundle',
  'profile_background',
  'battle_background',
  'vs_banner',
  'answer_effect',
  'victory_animation',
  'tug_pet',
];

let h: Harness;
let rel: string;

beforeAll(async () => {
  h = await setup('shop_catalog');
  await publishSynthetic(h, { releaseId: 'r-cat-1', seq: 1, shop: false });
  const [active] = await h.admin<{ release_id: string }[]>`
    SELECT release_id FROM content.active_release WHERE id = 1`;
  rel = active!.release_id;
  for (const i of art)
    await h.admin`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, description, rarity,
                    currency, price, asset_id, sort, bundle_items)
                  VALUES (${rel}, ${i.id}, ${i.type}, ${i.name}, ${i.description ?? ''}, ${i.rarity}, 'coins', 10,
                          ${i.asset_id}, ${i.sort ?? 0}, ${i.bundle_items ?? []})`;
});
afterAll(async () => h?.close());

async function player() {
  const id = uid();
  const tok = await token(h, id);
  await call(h, 'GET', '/v1/me', { token: tok });
  await h.api.begin((tx) =>
    credit(tx, id, 'coins', 10_000, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
  );
  return { id, tok };
}

async function buy(tok: string, itemId: string) {
  const q = await call(h, 'POST', '/v1/shop/quotes', { token: tok, body: { itemId }, idem: idemKey() });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  return call(h, 'POST', '/v1/shop/purchases', { token: tok, body: { quoteId: q.body.data.quoteId }, idem: idemKey() });
}

describe('launch cosmetic catalog', () => {
  it('seeds drafts only, with launch prices from the price table filled on empty drafts', () => {
    expect(art.length).toBe(76);
    const rows = seeds.items.filter((s) => s.source === 'art-manifest');
    for (const r of rows) {
      const i = r.item;
      expect(i.status).toBe('draft');
      // operations-ready §4: the Owner-approved PRICE_TABLE price, written only where the CMS draft is still empty
      if (i.price === undefined || i.price === null) continue;
      expect(Number.isInteger(i.price) && i.price > 0).toBe(true);
      expect(['coins', 'gems']).toContain(i.currency);
      expect(r.fill).toContain('price');
    }
  });

  it('lists every one of the 12 item types once priced and approved', async () => {
    const { tok } = await player();
    const r = await call(h, 'GET', '/v1/shop', { token: tok });
    expect(r.status).toBe(200);
    const items = r.body.data.items as { itemId: string; type: string }[];
    expect(new Set(items.map((i) => i.type))).toEqual(new Set(TYPES));
    expect(items.length).toBe(art.length);
  });

  it('a bundle grants its contents, and a bundle with an owned part cannot be bought', async () => {
    const bundle = art.find((i) => i.type === 'bundle')!;
    const { tok } = await player();
    const p = await buy(tok, bundle.id);
    expect(p.status, JSON.stringify(p.body.error)).toBe(200);
    expect(new Set(p.body.data.granted)).toEqual(new Set([bundle.id, ...bundle.bundle_items!]));
    const { tok: other } = await player();
    expect((await buy(other, bundle.bundle_items![0]!)).status).toBe(200);
    const again = await buy(other, bundle.id);
    expect(again.body.error?.code).toBe('ALREADY_OWNED');
  });

  it('projects current cosmetic artwork only for the authenticated player who equipped it', async () => {
    const avatar = art.find((item) => item.type === 'avatar')!;
    const owner = await player();
    const other = await player();
    expect((await buy(owner.tok, avatar.id)).status).toBe(200);
    expect(
      (
        await call(h, 'POST', '/v1/me/equipment', {
          token: owner.tok,
          body: { slot: 'avatar', itemId: avatar.id },
        })
      ).status,
    ).toBe(200);
    const mine = await call(h, 'GET', '/v1/me/equipment', { token: owner.tok });
    expect(mine.body.data).toEqual({ avatar: { itemId: avatar.id, assetId: avatar.asset_id, name: avatar.name } });
    const theirs = await call(h, 'GET', '/v1/me/equipment', { token: other.tok });
    expect(theirs.body.data).toEqual({});
    expect((await call(h, 'GET', '/v1/me/equipment')).status).toBe(401);
  });

  it('each equippable type fits only its own slot', async () => {
    const { tok } = await player();
    for (const type of TYPES.filter((t) => t !== 'bundle')) {
      const item = art.find((i) => i.type === type)!;
      expect((await buy(tok, item.id)).status).toBe(200);
      const ok = await call(h, 'POST', '/v1/me/equipment', {
        token: tok,
        body: { slot: type, itemId: item.id },
        idem: idemKey(),
      });
      expect(ok.status, `${type}: ${JSON.stringify(ok.body.error)}`).toBe(200);
      const wrong = TYPES.find((t) => t !== type && t !== 'bundle')!;
      const bad = await call(h, 'POST', '/v1/me/equipment', {
        token: tok,
        body: { slot: wrong, itemId: item.id },
        idem: idemKey(),
      });
      expect(bad.body.error?.code).toBe('VALIDATION_FAILED');
    }
  });
});

it('paginates a release with stable ordering, exact ownership and stale cursor handling', async () => {
  const { id, tok } = await player();
  await h.admin`INSERT INTO content.release_shop_items
    (release_id, item_id, item_type, name, rarity, asset_id, sort, currency, price, available_to)
    VALUES (${rel}, 'test-expired-avatar', 'avatar', '已停售的測試頭像', 'rare', 'test-asset', 1, 'coins', 10,
            ${new Date(h.clock.now() - 1)}),
           (${rel}, 'test-expired-hidden', 'avatar', '不可見的測試頭像', 'rare', 'test-asset', 1, 'coins', 10,
            ${new Date(h.clock.now() - 1)})`;
  await h.admin`INSERT INTO economy.inventory (user_id, item_id, source)
    VALUES (${id}, 'test-expired-avatar', 'REWARD')`;

  const original = await call(h, 'GET', '/v1/shop', { token: tok });
  expect(original.status).toBe(200);
  const expected = original.body.data.items as { itemId: string; type: string; owned: boolean }[];
  expect(expected.find((i) => i.itemId === 'test-expired-avatar')?.owned).toBe(true);
  expect(expected.some((i) => i.itemId === 'test-expired-hidden')).toBe(false);
  const items = [];
  let cursor: { releaseId: string; sort: number; itemId: string } | null = null;
  do {
    const q = new URLSearchParams({ limit: '11' });
    if (cursor) {
      q.set('releaseId', cursor.releaseId);
      q.set('sort', String(cursor.sort));
      q.set('itemId', cursor.itemId);
    }
    const page = await call(h, 'GET', `/v1/shop/catalog?${q}`, { token: tok });
    expect(page.status).toBe(200);
    expect(page.body.data.items.length).toBeLessThanOrEqual(11);
    if (!cursor) expect(new Set(page.body.data.types)).toEqual(new Set(TYPES));
    items.push(...page.body.data.items);
    cursor = page.body.data.nextCursor;
  } while (cursor && items.length <= expected.length);
  expect(items).toEqual(expected);
  const avatars = await call(h, 'GET', '/v1/shop/catalog?type=avatar&limit=50', { token: tok });
  expect(avatars.body.data.items).toEqual(expected.filter((i) => i.type === 'avatar'));
  expect((await call(h, 'GET', '/v1/shop/catalog?sort=0', { token: tok })).status).toBe(400);
  expect(
    (await call(h, 'GET', '/v1/shop/catalog?releaseId=old-release&sort=0&itemId=old-item', { token: tok })).status,
  ).toBe(409);
  const store = await call(h, 'GET', '/v1/shop?includeItems=false', { token: tok });
  expect(store.body.data).toEqual({ ...original.body.data, items: [] });
});

it('quotes and purchases a partially owned bundle through the existing inventory and ledger', async () => {
  const { id, tok } = await player();
  const bundle = art.find((i) => i.type === 'bundle')!;
  const components = bundle.bundle_items!;
  expect(components.length).toBeGreaterThan(1);
  expect((await buy(tok, components[0]!)).status).toBe(200);
  const cfg = { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, cosmeticCollections: true } };
  const offer = await quote(h.api, cfg, rel, id, bundle.id, h.clock.now());
  expect(offer.price).toBe(Math.max(1, Math.round((10 * (components.length - 1)) / components.length)));
  const bought = await h.api.begin((tx) => purchase(tx, rel, id, offer.quoteId, h.clock.now(), true));
  expect(bought.granted).not.toContain(components[0]);
  expect(bought.charged.amount).toBe(offer.price);
  const inventory = await h.api<{ item_id: string }[]>`
    SELECT item_id FROM economy.inventory WHERE user_id = ${id} AND item_id = ANY(${components}::text[])
  `;
  expect(new Set(inventory.map((r) => r.item_id))).toEqual(new Set(components));
  await expect(quote(h.api, cfg, rel, id, bundle.id, h.clock.now())).rejects.toMatchObject({ code: 'ALREADY_OWNED' });
});
